// 샵 작업 기록(S-415, MEMBER-18)을 실제 서버 함수로 이어서 본다(실제 DB, TEST_DATABASE_URL이 있을 때만).
// 시간대 매물 올리기·마감, 방문·노쇼 처리, 옵션 환불 신청에 답하기가 누가 어떤 역할로 했는지 남기는지,
// 막힌 요청은 남지 않는지, 기록을 남기지 못하면 바꾼 것도 남지 않는지 본다.
// 권한 확인과 저장은 진짜를 쓰고, 로그인·요청 시각은 tests/flows/fakes의 가짜를 쓴다. 기록의 고치기·지우기를 막는 트리거는 shop-members.db.test.ts가 본다

import { asc, eq } from 'drizzle-orm';
import { afterAll, beforeEach, expect, it, vi } from 'vitest';

import {
  menus,
  orders,
  owners,
  reservations,
  shopActions,
  shopMembers,
  shops,
  slotWindows,
} from '@/db/schema';
import { violatedConstraint } from '@/lib/db-error';
import { respondOptionRefund } from '@/server/refunds/option-refund-request';
import { closeSlotWindow, createSlotWindows } from '@/server/slot-windows/actions';
import { recordVisit } from '@/server/visits/record-visit';

import {
  createTestCustomer,
  createTestDesigner,
  createTestOptionRefundRequest,
  createTestReservation,
  createTestShop,
  createTestUser,
} from '../../../tests/db/fixtures';
import { closeTestDb, describeDb, type TestTx, withRollback } from '../../../tests/db/test-db';
import { dataOf, flow, resetFlow, signIn } from '../../../tests/flows/fakes';

/** 켜면 기록만 없는 계정으로 남기려다 외래 키에 걸린다(기록을 남기지 못한 때) */
const broken = vi.hoisted(() => ({ record: false }));

