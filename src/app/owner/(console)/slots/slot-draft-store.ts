// 매물 등록 ①② 서버 검증 (DB, O4, S-201·S-204·S-209). 서버에서만 부른다.
// O5에서 저장할 때도 같은 검증을 트랜잭션 안에서 다시 부른다(tx를 넘긴다). 올릴 수 없는 시각은 DB도 마지막으로 막는다(slot-save.ts overlapFailure).
// 매물 수정(O10)도 같은 검증을 쓰고, 고치는 매물 자신은 보지 않는다(excludeSlotId).
// 겹치는 시간에도 올릴 수 있고, 막는 것은 같은 묶음의 예약과 같은 서비스·같은 시작 시각뿐이다(S-110, busy-items.ts).

import 'server-only';

import { and, eq, gt, inArray, isNull, lt, ne } from 'drizzle-orm';
import { z } from 'zod';

import { getDb } from '@/db';
import { menus, shops, slots, slotWindowMenus, slotWindows } from '@/db/schema';
import type { BusinessHours } from '@/db/schema/shops';
import { fail, ok, type Result } from '@/lib/result';
import { type ExtraOption, isServiceTypeOf, type ShopCategory } from '@/server/policy';

import { ownDesignerCondition } from '@/server/auth';

import type { ShopScope } from '../shop-scope';
import { type BusyItem, startProblem } from './busy-items';
import { MENU_CHANGED, menuChangedMessage } from './seen-menu';
import {
  checkBusinessHours,
  checkStart,
  HOURS_PROBLEM_MESSAGES,
  START_PROBLEM_MESSAGES,
  slotEnd,
  type StartWindow,
  type TimeRange,
} from './slot-time';

type Db = Pick<ReturnType<typeof getDb>, 'select'>;

/** 같은 시간에 이미 있는지 보는 매물 상태(S-209, S-110). 마감·취소·완료는 보지 않는다 */
export const BLOCKING_STATUSES = ['scheduled', 'published', 'reserved'] as const;
/** 같은 시간에 이미 있는지 보는 시간대 매물 상태(#308). 마감한 시간대는 보지 않는다 */
export const BLOCKING_WINDOW_STATUSES = ['scheduled', 'published'] as const;

export const SLOT_DRAFT_ERRORS = {
  MENU_NOT_FOUND: '메뉴를 다시 골라 주세요',
  /** 같은 서비스·같은 시작 시각(slots_same_menu_start_unique, S-110 0028, #615 승인 문구) */
  SLOT_SAME_MENU_START: '같은 서비스를 같은 시각에 이미 올렸어요. 다른 시각을 골라 주세요',
  /** 같은 묶음의 예약이 있는 시간(slots_same_time_reserved, S-110 0028, #615 승인 문구) */
  SLOT_RESERVED_TIME: '이미 예약이 있는 시간이에요. 다른 시각을 골라 주세요',
} as const;

/** 고른 메뉴(매물에 복사할 값) */
export type DraftMenu = {
  id: string;
  serviceType: string;
  name: string;
  description: string | null;
  listPrice: number;
  durationMinutes: number;
  /** 디자이너 이름(S-110). 매물에 그대로 복사한다. 없으면 null */
  designerName: string | null;
  /** 디자이너(S-414). 이름과 같이 매물에 복사한다. 비어 있으면 '정하지 않음' */
  designerId: string | null;
  /** 추가 요금 옵션(S-111 ①). 매물에 그대로 복사한다. 없으면 빈 목록 */
  extraOptions: ExtraOption[];
};

export type SlotDraft = { menu: DraftMenu; start: Date; end: Date };

export type DraftOptions = {
  /** 매물 수정(O10)에서 고치는 매물 자신을 겹침에서 뺀다 */
  excludeSlotId?: string;
  /** 고를 수 있는 시작 시각 범위. 기본은 14일 안(S-205), 게시중 매물을 고칠 때는 48시간 안 */
  window?: StartWindow;
};

