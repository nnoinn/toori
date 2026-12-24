// 운영자 정산 보류 화면 읽기(#373 ②)를 실제 DB(TEST_DATABASE_URL이 있을 때만)로 확인한다.
// 거래 보류는 그 예약의 샵, 샵 보류는 그 샵으로 읽고, 건·푼 운영자 이름과 순서(풀리지 않은 것 먼저)를 본다.

import { afterAll, expect, it } from 'vitest';

import { adminProfiles, settlementHolds } from '@/db/schema';

import {
  createManyTestReservations,
  createTestCustomer,
  createTestReservation,
  createTestShop,
  createTestUser,
} from '../../../../tests/db/fixtures';
import { closeTestDb, describeDb, withRollback } from '../../../../tests/db/test-db';
import { ADMIN_PAGE_SIZE } from '../lookup';
import {
  countActiveHolds,
  isShopHeld,
  selectActiveHolds,
  selectReservationHolds,
  selectShopHolds,
  selectShopReservationHolds,
} from './hold-queries';

const at = (hm: string) => new Date(`2026-11-16T${hm}:00+09:00`);

describeDb('운영자 정산 보류 화면 읽기 (실제 DB)', () => {
  afterAll(closeTestDb);

  it('거래·샵 보류를 샵 이름·예약번호·운영자 이름과 같이 읽고, 풀리지 않은 것 먼저·늦게 건 것부터 준다', async () => {
    await withRollback(async (tx) => {
      const adminA = await createTestUser(tx);
      const adminB = await createTestUser(tx);
      await tx.insert(adminProfiles).values([
        { userId: adminA, name: '가 운영자' },
        { userId: adminB, name: '나 운영자' },
      ]);
      const shop = await createTestShop(tx, { status: 'approved', name: '보류 샵' });
      const quiet = await createTestShop(tx, { status: 'approved', name: '조용한 샵' });
      const { customerId } = await createTestCustomer(tx);
      const made = await createTestReservation(tx, shop, customerId, '09:00', '10:00', 'confirmed');

      const [old, current, shopHold] = await tx
        .insert(settlementHolds)
        .values([
          {
            reservationId: made.reservation.id,
            reason: '지난 확인',
            reasonCode: 'other',
            heldBy: adminA,
            heldAt: at('09:00'),
            releasedBy: adminB,
            releasedAt: at('09:30'),
            releaseMemo: '확인함',
          },
          {
            reservationId: made.reservation.id,
            reason: '계좌 확인 필요',
            reasonCode: 'payout_info_check',
            heldBy: adminB,
            heldAt: at('10:00'),
          },
          {
            shopId: shop.shopId,
            reason: '사업자 정보 확인',
            reasonCode: 'user_inquiry',
            heldBy: adminA,
            heldAt: at('11:00'),
          },
        ])
        .returning({ id: settlementHolds.id });

      expect(await selectReservationHolds(tx, made.reservation.id)).toEqual([
        {
          holdId: current.id,
          reservationId: made.reservation.id,
          reservationCode: made.reservation.code,
          shopId: shop.shopId,
          shopName: '보류 샵',
          reason: '계좌 확인 필요',
          reasonCode: 'payout_info_check',
          heldAt: at('10:00'),
          heldByName: '나 운영자',
          releasedAt: null,
          releasedByName: null,
          releaseMemo: null,
        },
        expect.objectContaining({
          holdId: old.id,
          releasedAt: at('09:30'),
          releasedByName: '나 운영자',
          releaseMemo: '확인함',
        }),
      ]);
      expect(await selectShopHolds(tx, shop.shopId)).toMatchObject([
        {
          holdId: shopHold.id,
          reservationId: null,
          reservationCode: null,
          shopName: '보류 샵',
          reasonCode: 'user_inquiry',
        },
      ]);
      expect((await selectShopReservationHolds(tx, shop.shopId)).map((row) => row.holdId)).toEqual([
        current.id,
      ]);
      const active = (await selectActiveHolds(tx)).rows.filter((row) => row.shopId === shop.shopId);
      expect(active.map((row) => row.holdId)).toEqual([shopHold.id, current.id]);
      expect(await isShopHeld(tx, shop.shopId)).toBe(true);
      expect(await isShopHeld(tx, quiet.shopId)).toBe(false);
      expect(await selectShopReservationHolds(tx, quiet.shopId)).toEqual([]);
    });
  });

  it('보류 중인 것을 20건씩 쪽으로 나눠 끝까지 준다. 건 시각이 모두 같아도 겹치거나 빠지지 않는다(#1010)', async () => {
    await withRollback(async (tx) => {
      const before = await selectActiveHolds(tx);
      const heldBy = await createTestUser(tx);
      const shop = await createTestShop(tx, { status: 'approved' });
      const { customerId } = await createTestCustomer(tx);
      const count = 2 * ADMIN_PAGE_SIZE + 1;
      const reserved = await createManyTestReservations(tx, shop, customerId, count);
      // 늦게 건 것부터라, 다른 테스트의 보류보다 훨씬 늦은 시각이면 내 보류가 맨 앞에 온다
      const heldAt = new Date('2099-01-01T09:00:00+09:00');
      const common = { reason: '쪽 확인', reasonCode: 'other', heldBy, heldAt };
      const rows = await tx
        .insert(settlementHolds)
        .values([
          ...reserved.slice(1).map((row) => ({ ...common, reservationId: row.id })),
          { ...common, shopId: shop.shopId },
        ])
        .returning({ id: settlementHolds.id });
      // 이미 푼 보류는 세지도 보이지도 않는다
      await tx.insert(settlementHolds).values({
        ...common,
        reservationId: reserved[0].id,
        releasedBy: heldBy,
        releasedAt: heldAt,
        releaseMemo: '확인함',
      });

      const pages = [];
      for (const page of [1, 2, 3]) pages.push(await selectActiveHolds(tx, page));
      expect(pages.map((page) => page.page)).toEqual([1, 2, 3]);
      expect(pages[0].rows).toHaveLength(ADMIN_PAGE_SIZE);
      expect(pages[1].rows).toHaveLength(ADMIN_PAGE_SIZE);
      expect(pages[0].total).toBe(before.total + count);
      expect(pages.flatMap((page) => page.rows.map((row) => row.holdId)).slice(0, count)).toEqual(
        rows
          .map((row) => row.id)
          .toSorted()
          .toReversed(),
      );
      const last = await selectActiveHolds(tx, 9999);
      expect(last.page).toBe(last.pageCount);
      expect(last.rows.length).toBeGreaterThan(0);
    });
  });

  it('운영자 첫 화면: 풀리지 않은 보류만 세고, 거래 보류 건수와 샵 전체 보류 곳 수를 따로 센다', async () => {
    await withRollback(async (tx) => {
      // 다른 테스트의 보류가 같은 DB에 있을 수 있어서 넣기 전과의 차이로 본다
      const before = await countActiveHolds(tx);
      const adminId = await createTestUser(tx);
      const shopA = await createTestShop(tx, { status: 'approved' });
      const shopB = await createTestShop(tx, { status: 'approved' });
      const { customerId } = await createTestCustomer(tx);
      const first = await createTestReservation(
        tx,
        shopA,
        customerId,
        '09:00',
        '10:00',
        'confirmed',
      );
      const second = await createTestReservation(
        tx,
        shopA,
        customerId,
        '10:00',
        '11:00',
        'confirmed',
      );
      const released = await createTestReservation(
        tx,
        shopB,
        customerId,
        '11:00',
        '12:00',
        'confirmed',
      );
      await tx.insert(settlementHolds).values([
        {
          reservationId: first.reservation.id,
          reason: '확인',
          reasonCode: 'user_inquiry',
          heldBy: adminId,
          heldAt: at('09:00'),
        },
        {
          reservationId: second.reservation.id,
          reason: '확인',
          reasonCode: 'user_inquiry',
          heldBy: adminId,
          heldAt: at('09:10'),
        },
        // 풀린 거래 보류와 풀린 샵 보류는 세지 않는다
        {
          reservationId: released.reservation.id,
          reason: '확인',
          reasonCode: 'user_inquiry',
          heldBy: adminId,
          heldAt: at('09:20'),
          releasedBy: adminId,
          releasedAt: at('09:30'),
          releaseMemo: '확인함',
        },
        {
          shopId: shopB.shopId,
          reason: '지난 확인',
          reasonCode: 'user_inquiry',
          heldBy: adminId,
          heldAt: at('08:00'),
          releasedBy: adminId,
          releasedAt: at('08:30'),
          releaseMemo: '확인함',
        },
        {
          shopId: shopA.shopId,
          reason: '사업자 정보 확인',
          reasonCode: 'payout_info_check',
          heldBy: adminId,
          heldAt: at('11:00'),
        },
      ]);

      expect(await countActiveHolds(tx)).toEqual({
        reservations: before.reservations + 2,
        shops: before.shops + 1,
      });
    });
  });
});
