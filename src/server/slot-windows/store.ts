// 시간대 매물 DB 읽기·저장 (#308). 서버에서만 부른다.
// 원장님 등록·지난 설정·마감은 시간대 표를 읽고 쓴다(진짜 버전 ①). 고객 목록·상세는 시간대 표와 그 안의 매물을 읽는다(②).

import 'server-only';

import {
  and,
  asc,
  desc,
  eq,
  exists,
  gt,
  inArray,
  isNull,
  lt,
  lte,
  sql,
  type SQL,
} from 'drizzle-orm';

import type { getDb } from '@/db';
import {
  menus,
  shopImages,
  shops,
  slots,
  slotWindowBlocks,
  slotWindowMenus,
  slotWindows,
} from '@/db/schema';
import type { BusinessHours } from '@/db/schema/shops';
import type { SlotCloseReason } from '@/db/schema/slots';
import type { HomeFilters } from '@/features/map/filters';
import { type DesignerScope, ownDesignerCondition } from '@/server/auth/designer-scope';
import { newCustomerOnlyVisible } from '@/server/customers';
import type { AdminCloseCode, ServiceType, ShopCategory } from '@/server/policy';
import { customerVisibleShop } from '@/server/shops/visibility';

import {
  hasServiceMatching,
  occupyingSlot,
  shopInArea,
  staleWindowHold,
  type WindowArea,
} from './conditions';
import type { BusyWindow, ShopMenu, WindowDesigner, WindowDraft, WindowMenuDraft } from './rules';
import type { BusyRange } from './starts';
import type { LastWindowSettings, SlotWindowShop } from './types';
import type { WindowMenuRow } from './view';

type DbReader = Pick<ReturnType<typeof getDb>, 'select'>;
type DbWriter = Pick<ReturnType<typeof getDb>, 'insert'>;

/** 그 샵의 영업시간과 메뉴(숨긴 메뉴 포함, hidden으로 표시). 샵이 없으면 null */
export async function readWindowShop(
  db: DbReader,
  shopId: string,
): Promise<{ businessHours: BusinessHours; menus: ShopMenu[] } | null> {
  const [shop] = await db
    .select({ businessHours: shops.businessHours })
    .from(shops)
    .where(eq(shops.id, shopId));
  if (!shop) return null;
  const rows = await db
    .select({
      id: menus.id,
      serviceType: menus.serviceType,
      name: menus.name,
      description: menus.description,
      listPrice: menus.listPrice,
      durationMinutes: menus.durationMinutes,
      designerName: menus.designerName,
      designerId: menus.designerId,
      extraOptions: menus.extraOptions,
      hiddenAt: menus.hiddenAt,
    })
    .from(menus)
    .where(eq(menus.shopId, shopId))
    .orderBy(asc(menus.sortOrder));
  return {
    businessHours: shop.businessHours,
    menus: rows.map(({ hiddenAt, ...menu }) => ({
      ...menu,
      // DB의 check 제약이 정해진 서비스 종류만 허용한다
      serviceType: menu.serviceType as ServiceType,
      hidden: hiddenAt !== null,
    })),
  };
}

/**
 * 그 샵에서 [from, to)와 겹치는 게시예정·게시중 시간대와 그 시간대에 든 서비스의 디자이너(S-110 2-2).
 * 원장님 등록의 겹침 확인(WINDOW_OVERLAP, findWindowOverlap)에 쓴다. 한 시술 매물은 시간대와 겹쳐도 되어 읽지 않는다
 */
export async function readShopBusyWindows(
  db: DbReader,
  input: { shopId: string; from: Date; to: Date },
): Promise<BusyWindow[]> {
  const rows = await db
    .select({
      windowId: slotWindows.id,
      start: slotWindows.startAt,
      end: slotWindows.endAt,
      designerId: slotWindowMenus.designerId,
      designerName: slotWindowMenus.designerName,
    })
    .from(slotWindows)
    .innerJoin(slotWindowMenus, eq(slotWindowMenus.windowId, slotWindows.id))
    .where(
      and(
        eq(slotWindows.shopId, input.shopId),
        inArray(slotWindows.status, ['scheduled', 'published']),
        lt(slotWindows.startAt, input.to),
        gt(slotWindows.endAt, input.from),
      ),
    )
    .orderBy(asc(slotWindows.startAt), asc(slotWindowMenus.id));
  const byWindow = new Map<string, BusyWindow & { designers: WindowDesigner[] }>();
  for (const { windowId, designerId, designerName, ...range } of rows) {
    const designer = { id: designerId, name: designerName };
    const found = byWindow.get(windowId);
    if (found) found.designers.push(designer);
    else byWindow.set(windowId, { ...range, designers: [designer] });
  }
  return [...byWindow.values()];
}