const draftSchema = z.object({
  menuId: z.uuid(),
  startAt: z.iso.datetime({ offset: true }),
  /** 화면에서 본 메뉴 값(SeenMenu). 저장할 때만 보낸다. ②의 [다음]처럼 저장하지 않는 확인에는 없다 */
  seen: z.unknown().optional(),
});

/** 매물 등록에 필요한 샵 값(업종, 영업시간). 샵이 없으면 null */
export async function selectSlotShop(
  db: Db,
  shopId: string,
): Promise<{ category: ShopCategory; businessHours: BusinessHours } | null> {
  const [row] = await db
    .select({ category: shops.category, businessHours: shops.businessHours })
    .from(shops)
    .where(eq(shops.id, shopId));
  return row ? { ...row, category: row.category as ShopCategory } : null;
}

/**
 * 그 샵에서 [from, to)와 겹치는 매물 시간(게시예정·게시중·예약됨)과 시간대 매물 시간(게시예정·게시중), 시작 순서.
 * 시간대 안에서 만든 매물(window_id)은 그 시간대 안에 있어서 같이 읽어도 결과가 달라지지 않는다
 */
export async function selectBusyRanges(
  db: Db,
  shopId: string,
  from: Date,
  to: Date,
  { excludeSlotId }: DraftOptions = {},
): Promise<TimeRange[]> {
  const [slotRows, windowRows] = await Promise.all([
    db
      .select({ start: slots.startAt, end: slots.endAt })
      .from(slots)
      .where(
        and(
          eq(slots.shopId, shopId),
          inArray(slots.status, BLOCKING_STATUSES),
          lt(slots.startAt, to),
          gt(slots.endAt, from),
          excludeSlotId ? ne(slots.id, excludeSlotId) : undefined,
        ),
      ),
    db
      .select({ start: slotWindows.startAt, end: slotWindows.endAt })
      .from(slotWindows)
      .where(
        and(
          eq(slotWindows.shopId, shopId),
          inArray(slotWindows.status, BLOCKING_WINDOW_STATUSES),
          lt(slotWindows.startAt, to),
          gt(slotWindows.endAt, from),
        ),
      ),
  ]);
  return [...slotRows, ...windowRows].sort((a, b) => a.start.getTime() - b.start.getTime());
}

/**
 * 그 샵에서 [from, to)와 겹치는 매물(게시예정·게시중·예약됨)과 시간대(게시예정·게시중), 시작 순서.
 * 한 시술 매물을 올릴 수 있는 시각인지(startProblem)와 같이 묶이는 매물(sharedNote)을 볼 때 쓴다(S-110)
 */
export async function selectBusyItems(
  db: Db,
  shopId: string,
  from: Date,
  to: Date,
  { excludeSlotId }: DraftOptions = {},
): Promise<BusyItem[]> {
  const [slotRows, windowRows] = await Promise.all([
    db
      .select({
        start: slots.startAt,
        end: slots.endAt,
        status: slots.status,
        windowId: slots.windowId,
        menuId: slots.menuId,
        name: slots.menuName,
        designerId: slots.designerId,
      })
      .from(slots)
      .where(
        and(
          eq(slots.shopId, shopId),
          inArray(slots.status, BLOCKING_STATUSES),
          lt(slots.startAt, to),
          gt(slots.endAt, from),
          excludeSlotId ? ne(slots.id, excludeSlotId) : undefined,
        ),
      ),
    // 시간대에는 디자이너가 없고 담은 서비스마다 있다. 서비스 수만큼 줄이 나와서 아래에서 시간대 하나로 모은다
    db
      .select({
        id: slotWindows.id,
        start: slotWindows.startAt,
        end: slotWindows.endAt,
        designerId: slotWindowMenus.designerId,
      })
      .from(slotWindows)
      .innerJoin(slotWindowMenus, eq(slotWindowMenus.windowId, slotWindows.id))
      .where(
        and(
          eq(slotWindows.shopId, shopId),
          inArray(slotWindows.status, BLOCKING_WINDOW_STATUSES),
          lt(slotWindows.startAt, to),
          gt(slotWindows.endAt, from),
        ),
      ),
  ]);
  const windows = new Map<string, TimeRange & { designerIds: (string | null)[] }>();
  for (const { id, start, end, designerId } of windowRows) {
    const found = windows.get(id);
    if (found) found.designerIds.push(designerId);
    else windows.set(id, { start, end, designerIds: [designerId] });
  }
  return [
    ...slotRows.map(({ status, windowId, designerId, ...row }): BusyItem => ({
      ...row,
      kind: windowId === null ? 'slot' : 'window_slot',
      reserved: status === 'reserved',
      designerIds: [designerId],
    })),
    ...[...windows.values()].map((row): BusyItem => ({
      ...row,
      kind: 'window',
      reserved: false,
      menuId: null,
      name: null,
    })),
  ].sort((a, b) => a.start.getTime() - b.start.getTime());
}

