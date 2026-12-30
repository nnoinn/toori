// 두 운영자가 같은 샵의 [사업자 정보 수정] 창을 열어 두고 저장할 때를 실제 DB(TEST_DATABASE_URL이 있을 때만)로 확인한다 (OPS-59).
// 화면이 부르는 서버 함수를 그대로 부르고 운영자 로그인·시각·DB 연결만 바꾼다. 국세청과 AI는 키를 비워 부르지 않는다.

import { eq } from 'drizzle-orm';
import { afterAll, afterEach, beforeEach, expect, it, vi } from 'vitest';

import { adminActions, shops } from '@/db/schema';
import { businessNumberCheckDigit } from '@/lib/business-number';
import { ok } from '@/lib/result';

import { createTestShop, createTestUser } from '../../../tests/db/fixtures';
import { closeTestDb, describeDb, type TestTx, withRollback } from '../../../tests/db/test-db';
import { updateShopBusinessInfo } from './business-info';

const state = vi.hoisted(() => ({ db: null as unknown, adminId: '' }));

vi.mock('@/db', () => ({ getDb: () => state.db }));
vi.mock('@/server/auth', () => ({ requireAdmin: async () => ok({ userId: state.adminId }) }));
vi.mock('@/lib/request-time', () => ({
  getRequestNow: async () => new Date('2026-12-30T03:00:00Z'),
}));

const NUMBER = `123456789${businessNumberCheckDigit('123456789')}`;

/** 창을 연다: 지금 값을 읽어 칸에 채운다 */
async function openDialog(tx: TestTx, shopId: string) {
  const [row] = await tx
    .select({
      businessName: shops.businessName,
      representativeName: shops.representativeName,
      businessRegistrationNumber: shops.businessRegistrationNumber,
      openedOn: shops.openedOn,
      businessDocPath: shops.businessDocPath,
    })
    .from(shops)
    .where(eq(shops.id, shopId));
  return { ...row, businessDocPath: row.businessDocPath ?? '' };
}

const memos = (tx: TestTx, shopId: string) =>
  tx
    .select({ memo: adminActions.memo })
    .from(adminActions)
    .where(eq(adminActions.targetId, shopId))
    .then((rows) => rows.map((row) => row.memo));

describeDb('사업자 정보 수정 창을 연 사이 값이 바뀔 때 (실제 DB)', () => {
  beforeEach(() => {
    vi.stubEnv('NTS_SERVICE_KEY', '');
    vi.stubEnv('ANTHROPIC_API_KEY', '');
  });
  afterEach(() => vi.unstubAllEnvs());
  afterAll(closeTestDb);

  async function approvedShop(tx: TestTx) {
    state.db = tx;
    state.adminId = await createTestUser(tx);
    const { shopId } = await createTestShop(tx, {
      status: 'approved',
      businessRegistrationNumber: NUMBER,
    });
    return shopId;
  }

  it('늦게 저장한 운영자의 예전 값이 앞사람이 고친 상호를 되돌리지 않고, 새로 보고 저장하면 둘 다 남는다', async () => {
    await withRollback(async (tx) => {
      const shopId = await approvedShop(tx);
      // 두 운영자가 같은 값을 보고 있다
      const seen = await openDialog(tx, shopId);
      const first = await updateShopBusinessInfo(
        shopId,
        { ...seen, businessName: '앞사람이 고친 상호', reason: '상호 변경' },
        seen,
      );
      expect(first.ok).toBe(true);

      const late = { ...seen, openedOn: '2025-03-01', reason: '개업일자 정정' };
      const refused = await updateShopBusinessInfo(shopId, late, seen);
      expect(refused.ok === false && refused.error).toMatchObject({
        code: 'CHANGED_MEANWHILE',
        message: '그사이 바뀐 값이 있어요: 상호. 새로 보고 다시 해 주세요',
        latest: { businessName: '앞사람이 고친 상호', openedOn: '2026-01-01' },
      });
      expect(await openDialog(tx, shopId)).toEqual({ ...seen, businessName: '앞사람이 고친 상호' });
      expect(await memos(tx, shopId)).toEqual(['상호 변경 (바꾼 항목: 상호)']);

      const again = await openDialog(tx, shopId);
      const saved = await updateShopBusinessInfo(
        shopId,
        { ...late, businessName: again.businessName },
        again,
      );
      expect(saved.ok && saved.data.changed).toEqual(['openedOn']);
      expect(await openDialog(tx, shopId)).toEqual({
        ...seen,
        businessName: '앞사람이 고친 상호',
        openedOn: '2025-03-01',
      });
    });
  });

  it('등록증이 가린 사진으로 바뀐 뒤 열려 있던 창에서 저장해도 예전 등록증으로 돌아가지 않는다', async () => {
    await withRollback(async (tx) => {
      const shopId = await approvedShop(tx);
      const seen = await openDialog(tx, shopId);
      // 기다리던 새 등록증을 정기 작업이 가려서 샵에 저장했다
      const masked = `shops/${shopId}/masked.jpg`;
      await tx.update(shops).set({ businessDocPath: masked }).where(eq(shops.id, shopId));

      const refused = await updateShopBusinessInfo(
        shopId,
        { ...seen, businessName: '새 상호', reason: '상호 변경' },
        seen,
      );
      expect(refused.ok === false && refused.error.message).toBe(
        '그사이 바뀐 값이 있어요: 사업자등록증. 새로 보고 다시 해 주세요',
      );
      expect(await openDialog(tx, shopId)).toEqual({ ...seen, businessDocPath: masked });
      expect(await memos(tx, shopId)).toEqual([]);
    });
  });
});
