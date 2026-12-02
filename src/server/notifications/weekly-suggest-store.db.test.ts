// 주간 매물 등록 권유 알림(S-411, #626)의 샵 고르기와 지난주 판매를 실제 DB(TEST_DATABASE_URL이 있을 때만)로 확인한다.
// 기댓값의 근거: #626 2장(받는 샵: 승인·탈퇴 아님·게시 멈춤 아님), 4장(판매: 취소·무효가 아닌 예약, 노쇼 포함)

import { eq, inArray } from 'drizzle-orm';
import { afterAll, expect, it } from 'vitest';

import { owners, shops, slots } from '@/db/schema';

import {
  createTestCustomer,
  createTestReservation,
  createTestShop,
  testSlot,
} from '../../../tests/db/fixtures';
import { closeTestDb, describeDb, withRollback } from '../../../tests/db/test-db';
import { readWeeklySales, readWeeklySuggestShops } from './weekly-suggest-store';

const at = (hm: string) => new Date(`2026-11-01T${hm}:00+09:00`);

describeDb('주간 매물 권유 알림 읽기 (실제 DB)', () => {
  afterAll(closeTestDb);

  it('승인됐고 게시 멈춤이 아니고 원장님이 탈퇴하지 않은 샵만, 그 원장님 로그인과 함께 고른다', async () => {
    await withRollback(async (tx) => {
      const approved = await createTestShop(tx, { status: 'approved' });
      const pending = await createTestShop(tx, { status: 'pending' });
      const rejected = await createTestShop(tx, { status: 'rejected' });
      const paused = await createTestShop(tx, {
        status: 'approved',
        publishPausedAt: at('09:00'),
        publishPausedReason: '시험',
        publishPausedCode: 'owner_request',
      });
      const ownerGone = await createTestShop(tx, { status: 'approved' });
      const [gone] = await tx
        .select({ ownerId: shops.ownerId })
        .from(shops)
        .where(eq(shops.id, ownerGone.shopId));
      await tx
        .update(owners)
        .set({ withdrawnAt: at('09:00') })
        .where(eq(owners.id, gone.ownerId));

      const mine = [approved, pending, rejected, paused, ownerGone].map((shop) => shop.shopId);
      const picked = (await readWeeklySuggestShops(tx)).filter((row) => mine.includes(row.shopId));
      expect(picked).toEqual([{ shopId: approved.shopId, ownerUserId: approved.createdBy }]);
    });
  });

  it('지난주 판매는 그 샵에서 기간 안에 시작한 매물의 예약 중 취소·무효가 아닌 것의 수와 판매가 합이다(노쇼 포함)', async () => {
    await withRollback(async (tx) => {
      const shop = await createTestShop(tx, { status: 'approved' });
      const other = await createTestShop(tx, { status: 'approved' });
      const { customerId } = await createTestCustomer(tx);
      const book = (
        target: typeof shop,
        start: string,
        end: string,
        status: 'confirmed' | 'completed' | 'cancelled',
        extra = {},
      ) => createTestReservation(tx, target, customerId, start, end, status, extra);

      await book(shop, '09:00', '10:00', 'confirmed'); // 판매 14,000
      await book(shop, '10:00', '11:00', 'completed', { visitResult: 'visited' }); // 판매 14,000
      await book(shop, '11:00', '12:00', 'completed', { visitResult: 'no_show' }); // 노쇼도 판매 14,000
      await book(shop, '12:00', '13:00', 'cancelled'); // 취소는 빼요
      await book(shop, '13:00', '14:00', 'completed', { voidedAt: at('15:00') }); // 무효는 빼요
      await book(shop, '14:00', '15:00', 'confirmed'); // 기간 끝 시각에 시작해서 빼요
      await book(shop, '08:00', '09:00', 'confirmed'); // 기간 시작 전이라 빼요
      await book(other, '09:00', '10:00', 'confirmed'); // 다른 샵은 빼요
      // 예약이 없는 매물은 판매가 아니다
      await tx.insert(slots).values(testSlot(shop, '15:00', '16:00'));
      const [priced] = await tx
        .select({ salePrice: slots.salePrice })
        .from(slots)
        .where(inArray(slots.shopId, [shop.shopId]))
        .limit(1);
      expect(priced.salePrice).toBe(14_000);

      expect(
        await readWeeklySales(tx, { shopId: shop.shopId, from: at('09:00'), to: at('14:00') }),
      ).toEqual({ count: 3, amount: 42_000 });
      // 판매가 없으면 0
      expect(
        await readWeeklySales(tx, { shopId: shop.shopId, from: at('16:00'), to: at('18:00') }),
      ).toEqual({ count: 0, amount: 0 });
    });
  });
});
