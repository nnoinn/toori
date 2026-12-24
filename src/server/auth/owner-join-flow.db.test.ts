// 샵 없는 원장님 쪽 계정의 입점 신청을 실제 서버 함수로 이어서 본다(MEMBER-13, S-415·S-101, 연결 34 ④, 실제 DB).
// 나가기 → 이름·번호 미리 채우기 → 등록증 올리는 권한 → 입점 신청 → 운영자 승인 → 새 샵의 원장님.
// 권한 확인과 저장은 진짜를 쓰고, 로그인·요청 시각은 tests/flows/fakes의 가짜, 카카오 주소 변환은 이 파일의 가짜를 쓴다

import { asc, eq } from 'drizzle-orm';
import { afterAll, afterEach, beforeEach, expect, it, vi } from 'vitest';

import { selectShopCancelStats } from '@/app/admin/shops/cancel-stats-queries';
import { approveShopAction } from '@/app/admin/shops/[shopId]/actions';
import { ownerPenalties, owners, profiles, shopMembers, shops } from '@/db/schema';
import { applyOwnerWithdrawal } from '@/server/accounts/withdrawal-apply-store';
import { requireOwner, requireShopMember, requireShopOwner } from '@/server/auth';
import { isNewCustomer } from '@/server/customers/new-customer';
import { leaveShop } from '@/server/members/members';
import { readUnpaidPenalties } from '@/server/settlements/statement-store';

import {
  createTestCustomer,
  createTestDesigner,
  createTestReservation,
  createTestShop,
  createTestUser,
} from '../../../tests/db/fixtures';
import { closeTestDb, describeDb, type TestTx, withRollback } from '../../../tests/db/test-db';
import { dataOf, flow, resetFlow, signIn } from '../../../tests/flows/fakes';
import { createOwnerAccount } from './owner-account';
import { readOwnerProfile } from './owner-profile';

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
vi.mock('next/cache', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/cache')>()),
  refresh: () => {},
  revalidatePath: () => {},
}));
vi.mock('@/features/map/geocode', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/features/map/geocode')>()),
  geocodeAddress: async (roadAddress: string) => ({
    ok: true,
    data: {
      roadAddress,
      jibunAddress: null,
      lat: 37.3189,
      lng: 126.8386,
      region: { sido: '경기', sigungu: '안산시 단원구', sigunguCode: '41273' },
    },
  }),
}));

const NOW = new Date('2026-11-02T10:00:00+09:00');
const DAY_MS = 24 * 60 * 60 * 1000;

const application = (userId: string, owner = { name: '김새샵', phone: '010-0000-0009' }) => ({
  owner,
  shop: {
    businessName: '새 헤어',
    representativeName: '김새샵',
    businessRegistrationNumber: '123-45-67891',
    openedOn: '2024-03-01',
    businessDocPath: `users/${userId}/${crypto.randomUUID()}.jpg`,
    name: '새 헤어 안산점',
    category: 'hair' as const,
    phone: '010-0000-0002',
    roadAddress: '경기 안산시 단원구 중앙대로 1',
  },
  payout: { bankCode: '088', accountNumber: '110-123-456789', accountHolder: '김새샵' },
  agreements: { supplier: true, privacy: true, payoutInfo: true } as const,
});

/** 승인된 예전 샵과 그 샵의 디자이너 민지로 연결된 계정 */
async function setup(tx: TestTx) {
  flow.db = tx;
  flow.now = NOW;
  const shop = await createTestShop(tx, { status: 'approved', name: '예전 헤어' });
  const [{ ownerId: bossId }] = await tx
    .select({ ownerId: shops.ownerId })
    .from(shops)
    .where(eq(shops.id, shop.shopId));
  const userId = await createTestUser(tx);
  const [staff] = await tx
    .insert(owners)
    .values({ userId, name: '박민지', phone: '010-0000-0001' })
    .returning({ id: owners.id });
  await tx.insert(shopMembers).values({
    shopId: shop.shopId,
    ownerId: staff.id,
    role: 'staff',
    designerId: await createTestDesigner(tx, shop.shopId, '민지'),
    invitedBy: bossId,
    joinedAt: new Date('2026-10-25T03:00:00Z'),
  });
  return { shop, bossId, bossUserId: shop.createdBy, userId, ownerId: staff.id };
}

const linksOf = (tx: TestTx, ownerId: string) =>
  tx
    .select({
      shopId: shopMembers.shopId,
      role: shopMembers.role,
      endReason: shopMembers.endReason,
    })
    .from(shopMembers)
    .where(eq(shopMembers.ownerId, ownerId))
    .orderBy(asc(shopMembers.joinedAt));

const codeOf = (result: { ok: true } | { ok: false; error: { code: string } }) =>
  result.ok ? 'ok' : result.error.code;

