// 매물을 올리고 고치고 마감한 사람이 샵 작업 기록에 남는지(S-415, MEMBER-18, 연결 35) 실제 서버 함수로 본다
// (실제 DB, TEST_DATABASE_URL이 있을 때만). 원장님·매니저·디자이너가 각자 역할로 남는지, 막혔거나 바뀐 것이 없으면 남지 않는지,
// 기록을 남기지 못하면 바꾼 것도 되돌아가는지 본다. 시간대 올리기·마감과 방문 처리의 기록은 server/shop-actions/shop-actions.db.test.ts가 본다.
// 권한 확인과 저장은 진짜를 쓰고, 로그인·요청 시각은 tests/flows/fakes의 가짜를 쓴다

import { and, asc, eq } from 'drizzle-orm';
import { afterAll, beforeEach, expect, it, vi } from 'vitest';

import {
  menus,
  owners,
  reservations,
  shopActions,
  shopMembers,
  shops,
  slots,
  slotWindowMenus,
  slotWindows,
} from '@/db/schema';
import { violatedConstraint } from '@/lib/db-error';
import { createSlotWindows } from '@/server/slot-windows/actions';

import {
  createTestCustomer,
  createTestDesigner,
  createTestReservation,
  createTestShop,
  createTestUser,
  testSlot,
} from '../../../../../tests/db/fixtures';
import {
  closeTestDb,
  describeDb,
  type TestTx,
  withRollback,
} from '../../../../../tests/db/test-db';
import { dataOf, flow, resetFlow, signIn } from '../../../../../tests/flows/fakes';
import { readOwnerFaultReopen, reopenOwnerFaultSameTime } from '../reservations/actions';
import { createSlot } from './new/actions';
import { partialClose } from './partial-close/actions';
import { updateWindowRates } from './window/actions';
import { closeSlot, relistSlot, updateSlot } from './actions';

/** 켜면 없는 계정으로 남기려다 외래 키에 걸린다(기록을 남기지 못한 때) */
const broken = vi.hoisted(() => ({ record: false }));

vi.mock('@/db', async () => (await import('../../../../../tests/flows/fakes')).fakeDb);
vi.mock(
  '@/lib/request-time',
  async () => (await import('../../../../../tests/flows/fakes')).fakeRequestTime,
);
vi.mock(
  '@/server/supabase/server',
  async () => (await import('../../../../../tests/flows/fakes')).fakeSupabase,
);
vi.mock(
  'next/headers',
  async () => (await import('../../../../../tests/flows/fakes')).fakeNextHeaders,
);
vi.mock('next/server', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/server')>()),
  ...(await import('../../../../../tests/flows/fakes')).fakeNextServer,
}));
vi.mock('next/cache', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/cache')>()),
  refresh: () => {},
}));
// 재등록은 대시보드로 보내면서 끝난다. 여기서는 옮기지 않는다
vi.mock('next/navigation', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/navigation')>()),
  redirect: () => {},
}));
vi.mock('@/server/shop-actions', async (importOriginal) => {
  const real = await importOriginal<typeof import('@/server/shop-actions')>();
  const recordShopActions: typeof real.recordShopActions = (tx, actor, entries) =>
    real.recordShopActions(
      tx,
      broken.record ? { ...actor, ownerId: crypto.randomUUID() } : actor,
      entries,
    );
  return { ...real, recordShopActions };
});

const kst = (time: string) => new Date(`2026-11-01T${time}:00+09:00`);
const NOW = kst('08:00');
const ACTOR_FK = 'shop_actions_actor_owner_id_owners_id_fk';

const range = (start: string, end: string) => ({
  startAt: kst(start).toISOString(),
  endAt: kst(end).toISOString(),
});
const slotInput = (menuId: string, start: string, discountRate = 30) => ({
  menuId,
  startAt: kst(start).toISOString(),
  discountRate,
  newCustomerOnly: false,
});

