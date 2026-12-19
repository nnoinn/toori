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

const state = vi.hoisted(() => ({
  scheduleShopReview: vi.fn(),
  assertBusinessDocPath: vi.fn(),
  maskNewBusinessDoc: vi.fn(),
  checkBusinessWithNts: vi.fn(),
}));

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
// 새 등록증 경로 확인(저장소)과 뒷자리 가리기(AI)는 가짜로 둔다(#897)
vi.mock('@/server/storage', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/server/storage')>()),
  assertBusinessDocPath: state.assertBusinessDocPath,
}));
vi.mock('@/server/shops/business-doc-intake', () => ({
  maskNewBusinessDoc: state.maskNewBusinessDoc,
}));
vi.mock('@/server/shops/nts', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/server/shops/nts')>()),
  checkBusinessWithNts: state.checkBusinessWithNts,
}));

const NOW = new Date('2026-12-14T10:00:00+09:00');

/** createTestShop의 사업자 정보에서 상호만 바꾼 값(국세청 확인·등록증 경로 확인을 거치지 않는다) */
const INPUT = {
  businessName: '고친 상호',
  representativeName: '테스트 원장',
  businessRegistrationNumber: '000-00-00000',
  openedOn: '2026-01-01',
  businessDocPath: 'test/business-doc.pdf',
};

/** 새로 올린 등록증(경로가 바뀐 값) */
const NEW_DOC = { ...INPUT, businessDocPath: 'shop/new-business-doc.pdf' };
const NOT_MASKED = '[홈택스]에서 [사업자등록증명]을 다시 발급해서 올려 주세요.';

async function docPathOf(tx: TestTx, shopId: string) {
  const [row] = await tx
    .select({ businessDocPath: shops.businessDocPath })
    .from(shops)
    .where(eq(shops.id, shopId));
  return row?.businessDocPath;
}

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
    state.assertBusinessDocPath.mockReset().mockResolvedValue({ ok: true, data: null });
    state.maskNewBusinessDoc.mockReset();
    state.checkBusinessWithNts.mockReset();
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
      // 등록증이 그대로면 가리기를 부르지 않는다
      expect(state.maskNewBusinessDoc).not.toHaveBeenCalled();
    });
  });

  describe('새 등록증 뒷자리 가리기 (A-115, #897)', () => {
    it('새 등록증으로 저장하면 그 원장님 몫으로 가리기를 한 번 부르고, 돌려받은 가린 파일 경로를 저장한다', async () => {
      await withRollback(async (tx) => {
        flow.db = tx;
        flow.now = NOW;
        const shop = await createTestShop(tx, { status: 'pending' });
        signIn(shop.createdBy, 'owner');
        state.maskNewBusinessDoc.mockResolvedValue({
          ok: true,
          data: { path: 'shop/masked-business-doc.png' },
        });

        expect(await saveBusinessInfo(shop.shopId, NEW_DOC)).toEqual({ ok: true });
        expect(state.maskNewBusinessDoc).toHaveBeenCalledTimes(1);
        expect(state.maskNewBusinessDoc).toHaveBeenCalledWith({
          ownerId: expect.any(String),
          path: 'shop/new-business-doc.pdf',
        });
        expect(await docPathOf(tx, shop.shopId)).toBe('shop/masked-business-doc.png');
        expect((await shopOf(tx, shop.shopId))?.businessName).toBe('고친 상호');
      });
    });

    it('뒷자리를 가리지 못하면(DOC_NOT_MASKED) 아무것도 저장하지 않고, 등록증 칸에 서버 문구를 돌려준다', async () => {
      await withRollback(async (tx) => {
        flow.db = tx;
        flow.now = NOW;
        const shop = await createTestShop(tx, { status: 'pending' });
        signIn(shop.createdBy, 'owner');
        const before = await docPathOf(tx, shop.shopId);
        state.maskNewBusinessDoc.mockResolvedValue({
          ok: false,
          error: { code: 'DOC_NOT_MASKED', message: NOT_MASKED },
        });

        expect(await saveBusinessInfo(shop.shopId, NEW_DOC)).toEqual({
          ok: false,
          error: {
            code: 'DOC_NOT_MASKED',
            message: NOT_MASKED,
            fieldErrors: { businessDocPath: NOT_MASKED },
          },
        });
        expect(await docPathOf(tx, shop.shopId)).toBe(before);
        expect((await shopOf(tx, shop.shopId))?.businessName).toBe('테스트 미용실');
      });
    });

    it('국세청 확인에서 막히면 가리기를 부르지 않는다(가리면 올린 원본이 지워져서, 막는 확인을 먼저 한다)', async () => {
      await withRollback(async (tx) => {
        flow.db = tx;
        flow.now = NOW;
        const shop = await createTestShop(tx, { status: 'pending' });
        signIn(shop.createdBy, 'owner');
        state.checkBusinessWithNts.mockResolvedValue({ result: 'mismatch' });

        expect(
          await saveBusinessInfo(shop.shopId, { ...NEW_DOC, representativeName: '다른 원장' }),
        ).toMatchObject({ ok: false, error: { code: 'NTS_MISMATCH' } });
        expect(state.checkBusinessWithNts).toHaveBeenCalledTimes(1);
        expect(state.maskNewBusinessDoc).not.toHaveBeenCalled();
      });
    });

    it('다시 신청할 때는 여기서 가리지 않는다(AI 입점 심사가 가린다)', async () => {
      await withRollback(async (tx) => {
        flow.db = tx;
        flow.now = NOW;
        const shop = await createTestShop(tx, { status: 'rejected', rejectionReason: '흐려요' });
        signIn(shop.createdBy, 'owner');

        expect(await saveBusinessInfo(shop.shopId, NEW_DOC, { resubmit: true })).toEqual({
          ok: true,
        });
        expect(state.maskNewBusinessDoc).not.toHaveBeenCalled();
        expect(state.scheduleShopReview).toHaveBeenCalledTimes(1);
      });
    });
  });
});
