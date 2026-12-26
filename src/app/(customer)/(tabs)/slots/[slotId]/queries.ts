// 매물 상세 조회 (J7, C-301~C-305, C-308). 이 화면에서만 쓰는 서버 코드라 화면 폴더에 둔다.
// 승인 샵(#50)·신규 고객 전용(#49) 조건에 걸리는 매물은 주소로 바로 들어와도 없는 매물처럼 null(404)이다.
// 게시 전(게시예정) 매물도 고객에게 보이지 않는다. 예약됨·마감·취소·완료는 보여 주되 예약할 수 없다(closed).
// 팔리지 않은 채 시작 20분 전이 지나 마감된 매물은 그 이유를 보여 준다(tooSoon, #931).
// selectSlotDetail은 DB를 받아서 테스트(withRollback)에서도 같은 조회를 쓸 수 있게 했다.

import 'server-only';

import { and, asc, eq, isNotNull, isNull, or, sql } from 'drizzle-orm';

import { getDb } from '@/db';
import { designers, shopImages, shops, slots } from '@/db/schema';
import { isHeldByMe, isHeldByOther, slotBadges } from '@/features/map/slot-list/badges';
import { shopImageUrl } from '@/features/map/slot-list/image-url';
import { getSlotStatus, type SlotStatus } from '@/features/slot-status/slot-status';
import { newCustomerOnlyVisible } from '@/server/customers';
import { categoryLabel, serviceTypeLabel } from '@/server/policy';
import { customerVisibleShop } from '@/server/shops/visibility';
import { getSlotWindow, staleWindowHold } from '@/server/slot-windows';
import { sameTimeHeldSql } from '@/server/slots/same-time';

import { slotPhotoRows } from './detail-format';
import { availabilityAt } from './reserve-rules';
import type { SlotAvailability, SlotDetail } from './types';

export type DbReader = Pick<ReturnType<typeof getDb>, 'select'>;

export type SlotDetailQuery = {
  slotId: string;
  /** 로그인한 고객 계정. 없으면(로그인 안 함, 원장님 모드) 신규 고객 전용도 거르지 않는다(#49 3장) */
  customerId: string | null;
  now: Date;
};

/** 대표 이미지 먼저, 그다음 스타일 이미지. 같은 종류끼리는 원장님이 정한 순서 */
const imageOrder = [
  sql`case when ${shopImages.kind} = 'main' then 0 else 1 end`,
  asc(shopImages.sortOrder),
];

/** 지금 예약할 수 있는지(availabilityOf)를 정하는 칸. 상세와 결제 중 확인이 같이 쓴다 */
const availabilityColumns = (query: SlotDetailQuery) => ({
  windowId: slots.windowId,
  status: slots.status,
  publishAt: slots.publishAt,
  startAt: slots.startAt,
  newCustomerOnly: slots.newCustomerOnly,
  holdCustomerId: slots.holdCustomerId,
  holdExpiresAt: slots.holdExpiresAt,
  // 같은 묶음의 다른 매물을 다른 손님이 결제 중인지(S-110, 보는 손님 본인 홀딩은 뺀다)
  sameTimeHeld: sql<boolean>`${sameTimeHeldSql(query.now, query.customerId)}`,
});

/** 이 고객이 상세를 볼 수 있는 그 매물 */
const visibleSlot = (query: SlotDetailQuery) =>
  and(eq(slots.id, query.slotId), customerVisibleShop(), newCustomerOnlyVisible(query.customerId));

/**
 * 지금 예약할 수 있는지만. 다른 손님이 결제 중이던 매물이 풀렸는지 볼 때 쓴다(checkSlotHold, #1012).
 * 상세를 볼 수 없는 매물이면 null
 */
export async function selectSlotAvailability(
  db: DbReader,
  query: SlotDetailQuery,
): Promise<SlotAvailability | null> {
  const [row] = await db
    .select(availabilityColumns(query))
    .from(slots)
    .innerJoin(shops, eq(shops.id, slots.shopId))
    .where(visibleSlot(query))
    .limit(1);
  if (!row) return null;
  const status = getSlotStatus({ ...row, status: row.status as SlotStatus }, query.now);
  return status === 'scheduled' ? null : availabilityOf(status, row, query);
}

