// 내 예약 조회가 본인 예약만, 탭별로, 순서대로 돌려주는지 실제 DB로 본다(X-102, C-501·C-502).
// TEST_DATABASE_URL이 있을 때만 돈다(PR 자동 검사). docs/tech-guide.md 3-4 "DB 테스트"

import { afterAll, expect, it } from 'vitest';

import { eq } from 'drizzle-orm';

import { agreedCancelRequests, customers, menus, orders, refunds, slots } from '@/db/schema';

import {
  createTestCustomer,
  createTestReservation,
  createTestShop,
  designerNamed,
  TEST_LOCATION,
} from '../../../../../tests/db/fixtures';
import { closeTestDb, describeDb, withRollback } from '../../../../../tests/db/test-db';
import { selectMyReservationDetail, selectMyReservations } from './queries';

afterAll(closeTestDb);

/** 테스트 예약(11/1)은 모두 시작 전 */
const NOW = new Date('2026-10-31T09:00:00+09:00');

describeDb('내 예약 조회', () => {
  it('본인 예약만, 탭별로, 예정은 가까운 순', async () => {
    await withRollback(async (tx) => {
      const shop = await createTestShop(tx, { status: 'approved' });
      const me = await createTestCustomer(tx);
      const other = await createTestCustomer(tx);

      await createTestReservation(tx, shop, me.customerId, '15:00', '16:00', 'confirmed');
      await createTestReservation(tx, shop, me.customerId, '11:00', '12:00', 'confirmed');
      await createTestReservation(tx, shop, me.customerId, '09:00', '10:00', 'completed', {
        visitResult: 'no_show',
      });
      await createTestReservation(tx, shop, other.customerId, '13:00', '14:00', 'confirmed');

      const upcoming = await selectMyReservations(tx, me.customerId, 'upcoming', NOW);
      expect(upcoming.map((item) => new Date(item.startAt).getUTCHours())).toEqual([2, 6]); // 11시, 15시(한국)
      // 카드의 "~ 끝 시각"(#359 2번): 12시, 16시(한국)
      expect(upcoming.map((item) => new Date(item.endAt).getUTCHours())).toEqual([3, 7]);
      expect(upcoming.every((item) => !item.noShow)).toBe(true);

      const completed = await selectMyReservations(tx, me.customerId, 'completed', NOW);
      expect(completed).toHaveLength(1);
      expect(completed[0].noShow).toBe(true);

      expect(await selectMyReservations(tx, me.customerId, 'cancelled', NOW)).toEqual([]);
    });
  });

  it('합의 후 취소 요청 뱃지: 가장 최근 요청이 답 기한 전이면 붙고, 거절·만료면 없다(#359 3번)', async () => {
    await withRollback(async (tx) => {
      const shop = await createTestShop(tx, { status: 'approved' });
      const me = await createTestCustomer(tx);
      const request = (
        reservationId: string,
        status: 'requested' | 'declined',
        requestedAt: string,
        expiresAt: string,
      ) =>
        tx.insert(agreedCancelRequests).values({
          reservationId,
          requestedBy: shop.createdBy,
          reason: 'style_mismatch',
          status,
          requestedAt: new Date(requestedAt),
          expiresAt: new Date(expiresAt),
          respondedAt: status === 'declined' ? new Date(requestedAt) : null,
        });

      const pending = await createTestReservation(
        tx,
        shop,
        me.customerId,
        '10:00',
        '11:00',
        'confirmed',
      );
      const expired = await createTestReservation(
        tx,
        shop,
        me.customerId,
        '12:00',
        '13:00',
        'confirmed',
      );
      const declinedThenAgain = await createTestReservation(
        tx,
        shop,
        me.customerId,
        '14:00',
        '15:00',
        'confirmed',
      );
      const declined = await createTestReservation(
        tx,
        shop,
        me.customerId,
        '16:00',
        '17:00',
        'confirmed',
      );
      // 지금(10/31 09:00) 기준: 답 기한 전 / 답 기한 지남(상태는 아직 requested)
      await request(
        pending.reservation.id,
        'requested',
        '2026-10-31T08:00:00+09:00',
        '2026-11-01T08:00:00+09:00',
      );
      await request(
        expired.reservation.id,
        'requested',
        '2026-10-30T08:00:00+09:00',
        '2026-10-31T08:00:00+09:00',
      );
      // 거절한 뒤 원장님이 다시 요청 → 가장 최근 요청으로 본다
      await request(
        declinedThenAgain.reservation.id,
        'declined',
        '2026-10-30T08:00:00+09:00',
        '2026-10-31T08:00:00+09:00',
      );
      await request(
        declinedThenAgain.reservation.id,
        'requested',
        '2026-10-31T08:30:00+09:00',
        '2026-11-01T08:30:00+09:00',
      );
      await request(
        declined.reservation.id,
        'declined',
        '2026-10-31T08:00:00+09:00',
        '2026-11-01T08:00:00+09:00',
      );

      const upcoming = await selectMyReservations(tx, me.customerId, 'upcoming', NOW);
      expect(upcoming.map((item) => item.agreedCancelPending)).toEqual([true, false, true, false]);
    });
  });

  it('디자이너 이름(S-110): 목록·상세에 예약한 매물에 옮겨 적은 이름 그대로(메뉴를 나중에 고쳐도), 비어 있으면 null', async () => {
    await withRollback(async (tx) => {
      const shop = await createTestShop(tx, { status: 'approved' });
      const me = await createTestCustomer(tx);
      const named = await createTestReservation(
        tx,
        shop,
        me.customerId,
        '10:00',
        '11:00',
        'confirmed',
      );
      const unnamed = await createTestReservation(
        tx,
        shop,
        me.customerId,
        '12:00',
        '13:00',
        'confirmed',
      );
      // 원장님이 매물을 올릴 때 메뉴에서 옮겨 적은 이름(시간대에서 예약한 매물은 고른 서비스의 이름, WINDOW-09)
      await tx
        .update(slots)
        .set(await designerNamed(tx, shop.shopId, '지수'))
        .where(eq(slots.id, named.slot.id));
      // 예약한 뒤 원장님이 메뉴의 디자이너 이름을 바꿔도 예약에 보이는 이름은 그대로다
      await tx
        .update(menus)
        .set(await designerNamed(tx, shop.shopId, '민지'))
        .where(eq(menus.id, shop.menuId));

      const upcoming = await selectMyReservations(tx, me.customerId, 'upcoming', NOW);
      expect(upcoming.map((item) => [item.reservationId, item.designerName])).toEqual([
        [named.reservation.id, '지수'],
        [unnamed.reservation.id, null],
      ]);
      const detailOf = (reservationId: string) =>
        selectMyReservationDetail(tx, me.customerId, reservationId);
      expect((await detailOf(named.reservation.id))?.designerName).toBe('지수');
      expect((await detailOf(unnamed.reservation.id))?.designerName).toBeNull();
    });
  });

  it('취소 진행 중(requested)인 기록은 환불 내역으로 보이지 않는다', async () => {
    await withRollback(async (tx) => {
      const shop = await createTestShop(tx, { status: 'approved' });
      const me = await createTestCustomer(tx);
      const { reservation, order } = await createTestReservation(
        tx,
        shop,
        me.customerId,
        '17:00',
        '18:00',
        'confirmed',
      );
      await tx.insert(refunds).values({
        orderId: order.id,
        reservationId: reservation.id,
        reason: 'customer_cancel',
        status: 'requested',
        band: 'over_24h',
        penaltyRate: 30,
        refundAmount: 9800,
        penaltyAmount: 4200,
      });

      const mine = await selectMyReservationDetail(tx, me.customerId, reservation.id);
      expect(mine?.status).toBe('confirmed');
      expect(mine?.refunds).toEqual([]);
    });
  });

  it('상세는 본인 예약만 열리고, 취소면 환불 내역이 함께 온다', async () => {
    await withRollback(async (tx) => {
      const shop = await createTestShop(tx, { status: 'approved' });
      const me = await createTestCustomer(tx);
      const other = await createTestCustomer(tx);

      const { reservation, order } = await createTestReservation(
        tx,
        shop,
        me.customerId,
        '15:00',
        '16:00',
        'cancelled',
        { cancelledAt: new Date('2026-10-31T10:00:00+09:00'), cancelActor: 'customer' },
      );
      await tx.insert(refunds).values({
        orderId: order.id,
        reservationId: reservation.id,
        reason: 'customer_cancel',
        band: 'over_24h',
        penaltyRate: 30,
        refundAmount: 9800,
        penaltyAmount: 4200,
        processedAt: new Date('2026-10-31T10:01:00+09:00'),
      });

      const mine = await selectMyReservationDetail(tx, me.customerId, reservation.id);
      expect(mine?.status).toBe('cancelled');
      expect(mine?.refunds).toEqual([
        {
          reason: 'customer_cancel',
          refundAmount: 9800,
          penaltyAmount: 4200,
          penaltyRate: 30,
          processedAt: new Date('2026-10-31T10:01:00+09:00').toISOString(),
        },
      ]);
      expect(mine?.voided).toBe(false);
      expect(mine?.payment.amount).toBe(14000);
      // 예약 완료 화면(C-405)의 작은 지도에 쓰는 샵 위치
      expect(mine?.shop.shopId).toBe(shop.shopId);
      expect(mine?.shop.lat).toBeCloseTo(TEST_LOCATION.lat, 6);
      expect(mine?.shop.lng).toBeCloseTo(TEST_LOCATION.lng, 6);
      // 예약한 샵에 주는 예약자 정보(이름·휴대폰 번호, #375). 닉네임은 주지 않는다
      await tx
        .update(customers)
        .set({ name: '김예약', nickname: '닉네임', phone: '010-0000-0000' })
        .where(eq(customers.id, me.customerId));
      const withBooker = await selectMyReservationDetail(tx, me.customerId, reservation.id);
      expect(withBooker?.booker).toEqual({ name: '김예약', phone: '010-0000-0000' });

      expect(await selectMyReservationDetail(tx, other.customerId, reservation.id)).toBeNull();
    });
  });

  it('무효 예약(A-108): 목록·상세에 무효 표시, 고객 취소 뒤 무효면 환불 두 건을 처리 순으로', async () => {
    await withRollback(async (tx) => {
      const shop = await createTestShop(tx, { status: 'approved' });
      const me = await createTestCustomer(tx);
      const VOIDED_AT = new Date('2026-10-31T12:00:00+09:00');

      // 고객이 취소해 70%를 돌려받은 뒤, 원장님 요청으로 운영자가 무효 → 나머지 30%
      const cancelledThenVoided = await createTestReservation(
        tx,
        shop,
        me.customerId,
        '15:00',
        '16:00',
        'cancelled',
        {
          cancelledAt: new Date('2026-10-31T10:00:00+09:00'),
          cancelActor: 'customer',
          voidedAt: VOIDED_AT,
        },
      );
      const base = {
        orderId: cancelledThenVoided.order.id,
        reservationId: cancelledThenVoided.reservation.id,
      };
      // 일부러 무효 환불을 먼저 넣는다(조회가 처리 시각 순으로 정렬하는지)
      await tx.insert(refunds).values({
        ...base,
        reason: 'void',
        penaltyRate: 0,
        refundAmount: 4200,
        penaltyAmount: 0,
        processedAt: new Date('2026-10-31T12:01:00+09:00'),
      });
      await tx.insert(refunds).values({
        ...base,
        reason: 'customer_cancel',
        band: 'over_24h',
        penaltyRate: 30,
        refundAmount: 9800,
        penaltyAmount: 4200,
        processedAt: new Date('2026-10-31T10:01:00+09:00'),
      });
      // 노쇼였던 이용 완료 예약을 무효로: 상태와 노쇼 기록은 그대로, 무효 시각만
      const noShowVoided = await createTestReservation(
        tx,
        shop,
        me.customerId,
        '09:00',
        '10:00',
        'completed',
        { visitResult: 'no_show', voidedAt: VOIDED_AT },
      );
      await createTestReservation(tx, shop, me.customerId, '11:00', '12:00', 'completed');

      const detail = await selectMyReservationDetail(
        tx,
        me.customerId,
        cancelledThenVoided.reservation.id,
      );
      expect(detail?.voided).toBe(true);
      expect(detail?.refunds.map((refund) => [refund.reason, refund.refundAmount])).toEqual([
        ['customer_cancel', 9800],
        ['void', 4200],
      ]);

      const cancelled = await selectMyReservations(tx, me.customerId, 'cancelled', NOW);
      expect(cancelled.map((item) => item.voided)).toEqual([true]);
      const completed = await selectMyReservations(tx, me.customerId, 'completed', NOW);
      expect(
        completed.map((item) => [item.reservationId === noShowVoided.reservation.id, item.voided]),
      ).toEqual([
        [false, false],
        [true, true],
      ]);
      const noShowDetail = await selectMyReservationDetail(
        tx,
        me.customerId,
        noShowVoided.reservation.id,
      );
      expect(noShowDetail).toMatchObject({ status: 'completed', noShow: true, voided: true });
    });
  });

  it('노쇼로 처리한 뒤 원장님 사정 취소로 바뀐 예약(A-104, #1244)은 목록·상세에서 노쇼가 아니고, 노쇼로 끝난 예약은 노쇼다', async () => {
    await withRollback(async (tx) => {
      const shop = await createTestShop(tx, { status: 'approved' });
      const me = await createTestCustomer(tx);
      const { reservation: changed } = await createTestReservation(
        tx,
        shop,
        me.customerId,
        '09:00',
        '10:00',
        'cancelled',
        {
          visitResult: 'no_show',
          cancelledAt: new Date('2026-11-02T10:00:00+09:00'),
          cancelActor: 'owner_fault',
        },
      );
      const { reservation: noShow } = await createTestReservation(
        tx,
        shop,
        me.customerId,
        '11:00',
        '12:00',
        'completed',
        { visitResult: 'no_show' },
      );

      const inList = async (tab: 'cancelled' | 'completed') =>
        (await selectMyReservations(tx, me.customerId, tab, NOW)).map((item) => [
          item.reservationId,
          item.noShow,
        ]);
      expect(await inList('cancelled')).toEqual([[changed.id, false]]);
      expect(await inList('completed')).toEqual([[noShow.id, true]]);

      const detail = (id: string) => selectMyReservationDetail(tx, me.customerId, id);
      expect(await detail(changed.id)).toMatchObject({ status: 'cancelled', noShow: false });
      expect(await detail(noShow.id)).toMatchObject({ status: 'completed', noShow: true });
    });
  });

  it('고른 옵션(S-111 ②): 목록·상세에 주문에 복사한 옵션, 상세에 방문 때 뺀 옵션과 하지 않은 옵션 환불', async () => {
    await withRollback(async (tx) => {
      const shop = await createTestShop(tx, { status: 'approved' });
      const me = await createTestCustomer(tx);
      const OPTIONS = [
        { id: 'shoulder', name: '어깨 아래 기장', amount: 5000, group: '기장' },
        { id: 'clinic', name: '클리닉 트리트먼트', amount: 10000 },
      ];

      // 옵션 둘을 고른 예약을 방문 처리하면서 원장님이 클리닉은 하지 않았다고 뺐다 → 클리닉 금액을 돌려줬다
      const picked = await createTestReservation(
        tx,
        shop,
        me.customerId,
        '09:00',
        '10:00',
        'completed',
        { visitResult: 'visited', skippedOptionIds: ['clinic'], skippedOptionsAmount: 10000 },
      );
      await tx
        .update(orders)
        .set({
          extraOptions: OPTIONS,
          optionsAmount: 15000,
          amount: picked.order.salePrice + 15000,
        })
        .where(eq(orders.id, picked.order.id));
      await tx.insert(refunds).values({
        orderId: picked.order.id,
        reservationId: picked.reservation.id,
        reason: 'option_skipped',
        penaltyRate: 0,
        refundAmount: 10000,
        penaltyAmount: 0,
        processedAt: new Date('2026-11-01T10:10:00+09:00'),
      });
      // 옵션을 고르지 않은 예약은 빈 목록
      await createTestReservation(tx, shop, me.customerId, '11:00', '12:00', 'completed', {
        visitResult: 'visited',
      });

      // 이용 완료 탭은 최근 이용 순(11시 → 9시)
      const completed = await selectMyReservations(tx, me.customerId, 'completed', NOW);
      expect(completed.map((item) => item.extraOptions)).toEqual([[], OPTIONS]);

      const detail = await selectMyReservationDetail(tx, me.customerId, picked.reservation.id);
      expect(detail?.payment).toMatchObject({
        salePrice: picked.order.salePrice,
        extraOptions: OPTIONS,
        skippedOptionIds: ['clinic'],
        amount: picked.order.salePrice + 15000,
      });
      expect(
        detail?.refunds.map((refund) => [refund.reason, refund.refundAmount, refund.penaltyRate]),
      ).toEqual([['option_skipped', 10000, 0]]);
    });
  });
});