vi.mock('@/db', async () => (await import('../../../tests/flows/fakes')).fakeDb);
vi.mock(
  '@/lib/request-time',
  async () => (await import('../../../tests/flows/fakes')).fakeRequestTime,
);
vi.mock(
  '@/server/supabase/server',
  async () => (await import('../../../tests/flows/fakes')).fakeSupabase,
);
vi.mock('next/headers', async () => (await import('../../../tests/flows/fakes')).fakeNextHeaders);
vi.mock('next/server', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/server')>()),
  ...(await import('../../../tests/flows/fakes')).fakeNextServer,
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

const kst = (time: string, day = '01') => new Date(`2026-11-${day}T${time}:00+09:00`);
const NOW = kst('08:00');
const ACTOR_FK = 'shop_actions_actor_owner_id_owners_id_fk';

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

/**
 * 서버 함수가 던진 DB 오류의 제약 이름. 함수가 연 트랜잭션만 되돌아갔는지 봐야 해서, savepoint로 감싸는
 * test-db의 violatedConstraint는 쓰지 않는다(감싸면 함수가 따로 저장한 것까지 되돌아가 늘 통과한다)
 */
const constraintOf = (run: Promise<unknown>) =>
  run.then(
    () => 'ok',
    (error: unknown) => violatedConstraint(error),
  );

/** 그 샵에 남은 작업 기록(작업 이름 순). 테스트가 한 트랜잭션이라 남은 시각은 모두 같다 */
const recordsOf = (tx: TestTx, shopId: string) =>
  tx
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

const windowInput = (menuId: string, start: string, end: string) => ({
  ranges: [{ startAt: kst(start).toISOString(), endAt: kst(end).toISOString() }],
  menus: [{ menuId, discountRate: 30 }],
  newCustomerOnly: false,
});

describeDb('샵 작업 기록 (S-415, 실제 DB)', () => {
  beforeEach(() => {
    resetFlow();
    broken.record = false;
  });
  afterAll(closeTestDb);

  it('디자이너가 올린 시간대를 매니저가 마감하면 두 사람이 각자 역할로 남는다. 막힌 마감은 남지 않는다', async () => {
    await withRollback(async (tx) => {
      const { shop, shopId, minjiMenuId, owner, designer, manager } = await setup(tx);
      signIn(owner.userId, 'owner');
      const shared = dataOf(
        await createSlotWindows(shopId, windowInput(shop.menuId, '10:00', '12:00')),
      ).windows[0].windowId;
      signIn(designer.userId, 'owner');
      const mine = dataOf(
        await createSlotWindows(shopId, windowInput(minjiMenuId, '14:00', '16:00')),
      ).windows[0].windowId;
      // 다른 디자이너('정하지 않음')의 시간대는 디자이너가 마감할 수 없다
      expect(codeOf(await closeSlotWindow(shopId, { windowId: shared, reason: 'mistake' }))).toBe(
        'WINDOW_NOT_FOUND',
      );

      signIn(manager.userId, 'owner');
      dataOf(await closeSlotWindow(shopId, { windowId: mine, reason: 'other_channel' }));
      expect(codeOf(await closeSlotWindow(shopId, { windowId: mine, reason: 'mistake' }))).toBe(
        'WINDOW_CLOSED',
      );

      const created = (start: string, end: string) => ({
        action: 'window.create',
        targetType: 'slot_window',
        detail: {
          startAt: kst(start).toISOString(),
          endAt: kst(end).toISOString(),
          menuCount: 1,
        },
      });
      const records = await recordsOf(tx, shopId);
      expect(records).toHaveLength(3);
      expect(records).toEqual(
        expect.arrayContaining([
          {
            ...created('10:00', '12:00'),
            targetId: shared,
            actorOwnerId: owner.ownerId,
            actorRole: 'owner',
          },
          {
            ...created('14:00', '16:00'),
            targetId: mine,
            actorOwnerId: designer.ownerId,
            actorRole: 'designer',
          },
          {
            action: 'window.close',
            targetType: 'slot_window',
            targetId: mine,
            detail: { reason: 'other_channel', keptSlotCount: 0 },
            actorOwnerId: manager.ownerId,
            actorRole: 'manager',
          },
        ]),
      );
    });
  });

  it('방문·노쇼 처리는 처리한 사람으로 한 줄 남고, 이미 처리했거나 다른 디자이너의 예약이라 막히면 남지 않는다', async () => {
    await withRollback(async (tx) => {
      const { shop, shopId, owner, designer, manager } = await setup(tx);
      const customer = await createTestCustomer(tx);
      const book = async (start: string, end: string) =>
        (await createTestReservation(tx, shop, customer.customerId, start, end, 'confirmed'))
          .reservation.id;
      const first = await book('09:00', '10:00');
      const second = await book('10:00', '11:00');
      flow.now = kst('12:00');

      signIn(designer.userId, 'owner');
      expect(codeOf(await recordVisit({ reservationId: first, result: 'visited' }))).toBe(
        'RESERVATION_NOT_FOUND',
      );
      signIn(manager.userId, 'owner');
      dataOf(await recordVisit({ reservationId: first, result: 'visited' }));
      signIn(owner.userId, 'owner');
      expect(codeOf(await recordVisit({ reservationId: first, result: 'no_show' }))).toBe(
        'ALREADY_RECORDED',
      );
      dataOf(await recordVisit({ reservationId: second, result: 'no_show' }));

      const visit = { action: 'reservation.visit', targetType: 'reservation' };
      const records = await recordsOf(tx, shopId);
      expect(records).toHaveLength(2);
      expect(records).toEqual(
        expect.arrayContaining([
          {
            ...visit,
            targetId: first,
            detail: { result: 'visited', skippedOptionIds: [] },
            actorOwnerId: manager.ownerId,
            actorRole: 'manager',
          },
          {
            ...visit,
            targetId: second,
            detail: { result: 'no_show', skippedOptionIds: [] },
            actorOwnerId: owner.ownerId,
            actorRole: 'owner',
          },
        ]),
      );
    });
  });

  it('옵션 환불 신청에 답하면 한 줄 남고, 거절 사유는 남지 않는다', async () => {
    await withRollback(async (tx) => {
      const { shop, shopId, manager } = await setup(tx);
      const customer = await createTestCustomer(tx);
      const { order, reservation } = await createTestReservation(
        tx,
        shop,
        customer.customerId,
        '09:00',
        '10:00',
        'completed',
        { visitResult: 'visited', visitRecordedAt: kst('10:00') },
      );
      await tx
        .update(orders)
        .set({
          extraOptions: [{ id: 'opt-long', name: '기장 추가', amount: 10_000 }],
          optionsAmount: 10_000,
          amount: order.salePrice + 10_000,
        })
        .where(eq(orders.id, order.id));
      const requestId = await createTestOptionRefundRequest(tx, reservation.id, {
        requestedAt: kst('11:00'),
      });
      flow.now = kst('12:00');
      signIn(manager.userId, 'owner');
      dataOf(
        await respondOptionRefund({
          reservationId: reservation.id,
          requestId,
          refundOptionIds: [],
          rejectReason: '기장을 추가했어요',
        }),
      );

      expect(await recordsOf(tx, shopId)).toEqual([
        {
          action: 'reservation.option_refund',
          targetType: 'reservation',
          targetId: reservation.id,
          detail: { requestId, refundOptionIds: [], rejectedOptionCount: 1, refundAmount: 0 },
          actorOwnerId: manager.ownerId,
          actorRole: 'manager',
        },
      ]);
    });
  });

  it('기록을 남기지 못하면 올린 시간대도, 마감도, 방문 처리도 남지 않는다', async () => {
    await withRollback(async (tx) => {
      const { shop, shopId, owner } = await setup(tx);
      const customer = await createTestCustomer(tx);
      const { reservation } = await createTestReservation(
        tx,
        shop,
        customer.customerId,
        '09:00',
        '10:00',
        'confirmed',
      );
      signIn(owner.userId, 'owner');
      const { windowId } = dataOf(
        await createSlotWindows(shopId, windowInput(shop.menuId, '10:00', '12:00')),
      ).windows[0];

      broken.record = true;
      expect(
        await constraintOf(createSlotWindows(shopId, windowInput(shop.menuId, '14:00', '16:00'))),
      ).toBe(ACTOR_FK);
      expect(await constraintOf(closeSlotWindow(shopId, { windowId, reason: 'mistake' }))).toBe(
        ACTOR_FK,
      );
      flow.now = kst('12:00');
      expect(
        await constraintOf(recordVisit({ reservationId: reservation.id, result: 'visited' })),
      ).toBe(ACTOR_FK);

      expect(
        await tx
          .select({ id: slotWindows.id, status: slotWindows.status })
          .from(slotWindows)
          .where(eq(slotWindows.shopId, shopId)),
      ).toEqual([{ id: windowId, status: 'published' }]);
      expect(
        await tx
          .select({ status: reservations.status, visitResult: reservations.visitResult })
          .from(reservations)
          .where(eq(reservations.id, reservation.id)),
      ).toEqual([{ status: 'confirmed', visitResult: null }]);
      expect(await recordsOf(tx, shopId)).toHaveLength(1);
    });
  });
});