describeDb('샵 없는 계정의 입점 신청 흐름 (S-415, 실제 DB)', () => {
  beforeEach(() => {
    resetFlow();
    // 정산 계좌번호를 암호화해서 저장한다. 테스트용 가짜 키(32바이트)
    vi.stubEnv('PAYOUT_ACCOUNT_ENCRYPTION_KEY', Buffer.alloc(32, 7).toString('base64'));
  });
  afterEach(() => {
    vi.unstubAllEnvs();
  });
  afterAll(closeTestDb);

  it('샵에서 나온 디자이너가 신청하면 같은 계정이 새 샵의 원장님이 되고, 승인되면 원장님 함수를 쓴다. 예전 샵은 여전히 막힌다', async () => {
    await withRollback(async (tx) => {
      const { shop, userId, ownerId } = await setup(tx);
      signIn(userId, 'owner');
      dataOf(await leaveShop());
      expect(codeOf(await requireOwner())).toBe('NO_SHOP');
      expect(dataOf(await readOwnerProfile())).toEqual({ name: '박민지', phone: '010-0000-0001' });

      const joined = dataOf(await createOwnerAccount(application(userId)));
      expect(joined.ownerId).toBe(ownerId);
      expect(joined.shopId).not.toBe(shop.shopId);
      // 이름·번호는 신청할 때 고친 값으로 바뀐다
      expect(dataOf(await readOwnerProfile())).toEqual({ name: '김새샵', phone: '010-0000-0009' });
      expect(await linksOf(tx, ownerId)).toEqual([
        { shopId: shop.shopId, role: 'staff', endReason: 'left' },
        { shopId: joined.shopId, role: 'owner', endReason: null },
      ]);

      // 신청한 뒤에는 승인 대기인 새 샵의 원장님이다
      expect(codeOf(await requireShopOwner(joined.shopId))).toBe('ok');
      expect(codeOf(await requireShopMember(shop.shopId))).toBe('FORBIDDEN');

      const adminId = await createTestUser(tx);
      await tx.update(profiles).set({ isAdmin: true }).where(eq(profiles.id, adminId));
      signIn(adminId, 'admin');
      expect(await approveShopAction(joined.shopId)).toEqual({ ok: true, data: null });
      const [approved] = await tx
        .select({ status: shops.status })
        .from(shops)
        .where(eq(shops.id, joined.shopId));
      expect(approved.status).toBe('approved');
      signIn(userId, 'owner');
      expect(dataOf(await requireOwner())).toMatchObject({ shopId: joined.shopId });
    });
  });

  it('예전 샵의 손님 이력·원장님 귀책 취소·패널티는 새 샵에 섞이지 않는다', async () => {
    await withRollback(async (tx) => {
      const { shop, userId } = await setup(tx);
      const { customerId } = await createTestCustomer(tx);
      await createTestReservation(
        tx,
        shop,
        customerId,
        '2026-10-30T10:00:00+09:00',
        '2026-10-30T11:00:00+09:00',
        'completed',
      );
      const fault = await createTestReservation(
        tx,
        shop,
        customerId,
        '2026-10-31T10:00:00+09:00',
        '2026-10-31T11:00:00+09:00',
        'cancelled',
        {
          cancelActor: 'owner_fault',
          cancelledAt: new Date('2026-10-31T05:00:00+09:00'),
          hoursBeforeStartAtCancel: 5,
        },
      );
      await tx.insert(ownerPenalties).values({
        shopId: shop.shopId,
        reservationId: fault.reservation.id,
        amount: 5_000,
      });

      signIn(userId, 'owner');
      dataOf(await leaveShop());
      const joined = dataOf(await createOwnerAccount(application(userId)));

      const historyOf = async (shopId: string) => ({
        newCustomer: await isNewCustomer(customerId, shopId, tx),
        ownerFault: (await selectShopCancelStats(tx, shopId, NOW)).ownerFault.count,
        penalties: (await readUnpaidPenalties(tx, shopId)).length,
      });
      expect(await historyOf(shop.shopId)).toEqual({
        newCustomer: false,
        ownerFault: 1,
        penalties: 1,
      });
      expect(await historyOf(joined.shopId)).toEqual({
        newCustomer: true,
        ownerFault: 0,
        penalties: 0,
      });
    });
  });

  it('지금 샵에 연결된 디자이너와 원장님은 ALREADY_EXISTS이고 샵·이름·번호가 그대로다', async () => {
    await withRollback(async (tx) => {
      const { shop, bossId, bossUserId, userId, ownerId } = await setup(tx);
      for (const account of [
        { userId, ownerId },
        { userId: bossUserId, ownerId: bossId },
      ]) {
        const read = async () => ({
          links: await linksOf(tx, account.ownerId),
          owner: await tx.select().from(owners).where(eq(owners.id, account.ownerId)),
        });
        const before = await read();
        expect(before.links).toEqual([expect.objectContaining({ shopId: shop.shopId })]);
        signIn(account.userId, 'owner');
        expect(codeOf(await createOwnerAccount(application(account.userId)))).toBe(
          'ALREADY_EXISTS',
        );
        expect(await read()).toEqual(before);
      }
    });
  });

  it('탈퇴한 원장님은 30일 안에는 되살리기로 안내하고, 30일이 지나면 새 계정으로 다시 신청할 수 있다(#154)', async () => {
    await withRollback(async (tx) => {
      const { shop, bossId, bossUserId } = await setup(tx);
      await applyOwnerWithdrawal(tx, {
        ownerId: bossId,
        shopId: shop.shopId,
        userId: bossUserId,
        shopStatusBefore: 'approved',
        closedSlotCount: 0,
        now: NOW,
      });
      signIn(bossUserId, 'owner');
      flow.now = new Date(NOW.getTime() + 29 * DAY_MS);
      expect(codeOf(await createOwnerAccount(application(bossUserId)))).toBe(
        'WITHDRAWN_RESTORABLE',
      );

      flow.now = new Date(NOW.getTime() + 31 * DAY_MS);
      const joined = dataOf(await createOwnerAccount(application(bossUserId)));
      expect(joined.ownerId).not.toBe(bossId);
      expect(joined.shopId).not.toBe(shop.shopId);
    });
  });
});