/**
 * 고객에게 시작 시각을 줄 때 이미 차 있는 시간과 그 매물의 디자이너: 그 샵들의 [from, to)와 겹치는 매물 중 시간을 막는 것(샵별).
 * 예약됨, 결제 중(시간대 칸은 결제 대기 주문 포함), 원장님 사정으로 취소돼 [다시 열기] 전인 매물이다(occupyingSlot, S-110 2-2).
 * 부른 쪽은 서비스마다 같은 묶음 디자이너의 시간만 뺀다(busyFor)
 */
export async function readOccupiedRangesByShop(
  db: DbReader,
  input: { shopIds: readonly string[]; from: Date; to: Date; now: Date },
): Promise<Map<string, BusyRange[]>> {
  const result = new Map<string, BusyRange[]>();
  const shopIds = [...new Set(input.shopIds)];
  if (shopIds.length === 0) return result;
  const rows = await db
    .select({
      shopId: slots.shopId,
      start: slots.startAt,
      end: slots.endAt,
      designerId: slots.designerId,
    })
    .from(slots)
    .where(
      and(
        inArray(slots.shopId, shopIds),
        lt(slots.startAt, input.to),
        gt(slots.endAt, input.from),
        occupyingSlot(input.now),
      ),
    );
  for (const { shopId, ...range } of rows) {
    result.set(shopId, [...(result.get(shopId) ?? []), range]);
  }
  return result;
}

/**
 * 시간대마다 원장님이 부분 마감(S-210, 0029)으로 막은 시간과 막은 디자이너(비면 그 시간대의 모든 서비스).
 * 부른 쪽은 그 시간대의 이미 차 있는 시간에 더해 서비스마다 같은 묶음만 뺀다(busyFor: 디자이너가 있는 줄은 그 디자이너와 '정하지 않음' 서비스를 막는다).
 * 부분 마감할 때 있던 시간대에만 남기므로(#707 🟡) 시간대마다 따로 본다. 고치거나 지우지 않는다
 */
export async function readWindowBlocks(
  db: DbReader,
  windowIds: readonly string[],
): Promise<Map<string, BusyRange[]>> {
  const result = new Map<string, BusyRange[]>();
  const ids = [...new Set(windowIds)];
  if (ids.length === 0) return result;
  const rows = await db
    .select({
      windowId: slotWindowBlocks.windowId,
      start: slotWindowBlocks.startAt,
      end: slotWindowBlocks.endAt,
      designerId: slotWindowBlocks.designerId,
    })
    .from(slotWindowBlocks)
    .where(inArray(slotWindowBlocks.windowId, ids))
    .orderBy(asc(slotWindowBlocks.startAt), asc(slotWindowBlocks.id));
  for (const { windowId, ...range } of rows) {
    result.set(windowId, [...(result.get(windowId) ?? []), range]);
  }
  return result;
}

/** 한 샵의 이미 차 있는 시간(readOccupiedRangesByShop과 같은 기준) */
export async function readOccupiedRanges(
  db: DbReader,
  input: { shopId: string; from: Date; to: Date; now: Date },
): Promise<BusyRange[]> {
  const { shopId, ...rest } = input;
  return (await readOccupiedRangesByShop(db, { shopIds: [shopId], ...rest })).get(shopId) ?? [];
}

/** 목록 카드에 쓰는 샵 값 */
export type AreaShop = {
  shopId: string;
  name: string;
  category: ShopCategory;
  lat: number;
  lng: number;
  /** 대표 이미지 경로(지금 매물 카드와 같은 기준). 없으면 null */
  imagePath: string | null;
};

/**
 * 고객에게 보이는 시간대: 게시예정·게시중으로 저장했고 게시 시각이 지났고 아직 끝나지 않음, 승인된 샵,
 * 신규 고객 전용이면 그 샵에 이력이 없는 고객만(C-306·X-104, 로그인하지 않았으면 거르지 않는다).
 * 게시예정으로 저장했어도 게시 시각이 지났으면 게시중으로 본다(windowStatus와 같다). shops와 조인한 쿼리에 넣는다
 */