/**
 * 시간대에서 고른 칸이 결제 없이 끝났고 그 시간대에서 같은 서비스·시각을 아직 고를 수 있으면 그 시간대 id, 아니면 null(#1012).
 * 칸은 결제를 그만두거나 10분이 끝나면 마감돼서(WINDOW-04) 이 화면에서 다시 예약할 수 없다. 방금 그만둔 손님이
 * "예약할 수 없는 매물이에요"를 보지 않게 시간대 상세로 보낸다. 시간대가 마감됐거나 그 시각이 팔렸으면 지금처럼 이 화면에서 알린다
 */
export async function selectReopenedWindow(
  db: DbReader,
  query: SlotDetailQuery,
): Promise<string | null> {
  const [cell] = await db
    .select({ windowId: slots.windowId, menuId: slots.menuId, startAt: slots.startAt })
    .from(slots)
    .where(
      and(
        eq(slots.id, query.slotId),
        isNotNull(slots.windowId),
        or(
          and(eq(slots.status, 'closed'), eq(slots.closeReason, 'hold_released')),
          // 10분이 끝났는데 아직 마감으로 닫히지 않은 칸(다른 손님이 그 시각을 고르거나 10분마다 도는 작업이 닫는다)
          staleWindowHold(query.now),
        ),
      ),
    )
    .limit(1);
  if (!cell?.windowId) return null;
  const { customerId, now } = query;
  // 돌아갈 화면과 같은 조회라서, 보냈는데 "시간대를 찾을 수 없어요"가 나오지 않는다
  const window = await getSlotWindow(db, { windowId: cell.windowId, customerId, now });
  const menu = window?.menus.find((item) => item.menuId === cell.menuId);
  const startAt = cell.startAt.toISOString();
  return menu?.starts.some((start) => start.startAt === startAt) ? cell.windowId : null;
}

