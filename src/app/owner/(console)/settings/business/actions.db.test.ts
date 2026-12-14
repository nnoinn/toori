// 매장 설정 > 사업자 정보 저장(saveBusinessInfo)이 다시 신청 때만 AI 입점 심사를 예약하는지(A-115 ②, AIREVIEW-07).
// 화면이 부르는 실제 서버 함수를 테스트 DB에서 부르고, 로그인·시각·after·refresh만 가짜로 바꾼다(tests/flows/fakes.ts).
// 심사 자체(AI·국세청·저장)는 src/server/shops/ai-review.test.ts가 보고, 여기서는 예약했는지만 본다.
// 상호만 바꿔서 국세청 확인(번호·개업일자·대표자)과 등록증 경로 확인을 거치지 않는다.

import { eq } from 'drizzle-orm';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { shops } from '@/db/schema';

import { createTestShop } from '../../../../../../tests/db/fixtures';
import {
  closeTestDb,
  describeDb,
  type TestTx,
  withRollback,
} from '../../../../../../tests/db/test-db';
import { flow, resetFlow, signIn } from '../../../../../../tests/flows/fakes';
import { saveBusinessInfo } from './actions';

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
// 서버 시각을 읽기 전에 요청을 기다리는 connection()도 요청 안에서만 돈다
vi.mock('next/server', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/server')>()),
  ...(await import('../../../../../../tests/flows/fakes')).fakeNextServer,
}));
vi.mock('next/cache', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/cache')>()),
  refresh: () => {},
  revalidatePath: () => {},
}));
vi.mock('@/server/shops/ai-review', () => ({ scheduleShopReview: state.scheduleShopReview }));

const NOW = new Date('2026-12-14T10:00:00+09:00');

/** createTestShop의 사업자 정보에서 상호만 바꾼 값(국세청 확인·등록증 경로 확인을 거치지 않는다) */
const INPUT = {
  businessName: '고친 상호',
  representativeName: '테스트 원장',
  businessRegistrationNumber: '000-00-00000',
  openedOn: '2026-01-01',
  businessDocPath: 'test/business-doc.pdf',
};

async function shopOf(tx: TestTx, shopId: string) {
  const [row] = await tx
    .select({ status: shops.status, businessName: shops.businessName })
    .from(shops)
    .where(eq(shops.id, shopId));
  return row;
}

describeDb('사업자 정보 저장과 AI 입점 심사 예약 (A-115 ②, 실제 DB)', () => {
  beforeEach(() => {
    resetFlow();
    state.scheduleShopReview.mockReset();
  });
  afterAll(closeTestDb);

  describe('다시 신청', () => {
    it('반려된 샵이 고쳐서 다시 신청하면 승인 대기로 돌아가고, 저장한 뒤 그 샵의 AI 심사를 한 번 예약한다', async () => {
      await withRollback(async (tx) => {
        flow.db = tx;
        flow.now = NOW;
        const shop = await createTestShop(tx, { status: 'rejected', rejectionReason: '흐려요' });
        signIn(shop.createdBy, 'owner');

        expect(await saveBusinessInfo(shop.shopId, INPUT, { resubmit: true })).toEqual({
          ok: true,
        });
        expect(await shopOf(tx, shop.shopId)).toEqual({
          status: 'pending',
          businessName: '고친 상호',
        });
        expect(state.scheduleShopReview).toHaveBeenCalledTimes(1);
        expect(state.scheduleShopReview).toHaveBeenCalledWith(shop.shopId);
      });
    });

    it('반려가 아닌 샵(승인 대기)에서 다시 신청하면 막히고 저장도 되돌리며, 심사를 예약하지 않는다', async () => {
      await withRollback(async (tx) => {
        flow.db = tx;
        flow.now = NOW;
        const shop = await createTestShop(tx, { status: 'pending' });
        signIn(shop.createdBy, 'owner');

        expect(await saveBusinessInfo(shop.shopId, INPUT, { resubmit: true })).toMatchObject({
          ok: false,
          error: { code: 'INVALID_STATUS' },
        });
        expect(await shopOf(tx, shop.shopId)).toEqual({
          status: 'pending',
          businessName: '테스트 미용실',
        });
        expect(state.scheduleShopReview).not.toHaveBeenCalled();
      });
    });
  });

  it('승인 대기 샵에서 [저장]만 하면(다시 신청 아님) 저장하고 심사를 예약하지 않는다', async () => {
    await withRollback(async (tx) => {
      flow.db = tx;
      flow.now = NOW;
      const shop = await createTestShop(tx, { status: 'pending' });
      signIn(shop.createdBy, 'owner');

      expect(await saveBusinessInfo(shop.shopId, INPUT)).toEqual({ ok: true });
      expect(await shopOf(tx, shop.shopId)).toEqual({
        status: 'pending',
        businessName: '고친 상호',
      });
      expect(state.scheduleShopReview).not.toHaveBeenCalled();
    });
  });
});