export function openWindowFor(customerId: string | null, now: Date): SQL {
  return and(
    inArray(slotWindows.status, ['scheduled', 'published']),
    lte(slotWindows.publishAt, now),
    gt(slotWindows.endAt, now),
    customerVisibleShop(),
    newCustomerOnlyVisible(customerId, {
      shopId: slotWindows.shopId,
      newCustomerOnly: slotWindows.newCustomerOnly,
    }),
  )!;
}

/** 고객에게 보이는 시간대 하나 */
export type OpenWindow = {
  windowId: string;
  shopId: string;
  startAt: Date;
  endAt: Date;
  newCustomerOnly: boolean;
};

/** 목록 카드에 쓰는 시간대와 샵 값 */
export type AreaWindow = OpenWindow & AreaShop;

/**
 * 범위 안의 고객에게 보이는 시간대(업종·샵·서비스 필터를 골랐으면 그것만). 시간대 시작 순으로 limit개까지.
 * 더 있으면 부른 쪽이 마지막 시간대를 afterWindowId로 넘겨 이어서 읽는다(listSlotWindows가 끝까지 읽는다).
 * 남은 시간에 들어가는 서비스가 있는지·시작 시각 필터·검색어는 부른 쪽이 계산한다(view.ts)
 */
export async function readAreaWindows(
  db: DbReader,
  input: {
    area: WindowArea;
    category: ShopCategory | null;
    /** 이 샵 것만(샵 프로필, 매물 상세의 다른 매물). 없으면 범위 안 모든 샵 */
    shopId?: string | null;
    /** 서비스 종류·가격·할인율 필터. 없으면 거르지 않는다 */
    services?: Pick<HomeFilters, 'services' | 'price' | 'minDiscount'>;
    customerId: string | null;
    now: Date;
    limit: number;
    /** 앞에서 읽은 마지막 시간대. 그 다음부터 읽는다. 없으면 처음부터 */
    afterWindowId?: string;
  },
): Promise<AreaWindow[]> {
  const rows = await db
    .select({
      windowId: slotWindows.id,
      startAt: slotWindows.startAt,
      endAt: slotWindows.endAt,
      newCustomerOnly: slotWindows.newCustomerOnly,
      shopId: shops.id,
      name: shops.name,
      category: shops.category,
      lat: sql<number>`ST_Y(${shops.location}::geometry)`.mapWith(Number),
      lng: sql<number>`ST_X(${shops.location}::geometry)`.mapWith(Number),
      imagePath: sql<
        string | null
      >`(select ${shopImages.storagePath} from ${shopImages} where ${shopImages.shopId} = ${shops.id} and ${shopImages.kind} = 'main' order by ${shopImages.sortOrder} limit 1)`,
    })
    .from(slotWindows)
    .innerJoin(shops, eq(shops.id, slotWindows.shopId))
    .where(
      and(
        openWindowFor(input.customerId, input.now),
        shopInArea(input.area),
        input.category ? eq(shops.category, input.category) : undefined,
        input.shopId ? eq(slotWindows.shopId, input.shopId) : undefined,
        input.services && hasServiceMatching(input.services),
        // 시작 시각은 DB에 있는 값 그대로 비교한다(JS로 받은 시각은 천분의 1초까지라 같은 줄을 다시 읽을 수 있다)
        input.afterWindowId
          ? sql`(${slotWindows.startAt}, ${slotWindows.id}) > (select last_read.start_at, last_read.id from ${slotWindows} last_read where last_read.id = ${input.afterWindowId}::uuid)`
          : undefined,
      ),
    )
    .orderBy(asc(slotWindows.startAt), asc(slotWindows.id))
    .limit(input.limit);
  // DB의 check 제약이 정해진 업종만 허용한다
  return rows.map((row) => ({ ...row, category: row.category as ShopCategory }));
}

/** 고객에게 보이는 시간대 하나(openWindowFor와 같은 기준). 없거나 볼 수 없으면 null */
export async function readOpenWindow(
  db: DbReader,
  input: { windowId: string; customerId: string | null; now: Date },
): Promise<OpenWindow | null> {
  const [row] = await db
    .select({
      windowId: slotWindows.id,
      shopId: slotWindows.shopId,
      startAt: slotWindows.startAt,
      endAt: slotWindows.endAt,
      newCustomerOnly: slotWindows.newCustomerOnly,
    })
    .from(slotWindows)
    .innerJoin(shops, eq(shops.id, slotWindows.shopId))
    .where(and(eq(slotWindows.id, input.windowId), openWindowFor(input.customerId, input.now)));
  return row ?? null;
}