export async function selectSlotDetail(
  db: DbReader,
  query: SlotDetailQuery,
): Promise<SlotDetail | null> {
  const [row] = await db
    .select({
      ...availabilityColumns(query),
      slotId: slots.id,
      listPrice: slots.listPrice,
      salePrice: slots.salePrice,
      discountRate: slots.discountRate,
      menuId: slots.menuId,
      menuName: slots.menuName,
      serviceType: slots.serviceType,
      menuDescription: slots.menuDescription,
      durationMinutes: slots.durationMinutes,
      designerName: slots.designerName,
      // 매물 디자이너의 프로필(C-312). 숨긴 디자이너는 붙이지 않아 이름만 보인다
      designerId: designers.id,
      designerProfileName: designers.name,
      designerTitle: designers.title,
      designerIntro: designers.intro,
      designerPhotoPath: designers.photoPath,
      extraOptions: slots.extraOptions,
      shopId: shops.id,
      shopName: shops.name,
      category: shops.category,
      sigunguCode: shops.sigunguCode,
      roadAddress: shops.roadAddress,
      addressDetail: shops.addressDetail,
      phone: shops.phone,
      lat: sql<number>`ST_Y(${shops.location}::geometry)`.mapWith(Number),
      lng: sql<number>`ST_X(${shops.location}::geometry)`.mapWith(Number),
      businessHours: shops.businessHours,
      description: shops.description,
      instagramUrl: shops.instagramUrl,
      naverPlaceUrl: shops.naverPlaceUrl,
    })
    .from(slots)
    .innerJoin(shops, eq(shops.id, slots.shopId))
    .leftJoin(
      designers,
      and(
        eq(designers.id, slots.designerId),
        eq(designers.shopId, slots.shopId),
        isNull(designers.hiddenAt),
      ),
    )
    .where(visibleSlot(query))
    .limit(1);
  if (!row) return null;

  // DB의 check 제약이 6가지 상태만 허용한다
  const status = getSlotStatus({ ...row, status: row.status as SlotStatus }, query.now);
  if (status === 'scheduled') return null;
  const availability = availabilityOf(status, row, query);

  // 그 매물 메뉴의 시술 사진만, 없으면 샵 사진 전체(C-309 ②)
  const imageUrls = toImageUrls(slotPhotoRows(await selectShopImages(db, row.shopId), row.menuId));

  return {
    slotId: row.slotId,
    windowId: row.windowId,
    availability,
    // 결제 없이 끝난 시간대 칸은 저장된 상태가 아직 게시중이어도 예약할 수 없어서 배지를 붙이지 않는다
    badges:
      status === 'published' && availability !== 'closed'
        ? slotBadges(row, query.customerId, query.now)
        : [],
    startAt: row.startAt.toISOString(),
    listPrice: row.listPrice,
    salePrice: row.salePrice,
    discountRate: row.discountRate,
    menu: {
      name: row.menuName,
      serviceType: serviceTypeLabel(row.serviceType),
      description: row.menuDescription,
      durationMinutes: row.durationMinutes,
      designerName: row.designerName,
      extraOptions: row.extraOptions,
    },
    // 왼쪽 붙이기(left join)라 둘 다 있을 때만 보이는 디자이너다
    designer:
      row.designerId && row.designerProfileName
        ? {
            designerId: row.designerId,
            name: row.designerProfileName,
            title: row.designerTitle,
            intro: row.designerIntro,
            photoUrl: shopImageUrl(row.designerPhotoPath),
          }
        : null,
    shopCategory: categoryLabel(row.category),
    sigunguCode: row.sigunguCode,
    shop: {
      shopId: row.shopId,
      name: row.shopName,
      roadAddress: row.roadAddress,
      addressDetail: row.addressDetail,
      phone: row.phone,
      lat: row.lat,
      lng: row.lng,
      businessHours: row.businessHours,
      description: row.description,
      instagramUrl: row.instagramUrl,
      naverPlaceUrl: row.naverPlaceUrl,
    },
    imageUrls,
  };
}

/** 샵 사진 줄(저장 경로와 묶인 메뉴): 대표 사진 먼저, 그다음 스타일 사진(원장님이 정한 순서) */
async function selectShopImages(db: DbReader, shopId: string) {
  return db
    .select({ storagePath: shopImages.storagePath, menuId: shopImages.menuId })
    .from(shopImages)
    .where(eq(shopImages.shopId, shopId))
    .orderBy(...imageOrder);
}

function toImageUrls(images: readonly { storagePath: string }[]): string[] {
  return images
    .map((image) => shopImageUrl(image.storagePath))
    .filter((url): url is string => url !== null);
}

/** 샵 사진 전체의 공개 주소(대표 먼저). 샵 프로필(C-309)이 쓴다 */
export async function selectShopImageUrls(db: DbReader, shopId: string): Promise<string[]> {
  return toImageUrls(await selectShopImages(db, shopId));
}

function availabilityOf(
  status: SlotStatus,
  slot: Parameters<typeof isHeldByOther>[0] & { status: string; windowId: string | null },
  query: SlotDetailQuery,
): SlotAvailability {
  if (status !== 'published') {
    // 저장된 상태는 판매 전인데 마감으로 보이면 시간이 지나서다: 시작 전이면 tooSoon, 시작했으면 closed
    const unsold = slot.status === 'scheduled' || slot.status === 'published';
    return unsold ? availabilityAt('available', slot.startAt, query.now) : 'closed';
  }
  if (isHeldByMe(slot, query.customerId, query.now)) return 'mine';
  if (isHeldByOther(slot, query.customerId, query.now)) return 'onHold';
  // 시간대에서 고른 칸은 그 결제를 위해 만들어서, 결제 없이 끝나면 다시 예약할 수 없다(WINDOW-04). 서버가 닫기 전(길어야 10분)에도
  // 같게 본다. 그러지 않으면 그사이 팔렸거나 원장님이 막은 시각에도 [예약하기]가 보인다
  return slot.windowId ? 'closed' : 'available';
}
