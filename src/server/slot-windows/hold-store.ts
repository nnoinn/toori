// 시간대 매물 [예약하기] 홀딩 저장 (C-404·X-304, #308 ③). 서버에서만 부른다.
// - acquireWindowHold: 고른 서비스·시작 시각으로 매물 한 칸(window_id)을 만들어 10분 홀딩한다. 지금 매물 홀딩(acquireHold)과 같은 규칙:
//   한 고객은 동시에 1개만(고객 줄을 잠근다), 신규 고객 전용, 승인된 샵. 두 손님이 같은 시간을 동시에 고르면
//   샵 줄을 잠가 차례로 처리해서, 뒤 사람은 앞 사람이 만든 칸을 보고 TIME_TAKEN이 된다(S-110 2-1, 0028에서 매물 겹침 제약을 빼서, #615 7번).
//   고른 서비스의 디자이너와 같은 묶음의 예약·결제 중·원장님 사정 취소 시간만 막는다(S-110 2-2)
// 결제 없이 끝난 칸 닫기(closeStaleWindowHolds)는 마감(closeWindow)도 같이 써서 store.ts에 있다

import 'server-only';

import { and, eq, gt, inArray, isNull, lte } from 'drizzle-orm';

import type { getDb } from '@/db';
import { customers, shops, slots, slotWindowMenus, slotWindows } from '@/db/schema';
import type { ServiceType } from '@/server/policy';
import { slotIsOnHold, slotStatusIs } from '@/features/slot-status/slot-status-sql';
import { isNewCustomer } from '@/server/customers';
import { recordHoldStart } from '@/server/payments/hold-log-store';
import { HOLD_MINUTES } from '@/server/policy';
import { customerVisibleShop } from '@/server/shops/visibility';
import { lockShopRow } from '@/server/slots/same-time';

import { busyFor, windowStarts } from './starts';
import { closeStaleWindowHolds, readOccupiedRanges, readWindowBlocks } from './store';

type Tx = Pick<
  ReturnType<typeof getDb>,
  'select' | 'selectDistinct' | 'insert' | 'update' | 'execute'
>;

const MINUTE_MS = 60 * 1000;

/** 손님이 고른 시간대 칸: 시간대·서비스·시작 시각 */
type WantedWindowSlot = {
  windowId: string;
  menuId: string;
  startAt: Date;
  customerId: string;
  now: Date;
};

/** 지금 살아 있는 내 홀딩이 바로 이 칸인지. 점검으로 새 홀딩을 막는 동안 이 칸만 지나가게 한다(#1053) */
export async function holdsWindowSlot(
  db: Pick<ReturnType<typeof getDb>, 'select'>,
  { windowId, menuId, startAt, customerId, now }: WantedWindowSlot,
): Promise<boolean> {
  const [mine] = await db
    .select({ id: slots.id })
    .from(slots)
    .where(
      and(
        eq(slots.holdCustomerId, customerId),
        eq(slots.windowId, windowId),
        eq(slots.menuId, menuId),
        eq(slots.startAt, startAt),
        slotIsOnHold(now),
        slotStatusIs('published', now),
      ),
    )
    .limit(1);
  return mine !== undefined;
}

export type WindowHoldOutcome =
  | { ok: true; slotId: string; holdExpiresAt: Date }
  | { ok: false; code: 'SLOT_NOT_AVAILABLE' | 'NEW_CUSTOMER_ONLY' | 'TIME_TAKEN' }
  | { ok: false; code: 'ALREADY_HOLDING'; heldSlotId: string };

/**
 * 시간대 [예약하기]. 트랜잭션 안에서 부른다: getDb().transaction((tx) => acquireWindowHold(tx, {...})).
 * 이미 같은 시간대·서비스·시작 시각을 내가 홀딩 중이면 그 홀딩을 그대로 돌려준다(늘리지 않는다, holdSlot과 같다).
 * 같은 시간을 다른 손님이 동시에 고르면 샵 줄 잠금으로 차례로 처리해, 뒤 사람은 TIME_TAKEN이다
 */