/** 시간대마다 올린 서비스(올릴 때 값). 샵의 메뉴 순서대로 */
export async function readWindowMenus(
  db: DbReader,
  windowIds: readonly string[],
): Promise<Map<string, WindowMenuRow[]>> {
  const result = new Map<string, WindowMenuRow[]>();
  if (windowIds.length === 0) return result;
  const rows = await db
    .select({
      windowId: slotWindowMenus.windowId,
      menuId: slotWindowMenus.menuId,
      serviceType: slotWindowMenus.serviceType,
      name: slotWindowMenus.menuName,
      description: slotWindowMenus.menuDescription,
      durationMinutes: slotWindowMenus.durationMinutes,
      listPrice: slotWindowMenus.listPrice,
      discountRate: slotWindowMenus.discountRate,
      salePrice: slotWindowMenus.salePrice,
      designerName: slotWindowMenus.designerName,
      designerId: slotWindowMenus.designerId,
      extraOptions: slotWindowMenus.extraOptions,
    })
    .from(slotWindowMenus)
    .innerJoin(menus, eq(menus.id, slotWindowMenus.menuId))
    .where(inArray(slotWindowMenus.windowId, [...new Set(windowIds)]))
    .orderBy(asc(menus.sortOrder), asc(slotWindowMenus.menuName));
  for (const { windowId, ...menu } of rows) {
    // DB의 check 제약이 정해진 서비스 종류만 허용한다
    const row = { ...menu, serviceType: menu.serviceType as ServiceType };
    result.set(windowId, [...(result.get(windowId) ?? []), row]);
  }
  return result;
}