/**
 * ①② 고른 값을 검증한다. 권한·입점 승인은 부른 쪽이 먼저 확인한다.
 * 메뉴: 그 샵의 숨기지 않은 메뉴(디자이너는 자기 메뉴만, S-415)이고 지금 업종의 서비스 종류 → 시작 시각: 단위·지금 이후·고를 수 있는 범위 안
 * (14일, 게시중 매물을 고칠 때는 48시간) → 영업시간 안(입력한 요일만) → 같은 시간에
 * 올릴 수 있는지(startProblem: 같은 묶음의 예약, 같은 서비스·같은 시작 시각. S-110).
 * 화면에서 본 메뉴 값(seen)을 같이 보냈으면 메뉴 바로 다음에 지금 값과 비교한다(SLOT-20). 소요 시간이 바뀌어 예약과 겹치게 됐을 때
 * 예약이 있다는 안내보다 메뉴가 바뀌었다는 안내가 먼저 나온다
 */
export async function validateSlotDraft(
  db: Db,
  scope: ShopScope,
  input: unknown,
  now: Date,
  options: DraftOptions = {},
): Promise<Result<SlotDraft>> {
  const parsed = draftSchema.safeParse(input);
  if (!parsed.success) return fail('INVALID_INPUT', '메뉴와 시작 시각을 골라 주세요');
  const { shopId } = scope;

  const [shop, [menu]] = await Promise.all([
    selectSlotShop(db, shopId),
    db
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
      })
      .from(menus)
      .where(
        and(
          eq(menus.id, parsed.data.menuId),
          eq(menus.shopId, shopId),
          isNull(menus.hiddenAt),
          ownDesignerCondition(scope, menus.designerId),
        ),
      ),
  ]);
  if (!shop || !menu || !isServiceTypeOf(shop.category, menu.serviceType)) {
    return fail('MENU_NOT_FOUND', SLOT_DRAFT_ERRORS.MENU_NOT_FOUND);
  }
  const { seen } = parsed.data;
  const changed = seen === undefined ? null : menuChangedMessage([{ seen, current: menu }]);
  if (changed) return fail(MENU_CHANGED, changed);

  const start = new Date(parsed.data.startAt);
  const problem = checkStart(start, now, options.window);
  if (problem) return fail(problem, START_PROBLEM_MESSAGES[problem]);

  const end = slotEnd(start, menu.durationMinutes);
  const hoursProblem = checkBusinessHours({ start, end }, shop.businessHours);
  if (hoursProblem) return fail(hoursProblem, HOURS_PROBLEM_MESSAGES[hoursProblem]);

  const busy = await selectBusyItems(db, shopId, start, end, options);
  const blocked = startProblem({ menuId: menu.id, designerId: menu.designerId, start, end }, busy);
  if (blocked) {
    return fail(
      'SLOT_OVERLAP',
      blocked === 'reserved'
        ? SLOT_DRAFT_ERRORS.SLOT_RESERVED_TIME
        : SLOT_DRAFT_ERRORS.SLOT_SAME_MENU_START,
    );
  }
  return ok({ menu, start, end });
}
