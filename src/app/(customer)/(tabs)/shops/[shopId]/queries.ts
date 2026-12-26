// 샵 프로필 조회 (C-309). 이 화면에서만 쓰는 서버 코드라 화면 폴더에 둔다.
// 승인된 샵만 보인다(customerVisibleShop). 승인 대기·반려·탈퇴한 샵과 없는 샵은 null(404)이다.
// 지금 매물은 매물 목록과 같은 조회(selectSlotPage)를 그 샵으로 좁혀 쓴다(게시중·신규 고객 전용 서버 판별·시간대 포함).
// 디자이너 칸(C-312)은 원장님이 숨기지 않은 디자이너만 싣는다(숨긴 디자이너의 사진·소개는 손님에게 주지 않는다).
// DB를 받아서 테스트(withRollback)에서도 같은 조회를 쓸 수 있게 했다.

import 'server-only';

import { and, asc, eq, isNull, sql } from 'drizzle-orm';

import { designers, menus, shops } from '@/db/schema';
import type { DesignerProfile } from '@/features/designer-profile/types';
import { EMPTY_FILTERS } from '@/features/map/filters';
import type { SlotCursor } from '@/features/map/slot-list/cursor';
import { shopImageUrl } from '@/features/map/slot-list/image-url';
import { selectSlotPage } from '@/features/map/slot-list/queries';
import type { SlotListPage } from '@/features/map/slot-list/types';
import { categoryLabel } from '@/server/policy';
import { customerVisibleShop } from '@/server/shops/visibility';

import { type DbReader, selectShopImageUrls } from '../../slots/[slotId]/queries';
import type { ShopProfile } from './types';

export async function selectPublicShopProfile(
  db: DbReader,
  query: { shopId: string },
): Promise<ShopProfile | null> {
  const [row] = await db
    .select({
      shopId: shops.id,
      name: shops.name,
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
      businessName: shops.businessName,
      representativeName: shops.representativeName,
      businessRegistrationNumber: shops.businessRegistrationNumber,
    })
    .from(shops)
    .where(and(eq(shops.id, query.shopId), customerVisibleShop()))
    .limit(1);
  if (!row) return null;

  const [imageUrls, menuRows, designerRows] = await Promise.all([
    selectShopImageUrls(db, row.shopId),
    // 원장님이 숨긴 메뉴는 빼고, 원장님이 정한 순서대로. 메뉴판(12/19 회의)이 종류로 묶고 소요 시간·디자이너 이름(S-110)·
    // 추가 요금 옵션(S-111)을 보여 준다
    db
      .select({
        menuId: menus.id,
        name: menus.name,
        listPrice: menus.listPrice,
        designerName: menus.designerName,
        serviceType: menus.serviceType,
        durationMinutes: menus.durationMinutes,
        extraOptions: menus.extraOptions,
      })
      .from(menus)
      .where(and(eq(menus.shopId, row.shopId), isNull(menus.hiddenAt)))
      .orderBy(asc(menus.sortOrder), asc(menus.createdAt)),
    selectVisibleDesigners(db, row.shopId),
  ]);

  return {
    shop: {
      shopId: row.shopId,
      name: row.name,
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
    category: categoryLabel(row.category),
    sigunguCode: row.sigunguCode,
    imageUrls,
    menus: menuRows,
    designers: designerRows,
    seller: {
      businessName: row.businessName,
      representativeName: row.representativeName,
      businessRegistrationNumber: row.businessRegistrationNumber,
      roadAddress: row.roadAddress,
      addressDetail: row.addressDetail,
      phone: row.phone,
    },
  };
}

/**
 * 샵 프로필 '디자이너' 칸(C-312): 원장님이 숨기지 않은 디자이너를 원장님이 정한 순서로. 사진은 공개 주소로 바꾼다.
 * 숨긴 디자이너(샵을 그만둔 디자이너)는 싣지 않는다
 */
export async function selectVisibleDesigners(
  db: DbReader,
  shopId: string,
): Promise<DesignerProfile[]> {
  const rows = await db
    .select({
      designerId: designers.id,
      name: designers.name,
      title: designers.title,
      intro: designers.intro,
      photoPath: designers.photoPath,
    })
    .from(designers)
    .where(and(eq(designers.shopId, shopId), isNull(designers.hiddenAt)))
    .orderBy(asc(designers.sortOrder), asc(designers.createdAt));
  return rows.map(({ photoPath, ...designer }) => ({
    ...designer,
    photoUrl: shopImageUrl(photoPath),
  }));
}

/** '지금 매물'은 시작이 가까운 순서다. [더 보기]의 커서도 이 정렬로 읽는다(actions.ts) */
export const SHOP_SLOT_SORT = 'imminent';

/**
 * 이 샵에 지금 올라온 매물(시간대 포함), 시작이 가까운 순. 매물 목록과 같은 조건이라
 * 신규 고객 전용은 그 샵 이력이 있는 고객에게 빠진다(C-306, 서버 판별). 한 쪽(20개)씩이고, 더 있으면 다음 커서를 준다([더 보기])
 * 디자이너를 넘기면(샵 프로필 칩·디자이너 창, C-312) 그 디자이너 매물만이다
 */
export async function selectShopSlots(
  db: DbReader,
  query: {
    profile: ShopProfile;
    customerId: string | null;
    now: Date;
    designerId?: string | null;
    /** 앞 쪽이 준 커서. 없으면 첫 쪽 */
    cursor?: SlotCursor | null;
  },
): Promise<SlotListPage> {
  const { shop, sigunguCode } = query.profile;
  return selectSlotPage(db, {
    sigunguCode,
    filters: EMPTY_FILTERS,
    customerId: query.customerId,
    now: query.now,
    origin: { lat: shop.lat, lng: shop.lng },
    sort: SHOP_SLOT_SORT,
    cursor: query.cursor ?? null,
    shopId: shop.shopId,
    designerId: query.cursor ? null : (query.designerId ?? null),
  });
}