/** 시간대 상세의 샵과 사진(지금 매물 상세와 같은 모양·순서). 승인된 샵이 아니면 null */
export async function readWindowShopProfile(
  db: DbReader,
  shopId: string,
): Promise<{ shop: SlotWindowShop; imagePaths: string[]; category: ShopCategory } | null> {
  const [row] = await db
    .select({
      shopId: shops.id,
      name: shops.name,
      category: shops.category,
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
    .from(shops)
    .where(and(eq(shops.id, shopId), customerVisibleShop()));
  if (!row) return null;
  const images = await db
    .select({ storagePath: shopImages.storagePath })
    .from(shopImages)
    .where(eq(shopImages.shopId, shopId))
    .orderBy(
      sql`case when ${shopImages.kind} = 'main' then 0 else 1 end`,
      asc(shopImages.sortOrder),
    );
  const { category, ...shop } = row;
  return {
    shop,
    imagePaths: images.map((image) => image.storagePath),
    category: category as ShopCategory,
  };
}

/**
 * 결제 없이 끝난 시간대 칸을 마감(hold_released)으로 닫고 닫은 칸을 돌려준다. windowId를 주면 그 시간대 안만 본다.
 * 다른 손님이 그 시간대를 고를 때(acquireWindowHold)와 10분마다 결제 정리 작업이 부른다
 */
export async function closeStaleWindowHolds(
  db: Pick<ReturnType<typeof getDb>, 'update'>,
  input: { now: Date; windowId?: string },
): Promise<{ slotId: string; windowId: string }[]> {
  const rows = await db
    .update(slots)
    .set({ status: 'closed', closeReason: 'hold_released', closedAt: input.now })
    .where(
      and(
        staleWindowHold(input.now),
        input.windowId ? eq(slots.windowId, input.windowId) : undefined,
      ),
    )
    .returning({ slotId: slots.id, windowId: slots.windowId });
  return rows.map((row) => ({ slotId: row.slotId, windowId: row.windowId! }));
}

/** 저장한 시간대 하나 */
export type SavedWindow = {
  id: string;
  startAt: Date;
  endAt: Date;
  publishAt: Date;
  status: 'scheduled' | 'published';
};

/**
 * 원장님이 켠 묶음마다 시간대 한 줄과, 각 시간대에 올린 서비스(올릴 때 이름·정가·소요 시간·할인가)를 저장한다.
 * 트랜잭션 안에서 부른다(하나라도 실패하면 아무것도 저장하지 않는다). 시작 순으로 돌려준다.
 * 같은 샵의 시간대·매물과 겹치면 DB가 slot_windows_no_overlap으로 막는다(#319 제약·트리거, createSlotWindows가 WINDOW_OVERLAP으로 바꾼다)
 */
export async function insertSlotWindows(
  tx: DbWriter,
  input: {
    shopId: string;
    createdBy: string;
    newCustomerOnly: boolean;
    windows: readonly WindowDraft[];
    menus: readonly WindowMenuDraft[];
  },
): Promise<SavedWindow[]> {
  const saved = await tx
    .insert(slotWindows)
    .values(
      input.windows.map((window) => ({
        shopId: input.shopId,
        startAt: window.start,
        endAt: window.end,
        publishAt: window.publishAt,
        status: window.status,
        newCustomerOnly: input.newCustomerOnly,
        createdBy: input.createdBy,
      })),
    )
    .returning({
      id: slotWindows.id,
      startAt: slotWindows.startAt,
      endAt: slotWindows.endAt,
      publishAt: slotWindows.publishAt,
      status: slotWindows.status,
    });
  await tx
    .insert(slotWindowMenus)
    .values(
      saved.flatMap((window) => input.menus.map((menu) => ({ windowId: window.id, ...menu }))),
    );
  return saved
    .map((window) => ({ ...window, status: window.status as SavedWindow['status'] }))
    .sort((a, b) => a.startAt.getTime() - b.startAt.getTime());
}

/**
 * 그 샵이 마지막으로 올린 시간대의 서비스·할인율과 신규 고객 전용 여부. 지금 숨긴 메뉴는 빼고 메뉴 순서대로 준다.
 * 올린 적 없거나 남은 서비스가 없으면 null(원장님 ① 화면이 채워 둘 것이 없다).
 * member가 디자이너면 자기 서비스가 든 시간대에서 지금 자기 메뉴인 것만 준다(S-415)
 */
export async function readLastWindowSettings(
  db: DbReader,
  shopId: string,
  member?: DesignerScope,
): Promise<LastWindowSettings | null> {
  const ownService = member && ownDesignerCondition(member, slotWindowMenus.designerId);
  const [last] = await db
    .select({ id: slotWindows.id, newCustomerOnly: slotWindows.newCustomerOnly })
    .from(slotWindows)
    .where(
      and(
        eq(slotWindows.shopId, shopId),
        ownService &&
          exists(
            db
              .select({ windowId: slotWindowMenus.windowId })
              .from(slotWindowMenus)
              .where(and(eq(slotWindowMenus.windowId, slotWindows.id), ownService)),
          ),
      ),
    )
    // 한 번에 올린 시간대들은 저장 시각이 같다. 그중 가장 늦은 시간대를 고른다(서비스·할인율은 모두 같다)
    .orderBy(desc(slotWindows.createdAt), desc(slotWindows.startAt))
    .limit(1);
  if (!last) return null;
  const rows = await db
    .select({ menuId: slotWindowMenus.menuId, discountRate: slotWindowMenus.discountRate })
    .from(slotWindowMenus)
    .innerJoin(menus, eq(menus.id, slotWindowMenus.menuId))
    .where(
      and(
        eq(slotWindowMenus.windowId, last.id),
        isNull(menus.hiddenAt),
        member && ownDesignerCondition(member, menus.designerId),
      ),
    )
    .orderBy(asc(menus.sortOrder));
  if (rows.length === 0) return null;
  return { menus: rows, newCustomerOnly: last.newCustomerOnly };
}

/** 그 샵 시간대에 든 서비스마다의 디자이너('정하지 않음'은 null). 없거나 남의 시간대면 빈 목록 */
export async function readWindowDesignerIds(
  db: DbReader,
  input: { shopId: string; windowId: string },
): Promise<(string | null)[]> {
  const rows = await db
    .select({ designerId: slotWindowMenus.designerId })
    .from(slotWindowMenus)
    .innerJoin(slotWindows, eq(slotWindows.id, slotWindowMenus.windowId))
    .where(and(eq(slotWindows.id, input.windowId), eq(slotWindows.shopId, input.shopId)));
  return rows.map((row) => row.designerId);
}

/** 마감할 때 손님이 결제 중이라 남긴 칸 */
export type KeptSlotRow = {
  slotId: string;
  startAt: Date;
  endAt: Date;
  menuName: string;
  holdExpiresAt: Date;
};

/**
 * 내 샵의 게시예정·게시중이고 아직 끝나지 않은 시간대를 마감한다(사유·시각 기록). 트랜잭션 안에서 부른다.
 * 안에서 결제가 끝난 예약은 그대로이고, 결제 없이 끝난 칸은 같이 닫고(hold_released), 손님이 결제 중인 칸(홀딩이 살아 있거나
 * 결제 확인을 기다리는 칸)은 남겨서 돌려준다(#308 ③-2, 11/13 nnoinn). 남긴 칸은 결제하면 예약으로 남고, 결제 없이 끝나면
 * closeStaleWindowHolds가 닫는다. [예약하기]는 시간대 줄을 읽기 잠금하므로, 마감은 진행 중인 [예약하기]가 끝난 뒤에 그 칸까지 보고 남긴다.
 * 없거나 남의 시간대면 WINDOW_NOT_FOUND, 이미 마감했거나 시간이 지났으면 WINDOW_CLOSED
 */
export async function closeWindow(
  tx: Pick<ReturnType<typeof getDb>, 'select' | 'update'>,
  input: {
    shopId: string;
    windowId: string;
    reason: SlotCloseReason;
    /** 운영자 마감(reason admin)일 때 원장님에게 보여 줄 사유 코드(#489). 그 밖에는 넘기지 않는다 */
    adminCloseCode?: AdminCloseCode;
    now: Date;
  },
): Promise<
  | { ok: true; closedAt: Date; keptSlots: KeptSlotRow[] }
  | { ok: false; code: 'WINDOW_NOT_FOUND' | 'WINDOW_CLOSED' }
> {
  const [closed] = await tx
    .update(slotWindows)
    .set({
      status: 'closed',
      closeReason: input.reason,
      adminCloseCode: input.adminCloseCode ?? null,
      closedAt: input.now,
    })
    .where(
      and(
        eq(slotWindows.id, input.windowId),
        eq(slotWindows.shopId, input.shopId),
        inArray(slotWindows.status, ['scheduled', 'published']),
        gt(slotWindows.endAt, input.now),
      ),
    )
    .returning({ closedAt: slotWindows.closedAt });
  if (closed?.closedAt) {
    await closeStaleWindowHolds(tx, { now: input.now, windowId: input.windowId });
    const rows = await tx
      .select({
        slotId: slots.id,
        startAt: slots.startAt,
        endAt: slots.endAt,
        menuName: slots.menuName,
        holdExpiresAt: slots.holdExpiresAt,
      })
      .from(slots)
      .where(and(eq(slots.windowId, input.windowId), eq(slots.status, 'published')))
      .orderBy(asc(slots.startAt));
    const keptSlots = rows.flatMap((row) =>
      // 시간대 안 칸은 홀딩으로만 생긴다(풀면 닫힌다). 홀딩 시각이 없는 칸은 남길 이유가 없다
      row.holdExpiresAt ? [{ ...row, holdExpiresAt: row.holdExpiresAt }] : [],
    );
    return { ok: true, closedAt: closed.closedAt, keptSlots };
  }
  const [found] = await tx
    .select({ id: slotWindows.id })
    .from(slotWindows)
    .where(and(eq(slotWindows.id, input.windowId), eq(slotWindows.shopId, input.shopId)));
  return { ok: false, code: found ? 'WINDOW_CLOSED' : 'WINDOW_NOT_FOUND' };
}

/** 원장님에게 알릴, 마감할 때 남겼다가 결제 없이 닫힌 칸 하나 */
export type ReleasedKeptSlot = {
  slotId: string;
  shopId: string;
  designerId: string | null;
  menuName: string;
  startAt: Date;
  endAt: Date;
};

/**
 * 이 칸들 중 원장님이 시간대를 마감할 때 결제 중이라 남겼다가 결제 없이 닫힌 칸(#308 ③-2). 마감한 시각보다 늦게 hold_released로
 * 닫힌 시간대 칸만 고른다(마감할 때 같이 닫힌 칸과 마감 전에 닫힌 칸은 원장님이 알 필요가 없다). 알림(notifyKeptWindowSlotsReleased)이 쓴다
 */
export async function readReleasedKeptSlots(
  db: DbReader,
  slotIds: readonly string[],
): Promise<ReleasedKeptSlot[]> {
  if (slotIds.length === 0) return [];
  return db
    .select({
      slotId: slots.id,
      shopId: slots.shopId,
      designerId: slots.designerId,
      menuName: slots.menuName,
      startAt: slots.startAt,
      endAt: slots.endAt,
    })
    .from(slots)
    .innerJoin(slotWindows, eq(slotWindows.id, slots.windowId))
    .where(
      and(
        inArray(slots.id, [...new Set(slotIds)]),
        eq(slots.closeReason, 'hold_released'),
        eq(slotWindows.status, 'closed'),
        lt(slotWindows.closedAt, slots.closedAt),
      ),
    );
}