export async function acquireWindowHold(
  tx: Tx,
  input: WantedWindowSlot,
): Promise<WindowHoldOutcome> {
  const { windowId, menuId, startAt, customerId, now } = input;

  // 같은 고객이 두 칸을 동시에 눌러도 차례로 처리되게 고객 줄을 잠근다(acquireHold와 같다)
  const [active] = await tx
    .select({ id: customers.id })
    .from(customers)
    .where(and(eq(customers.id, customerId), isNull(customers.withdrawnAt)))
    .for('update');
  // 잠금을 기다리는 사이 이 고객이 탈퇴했으면(#154, 탈퇴도 이 줄을 잠근다) 홀딩하지 않는다
  if (!active) return { ok: false, code: 'SLOT_NOT_AVAILABLE' };

  const [mine] = await tx
    .select({
      slotId: slots.id,
      windowId: slots.windowId,
      menuId: slots.menuId,
      startAt: slots.startAt,
      holdExpiresAt: slots.holdExpiresAt,
    })
    .from(slots)
    .where(
      and(eq(slots.holdCustomerId, customerId), slotIsOnHold(now), slotStatusIs('published', now)),
    )
    .limit(1);
  if (mine) {
    const same =
      mine.windowId === windowId &&
      mine.menuId === menuId &&
      mine.startAt.getTime() === startAt.getTime();
    if (same && mine.holdExpiresAt) {
      return { ok: true, slotId: mine.slotId, holdExpiresAt: mine.holdExpiresAt };
    }
    return { ok: false, code: 'ALREADY_HOLDING', heldSlotId: mine.slotId };
  }

  // 같은 샵의 홀딩·결제 확정이 차례로 돌게 샵 줄을 잠근다. 잠근 뒤 차 있는 시간을 읽어서, 동시에 같은 시간을 고른 뒤 사람은 앞 사람의 칸을 본다.
  // 시간대 줄보다 먼저 잠근다. 부분 마감과 디자이너 숨기기가 샵 줄 → 시간대 줄 순서로 잠가서, 거꾸로 잠그면 서로 상대가 잠근 줄을
  // 기다리다 DB가 한쪽을 실패시킨다(교착). 시간대의 샵은 바뀌지 않아서 잠그지 않고 먼저 읽어도 된다(결제 확정과 같다, #715)
  const [owning] = await tx
    .select({ shopId: slotWindows.shopId })
    .from(slotWindows)
    .where(eq(slotWindows.id, windowId));
  if (!owning) return { ok: false, code: 'SLOT_NOT_AVAILABLE' };
  await lockShopRow(tx, owning.shopId);

  // 원장님이 그 사이 마감하지 못하게 시간대 줄을 읽기 잠금한다(마감은 이 트랜잭션이 끝난 뒤에 이 칸을 보고 남긴다)
  const [window] = await tx
    .select({
      shopId: slotWindows.shopId,
      startAt: slotWindows.startAt,
      endAt: slotWindows.endAt,
      publishAt: slotWindows.publishAt,
      newCustomerOnly: slotWindows.newCustomerOnly,
      createdBy: slotWindows.createdBy,
    })
    .from(slotWindows)
    .innerJoin(shops, eq(shops.id, slotWindows.shopId))
    .where(
      and(
        eq(slotWindows.id, windowId),
        inArray(slotWindows.status, ['scheduled', 'published']),
        lte(slotWindows.publishAt, now),
        gt(slotWindows.endAt, now),
        customerVisibleShop(),
      ),
    )
    .for('share', { of: slotWindows });
  if (!window) return { ok: false, code: 'SLOT_NOT_AVAILABLE' };
  if (window.newCustomerOnly && !(await isNewCustomer(customerId, window.shopId, tx))) {
    return { ok: false, code: 'NEW_CUSTOMER_ONLY' };
  }

  const [menu] = await tx
    .select({
      serviceType: slotWindowMenus.serviceType,
      menuName: slotWindowMenus.menuName,
      menuDescription: slotWindowMenus.menuDescription,
      listPrice: slotWindowMenus.listPrice,
      durationMinutes: slotWindowMenus.durationMinutes,
      discountRate: slotWindowMenus.discountRate,
      salePrice: slotWindowMenus.salePrice,
      designerName: slotWindowMenus.designerName,
      designerId: slotWindowMenus.designerId,
      extraOptions: slotWindowMenus.extraOptions,
    })
    .from(slotWindowMenus)
    .where(and(eq(slotWindowMenus.windowId, windowId), eq(slotWindowMenus.menuId, menuId)));
  if (!menu) return { ok: false, code: 'SLOT_NOT_AVAILABLE' };

  // 결제 없이 끝난 칸이 그 시간을 막고 있으면 지금 닫는다(다른 손님이 그 시간을 누르면 그때, #308 ③)
  await closeStaleWindowHolds(tx, { now, windowId });

  const range = { start: window.startAt, end: window.endAt };
  const occupied = await readOccupiedRanges(tx, {
    shopId: window.shopId,
    from: range.start,
    to: range.end,
    now,
  });
  // 원장님이 부분 마감(S-210)으로 막은 시간도 차 있는 시간처럼 뺀다. 부분 마감도 샵 줄을 먼저 잠그고 넣어서 섞이지 않는다
  const blocks = (await readWindowBlocks(tx, [windowId])).get(windowId) ?? [];
  // 고른 서비스의 디자이너와 같은 묶음의 시간만 본다(다른 디자이너의 예약·결제 중은 막지 않는다, S-110 2-2)
  const chosen = windowStarts({
    window: range,
    durationMinutes: menu.durationMinutes,
    occupied: busyFor([...occupied, ...blocks], menu.designerId),
    now,
  }).find((start) => start.start.getTime() === startAt.getTime());
  if (!chosen) return { ok: false, code: 'TIME_TAKEN' };

  const holdExpiresAt = new Date(now.getTime() + HOLD_MINUTES * MINUTE_MS);
  const [created] = await tx
    .insert(slots)
    .values({
      shopId: window.shopId,
      menuId,
      // DB의 check 제약이 정해진 서비스 종류만 허용한다
      serviceType: menu.serviceType as ServiceType,
      menuName: menu.menuName,
      menuDescription: menu.menuDescription,
      listPrice: menu.listPrice,
      durationMinutes: menu.durationMinutes,
      discountRate: menu.discountRate,
      salePrice: menu.salePrice,
      // 시간대 서비스에 올릴 때 복사한 디자이너(이름·designer_id)·옵션을 그대로 옮긴다(S-110·S-111 ①, #658)
      designerName: menu.designerName,
      designerId: menu.designerId,
      extraOptions: menu.extraOptions,
      newCustomerOnly: window.newCustomerOnly,
      startAt: chosen.start,
      endAt: chosen.end,
      // 시간대가 게시된 시각. 시간대 안 칸은 따로 게시하지 않는다
      publishAt: window.publishAt,
      status: 'published',
      holdCustomerId: customerId,
      holdExpiresAt,
      windowId,
      // 칸을 올린 사람은 시간대를 올린 원장님이다(손님은 고르기만 했다)
      createdBy: window.createdBy,
    })
    .returning({ id: slots.id });
  // 홀딩 기록(X-305): 시간대에서 시작한 홀딩이라 시간대도 남긴다
  await recordHoldStart(tx, {
    slotId: created.id,
    windowId,
    startedAt: now,
    expiresAt: holdExpiresAt,
  });
  return { ok: true, slotId: created.id, holdExpiresAt };
}
