// 샵 정보 저장(saveShopProfile)이 업종을 바꿀 때만 샵을 승인 대기로 돌리고 입점 심사를 예약하는지(AIREVIEW-13, A-115).
// 화면이 부르는 실제 서버 함수를 테스트 DB에서 부르고, 로그인·시각·after·refresh만 가짜로 바꾼다(tests/flows/fakes.ts).
// 심사 자체(AI·국세청·저장)는 src/server/shops/ai-review.test.ts가 보고, 여기서는 예약했는지만 본다.

import { eq } from 'drizzle-orm';
import { afterAll, beforeEach, expect, it, vi } from 'vitest';

import { shopActions, shops, slots } from '@/db/schema';

import { createTestShop, testSlot, type TestShop } from '../../../../../../tests/db/fixtures';
import {
  closeTestDb,
  describeDb,
  type TestTx,
  withRollback,
} from '../../../../../../tests/db/test-db';
import { flow, resetFlow, signIn } from '../../../../../../tests/flows/fakes';
import { saveShopProfile } from './actions';
import { toShopProfileInput } from './shop-info-changes';
import { selectShopProfile } from './shop-profile-store';

const state = vi.hoisted(() => ({ scheduleShopReview: vi.fn() }));

vi.mock('@/db', async () => (await import('../../../../../../tests/flows/fakes')).fakeDb);
vi.mock(
  '@/lib/request-time',
  async () => (await import('../../../../../../tests/flows/fakes')).fakeRequestTime,
);
vi.mock(
  '@/server/supabase/server',
  async () => (await import('../../../../../../tests/flows/fakes')).fakeSupabase,
);
vi.mock(
  'next/headers',
  async () => (await import('../../../../../../tests/flows/fakes')).fakeNextHeaders,
);
vi.mock('next/server', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/server')>()),
  ...(await import('../../../../../../tests/flows/fakes')).fakeNextServer,
}));
vi.mock('next/cache', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/cache')>()),
  refresh: () => {},
}));
vi.mock('@/server/shops/ai-review', () => ({ scheduleShopReview: state.scheduleShopReview }));

/** testSlot의 매물이 2026-11-01이라 그날 아침으로 둔다 */
const NOW = new Date('2026-11-01T09:00:00+09:00');
const APPLIED = new Date('2026-10-01T10:00:00+09:00');

/** 샵을 만들고 그 원장님으로 로그인한다. 전화번호는 저장할 수 있는 번호로 둔다 */
async function openShop(tx: TestTx, status: 'approved' | 'pending' | 'rejected') {
  flow.db = tx;
  flow.now = NOW;
  const shop = await createTestShop(tx, { status, phone: '031-555-1234', appliedAt: APPLIED });
  signIn(shop.createdBy, 'owner');
  return shop;
}

/** 원장님이 업종을 네일·속눈썹으로 바꿔 확인 창까지 거쳐 저장한다 */
async function changeCategory(tx: TestTx, { shopId }: TestShop) {
  const opened = toShopProfileInput((await selectShopProfile(tx, shopId))!);
  return saveShopProfile(
    shopId,
    { ...opened, category: 'nail_lash' },
    { opened, confirmCategoryChange: true },
  );
}

async function shopOf(tx: TestTx, shopId: string) {
  const [row] = await tx
    .select({ status: shops.status, category: shops.category, appliedAt: shops.appliedAt })
    .from(shops)
    .where(eq(shops.id, shopId));
  return row;
}

const actionsOf = (tx: TestTx, shopId: string) =>
  tx
    .select({ action: shopActions.action, detail: shopActions.detail })
    .from(shopActions)
    .where(eq(shopActions.shopId, shopId));

describeDb('업종을 바꾼 저장과 다시 심사 (AIREVIEW-13, 실제 DB)', () => {
  beforeEach(() => {
    resetFlow();
    state.scheduleShopReview.mockReset();
  });
  afterAll(closeTestDb);

  it('승인된 샵과 승인을 기다리는 샵이 업종을 바꾸면 승인 대기로 두고 심사를 한 번 예약한다', async () => {
    for (const status of ['approved', 'pending'] as const) {
      await withRollback(async (tx) => {
        state.scheduleShopReview.mockReset();
        const shop = await openShop(tx, status);
        expect(await changeCategory(tx, shop), status).toMatchObject({
          ok: true,
          data: { resetMenus: 1, reviewAgain: true, saved: { category: 'nail_lash' } },
        });
        const saved = await shopOf(tx, shop.shopId);
        expect(saved, status).toMatchObject({ status: 'pending', category: 'nail_lash' });
        expect(saved.appliedAt.getTime(), status).toBeGreaterThan(APPLIED.getTime());
        expect(state.scheduleShopReview.mock.calls, status).toEqual([[shop.shopId]]);
        expect(await actionsOf(tx, shop.shopId), status).toEqual([
          {
            action: 'shop.category_change',
            detail: { from: 'hair', to: 'nail_lash', wasApproved: status === 'approved' },
          },
        ]);
      });
    }
  });

  it('반려된 샵은 업종만 바꾸고 심사하지 않는다. 다시 신청할 때 심사한다', async () => {
    await withRollback(async (tx) => {
      const shop = await openShop(tx, 'rejected');
      expect(await changeCategory(tx, shop)).toMatchObject({
        ok: true,
        data: { reviewAgain: false },
      });
      expect(await shopOf(tx, shop.shopId)).toMatchObject({
        status: 'rejected',
        category: 'nail_lash',
      });
      expect(state.scheduleShopReview).not.toHaveBeenCalled();
    });
  });

  it('업종을 그대로 두고 저장하면 승인된 그대로고 심사하지 않는다', async () => {
    await withRollback(async (tx) => {
      const { shopId } = await openShop(tx, 'approved');
      const opened = toShopProfileInput((await selectShopProfile(tx, shopId))!);
      expect(
        await saveShopProfile(shopId, { ...opened, description: '고친 소개' }, { opened }),
      ).toMatchObject({ ok: true, data: { reviewAgain: false } });
      expect(await shopOf(tx, shopId)).toEqual({
        status: 'approved',
        category: 'hair',
        appliedAt: APPLIED,
      });
      expect(state.scheduleShopReview).not.toHaveBeenCalled();
    });
  });

  it('올린 매물이 있어 업종을 바꾸지 못하면 승인된 그대로고 심사하지 않는다', async () => {
    await withRollback(async (tx) => {
      const shop = await openShop(tx, 'approved');
      await tx.insert(slots).values(testSlot(shop, '15:00', '16:00'));
      expect(await changeCategory(tx, shop)).toMatchObject({ error: { code: 'ACTIVE_SLOTS' } });
      expect(await shopOf(tx, shop.shopId)).toMatchObject({ status: 'approved', category: 'hair' });
      expect(await actionsOf(tx, shop.shopId)).toEqual([]);
      expect(state.scheduleShopReview).not.toHaveBeenCalled();
    });
  });
});