/** 승인된 샵에 디자이너 민지(계정 연결, 자기 메뉴 하나)와 매니저만인 계정. 샵의 커트 메뉴는 디자이너를 정하지 않았다 */
async function setup(tx: TestTx) {
  flow.db = tx;
  flow.now = NOW;
  const shop = await createTestShop(tx, { status: 'approved' });
  const { shopId } = shop;
  const [{ ownerId }] = await tx
    .select({ ownerId: shops.ownerId })
    .from(shops)
    .where(eq(shops.id, shopId));
  const minji = await createTestDesigner(tx, shopId, '민지');
  const [minjiMenu] = await tx
    .insert(menus)
    .values({
      shopId,
      serviceType: 'cut',
      name: '민지 커트',
      listPrice: 20_000,
      durationMinutes: 60,
      sortOrder: 1,
      designerName: '민지',
      designerId: minji,
    })
    .returning({ id: menus.id });
  const addStaff = async (staff: { designerId: string | null; isManager: boolean }) => {
    const userId = await createTestUser(tx);
    const [account] = await tx
      .insert(owners)
      .values({ userId, name: '김민지', phone: '000-0000-0000' })
      .returning({ id: owners.id });
    await tx.insert(shopMembers).values({
      shopId,
      ownerId: account.id,
      role: 'staff',
      invitedBy: ownerId,
      joinedAt: new Date('2026-10-25T03:00:00Z'),
      ...staff,
    });
    return { userId, ownerId: account.id };
  };
  return {
    shop,
    shopId,
    minjiMenuId: minjiMenu.id,
    owner: { userId: shop.createdBy, ownerId },
    designer: await addStaff({ designerId: minji, isManager: false }),
    manager: await addStaff({ designerId: null, isManager: true }),
  };
}

const codeOf = (result: { ok: boolean; error?: { code: string } }) =>
  result.ok ? 'ok' : result.error!.code;

/** 서버 함수가 던진 DB 오류의 제약 이름. 함수가 연 트랜잭션만 되돌아갔는지 봐야 해서 savepoint로 감싸지 않는다 */
const constraintOf = (run: Promise<unknown>) =>
  run.then(
    () => 'ok',
    (error: unknown) => violatedConstraint(error),
  );

/** 그 샵에 남은 작업 기록(작업 이름 순). 준비하면서 남은 시간대 올리기(window.create)는 뺀다 */
const recordsOf = async (tx: TestTx, shopId: string) => {
  const rows = await tx
    .select({
      actorOwnerId: shopActions.actorOwnerId,
      actorRole: shopActions.actorRole,
      action: shopActions.action,
      targetType: shopActions.targetType,
      targetId: shopActions.targetId,
      detail: shopActions.detail,
    })
    .from(shopActions)
    .where(eq(shopActions.shopId, shopId))
    .orderBy(asc(shopActions.action));
  return rows.filter((row) => row.action !== 'window.create');
};

const addWindow = async (shopId: string, menuId: string, start: string, end: string) =>
  dataOf(
    await createSlotWindows(shopId, {
      ranges: [range(start, end)],
      menus: [{ menuId, discountRate: 30 }],
      newCustomerOnly: false,
    }),
  ).windows[0].windowId;

/** 원장님 사정으로 취소한 10시 예약과, 그 예약 때문에 같이 마감된 10시 반 매물 */
async function ownerFaultWithClosed(tx: TestTx, shop: Awaited<ReturnType<typeof createTestShop>>) {
  const { customerId } = await createTestCustomer(tx);
  const { reservation } = await createTestReservation(
    tx,
    shop,
    customerId,
    '10:00',
    '11:00',
    'cancelled',
    { cancelActor: 'owner_fault', cancelledAt: NOW },
  );
  const [closed] = await tx
    .insert(slots)
    .values(
      testSlot(shop, '10:30', '11:30', {
        status: 'closed',
        closeReason: 'same_time_booked',
        closedAt: NOW,
      }),
    )
    .returning({ id: slots.id });
  return { reservationId: reservation.id, closedSlotId: closed.id };
}

describeDb('매물 작업 기록 (S-415 MEMBER-18, 실제 DB)', () => {
  beforeEach(() => {
    resetFlow();
    broken.record = false;
  });
  afterAll(closeTestDb);

  it('디자이너가 올리고 매니저가 고치고 원장님이 마감하면 각자 역할로 남는다. 막혔거나 같은 값이면 남지 않는다', async () => {
    await withRollback(async (tx) => {
      const { shop, shopId, minjiMenuId, owner, designer, manager } = await setup(tx);
      const [shared] = await tx
        .insert(slots)
        .values(testSlot(shop, '10:00', '11:00'))
        .returning({ id: slots.id });

      signIn(designer.userId, 'owner');
      const { slotId } = dataOf(await createSlot(shopId, slotInput(minjiMenuId, '14:00')));
      // 디자이너를 정하지 않은 매물은 디자이너가 다룰 수 없다
      expect(codeOf(await closeSlot(shopId, shared.id, 'other'))).toBe('SLOT_NOT_FOUND');

      signIn(manager.userId, 'owner');
      const edited = {
        ...slotInput(minjiMenuId, '15:00', 40),
        opened: slotInput(minjiMenuId, '14:00'),
      };
      expect(dataOf(await updateSlot(shopId, slotId, edited))).toEqual({
        slotId,
        salePrice: 12_000,
        publishAt: null,
      });
      dataOf(await updateSlot(shopId, slotId, edited));

      signIn(owner.userId, 'owner');
      expect(await closeSlot(shopId, slotId, 'mistake')).toEqual({ ok: true, data: null });
      expect(codeOf(await closeSlot(shopId, slotId, 'other'))).not.toBe('ok');

      const slot = { targetType: 'slot', targetId: slotId };
      expect(await recordsOf(tx, shopId)).toEqual([
        {
          ...slot,
          action: 'slot.close',
          detail: { reason: 'mistake' },
          actorOwnerId: owner.ownerId,
          actorRole: 'owner',
        },
        {
          ...slot,
          action: 'slot.create',
          detail: {},
          actorOwnerId: designer.ownerId,
          actorRole: 'designer',
        },
        {
          ...slot,
          action: 'slot.update',
          detail: { changed: ['startAt', 'discountRate'] },
          actorOwnerId: manager.ownerId,
          actorRole: 'manager',
        },
      ]);
    });
  });

  it('취소된 매물을 다시 올리면 새 매물에 slot.create가 남고 원래 매물 id를 같이 적는다', async () => {
    await withRollback(async (tx) => {
      const { shop, shopId, manager } = await setup(tx);
      const [original] = await tx
        .insert(slots)
        .values(testSlot(shop, '14:00', '15:00', { status: 'cancelled' }))
        .returning({ id: slots.id });

      signIn(manager.userId, 'owner');
      await relistSlot(shopId, original.id);
      // 한 번 더 누르면 이미 다시 올린 매물이라 막힌다
      expect(codeOf(await relistSlot(shopId, original.id))).toBe('ALREADY_RELISTED');

      const [created] = await tx
        .select({ id: slots.id })
        .from(slots)
        .where(eq(slots.relistedFromSlotId, original.id));
      expect(await recordsOf(tx, shopId)).toEqual([
        {
          action: 'slot.create',
          targetType: 'slot',
          targetId: created.id,
          detail: { relistedFromSlotId: original.id },
          actorOwnerId: manager.ownerId,
          actorRole: 'manager',
        },
      ]);
    });
  });

  it('시간대 할인율은 바뀐 서비스만, 부분 마감은 샵에 한 줄로 개수만 남는다', async () => {
    await withRollback(async (tx) => {
      const { shop, shopId, owner, manager } = await setup(tx);
      signIn(owner.userId, 'owner');
      const whole = await addWindow(shopId, shop.menuId, '14:00', '16:00');
      await addWindow(shopId, shop.menuId, '17:00', '19:00');
      await tx.insert(slots).values(testSlot(shop, '10:00', '11:00'));

      const rates = {
        windowId: whole,
        rates: [{ menuId: shop.menuId, discountRate: 40, openedRate: 30 }],
      };
      expect(dataOf(await updateWindowRates(shopId, rates))).toEqual({ changed: 1 });
      await updateWindowRates(shopId, rates);

      signIn(manager.userId, 'owner');
      const input = {
        ranges: [range('10:00', '11:00'), range('14:00', '16:00'), range('17:00', '18:00')],
        designers: [],
      };
      expect(dataOf(await partialClose(shopId, input))).toMatchObject({
        closedSlots: 1,
        closedWindows: 1,
        blockedWindows: 1,
      });
      expect(codeOf(await partialClose(shopId, input))).toBe('NOTHING_TO_CLOSE');

      expect(await recordsOf(tx, shopId)).toEqual([
        {
          action: 'shop.partial_close',
          targetType: 'shop',
          targetId: shopId,
          detail: { closedSlotCount: 1, closedWindowCount: 1, blockedWindowCount: 1 },
          actorOwnerId: manager.ownerId,
          actorRole: 'manager',
        },
        {
          action: 'window.update',
          targetType: 'slot_window',
          targetId: whole,
          detail: { menuIds: [shop.menuId] },
          actorOwnerId: owner.ownerId,
          actorRole: 'owner',
        },
      ]);
    });
  });

  it('원장님 사정 취소 뒤 [다시 열기]는 연 때 한 번만 남고, 매니저가 열면 매니저로 남는다. 디자이너는 막힌다', async () => {
    await withRollback(async (tx) => {
      const { shop, shopId, designer, manager } = await setup(tx);
      const { reservationId } = await ownerFaultWithClosed(tx, shop);

      signIn(designer.userId, 'owner');
      expect(codeOf(await readOwnerFaultReopen(reservationId))).toBe('MANAGER_ONLY');
      expect(codeOf(await reopenOwnerFaultSameTime(reservationId))).toBe('MANAGER_ONLY');
      // 다른 샵의 매니저가 부르면 있는지도 알려 주지 않고 열지 않는다
      const other = await setup(tx);
      signIn(other.manager.userId, 'owner');
      const unknown = { status: 'not_owner_fault' };
      expect(dataOf(await readOwnerFaultReopen(reservationId))).toEqual(unknown);
      expect(dataOf(await reopenOwnerFaultSameTime(reservationId))).toEqual(unknown);

      signIn(manager.userId, 'owner');
      expect(dataOf(await readOwnerFaultReopen(reservationId))).toEqual({
        status: 'available',
        slotCount: 1,
        windowCount: 0,
      });
      expect(dataOf(await reopenOwnerFaultSameTime(reservationId))).toEqual({
        status: 'reopened',
        slotCount: 1,
        windowCount: 0,
      });
      expect(dataOf(await reopenOwnerFaultSameTime(reservationId))).toEqual({ status: 'done' });

      expect(await recordsOf(tx, shopId)).toEqual([
        {
          action: 'reservation.reopen',
          targetType: 'reservation',
          targetId: reservationId,
          detail: { slotCount: 1, windowCount: 0 },
          actorOwnerId: manager.ownerId,
          actorRole: 'manager',
        },
      ]);
    });
  });

  it('기록을 남기지 못하면 등록·재등록·수정·마감·할인율·부분 마감·다시 열기도 남지 않는다', async () => {
    await withRollback(async (tx) => {
      const { shop, shopId, owner } = await setup(tx);
      signIn(owner.userId, 'owner');
      const windowId = await addWindow(shopId, shop.menuId, '17:00', '19:00');
      const { reservationId, closedSlotId } = await ownerFaultWithClosed(tx, shop);
      const [open, cancelled] = await tx
        .insert(slots)
        .values([
          testSlot(shop, '12:00', '13:00'),
          testSlot(shop, '15:00', '16:00', { status: 'cancelled' }),
        ])
        .returning({ id: slots.id });
      const stateOf = () =>
        tx
          .select({
            id: slots.id,
            status: slots.status,
            startAt: slots.startAt,
            closeReason: slots.closeReason,
          })
          .from(slots)
          .where(eq(slots.shopId, shopId))
          .orderBy(asc(slots.startAt), asc(slots.id));
      const before = await stateOf();

      broken.record = true;
      for (const run of [
        () => createSlot(shopId, slotInput(shop.menuId, '14:00')),
        () => relistSlot(shopId, cancelled.id),
        () =>
          updateSlot(shopId, open.id, {
            ...slotInput(shop.menuId, '13:30'),
            opened: slotInput(shop.menuId, '12:00'),
          }),
        () => closeSlot(shopId, open.id, 'mistake'),
        () =>
          updateWindowRates(shopId, {
            windowId,
            rates: [{ menuId: shop.menuId, discountRate: 40, openedRate: 30 }],
          }),
        () => partialClose(shopId, { ranges: [range('12:00', '19:00')], designers: [] }),
        () => reopenOwnerFaultSameTime(reservationId),
      ]) {
        expect(await constraintOf(run())).toBe(ACTOR_FK);
      }

      expect(await stateOf()).toEqual(before);
      expect(before.find((slot) => slot.id === closedSlotId)?.status).toBe('closed');
      const [window] = await tx
        .select({ status: slotWindows.status, discountRate: slotWindowMenus.discountRate })
        .from(slotWindows)
        .innerJoin(slotWindowMenus, eq(slotWindowMenus.windowId, slotWindows.id))
        .where(and(eq(slotWindows.id, windowId), eq(slotWindows.shopId, shopId)));
      expect(window).toEqual({ status: 'published', discountRate: 30 });
      const [reservation] = await tx
        .select({ reopenedAt: reservations.sameTimeReopenedAt })
        .from(reservations)
        .where(eq(reservations.id, reservationId));
      expect(reservation).toEqual({ reopenedAt: null });
      expect(await recordsOf(tx, shopId)).toEqual([]);
    });
  });
});
