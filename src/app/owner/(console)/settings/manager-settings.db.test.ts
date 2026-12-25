// 매니저가 매장 설정의 샵 정보와 사진·링크를 저장하는지 서버 함수로 이어서 본다(S-415 권한 표, MEMBER-08·09, 실제 DB).
// 역할은 실제 샵 연결(shop_members)에서 읽는다. 로그인·요청 시각은 tests/flows/fakes의 가짜를 쓰고,
// 도로명 주소를 바꾸지 않고 스타일 사진만 더해서 카카오와 Storage를 부르지 않는다

import { eq } from 'drizzle-orm';
import { afterAll, beforeEach, expect, it, vi } from 'vitest';

import { owners, shopImages, shopMembers, shops } from '@/db/schema';

import { createTestShop, createTestUser, designerNamed } from '../../../../../tests/db/fixtures';
import {
  closeTestDb,
  describeDb,
  type TestTx,
  withRollback,
} from '../../../../../tests/db/test-db';
import { flow, resetFlow, signIn } from '../../../../../tests/flows/fakes';
import { saveShopImage, saveShopLinks } from './images/actions';
import { savePayoutAccount } from './payout/actions';
import { saveShopProfile } from './shop/actions';
import { toHoursRows } from './shop/shop-profile';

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

const NOW = new Date('2026-11-01T11:00:00+09:00');
const INSTAGRAM = 'https://www.instagram.com/toori_test';

/** 그 샵에 연결된 서브관리자의 로그인 id */
async function addStaff(
  tx: TestTx,
  shopId: string,
  staff: { isManager: boolean; designerId: string | null },
): Promise<string> {
  const [{ ownerId }] = await tx
    .select({ ownerId: shops.ownerId })
    .from(shops)
    .where(eq(shops.id, shopId));
  const userId = await createTestUser(tx);
  const [account] = await tx
    .insert(owners)
    .values({ userId, name: '테스트 서브관리자', phone: '000-0000-0000' })
    .returning({ id: owners.id });
  await tx
    .insert(shopMembers)
    .values({ shopId, ownerId: account.id, role: 'staff', invitedBy: ownerId, ...staff });
  return userId;
}

/** 저장된 샵 소개·전화번호·인스타그램과 사진 경로 */
async function savedOf(tx: TestTx, shopId: string) {
  const [shop] = await tx
    .select({
      description: shops.description,
      phone: shops.phone,
      instagramUrl: shops.instagramUrl,
    })
    .from(shops)
    .where(eq(shops.id, shopId));
  const images = await tx
    .select({ path: shopImages.storagePath })
    .from(shopImages)
    .where(eq(shopImages.shopId, shopId));
  return { ...shop, images: images.map((image) => image.path) };
}

/** 도로명 주소는 그대로 두고 전화번호와 샵 소개만 바꾼 샵 정보 */
const PROFILE = {
  name: '테스트 미용실',
  category: 'hair',
  phone: '031-555-1234',
  roadAddress: '경기 안산시 단원구 테스트로 1',
  addressDetail: '',
  description: '매니저가 고친 소개',
  hours: toHoursRows([]),
};

describeDb('매니저의 매장 설정 (S-415, 실제 DB)', () => {
  beforeEach(() => {
    resetFlow();
  });
  afterAll(closeTestDb);

  it('매니저는 자기 샵의 샵 정보와 사진·링크를 저장하고, 정산 계좌는 막힌다', async () => {
    await withRollback(async (tx) => {
      flow.db = tx;
      flow.now = NOW;
      const { shopId } = await createTestShop(tx, { status: 'approved' });
      const path = `${shopId}/${crypto.randomUUID()}.jpg`;
      signIn(await addStaff(tx, shopId, { isManager: true, designerId: null }), 'owner');

      expect(await saveShopProfile(shopId, PROFILE)).toMatchObject({ ok: true });
      expect(await saveShopLinks(shopId, { instagramUrl: INSTAGRAM })).toEqual({ ok: true });
      expect(await saveShopImage(shopId, { kind: 'style', path, menuId: null })).toEqual({
        ok: true,
        data: null,
      });
      expect(await savedOf(tx, shopId)).toEqual({
        description: '매니저가 고친 소개',
        phone: '031-555-1234',
        instagramUrl: INSTAGRAM,
        images: [path],
      });
      expect(await savePayoutAccount(shopId, {} as never)).toMatchObject({
        error: { code: 'OWNER_ONLY' },
      });
    });
  });

  it('디자이너와 다른 샵의 매니저는 막히고 샵은 하나도 바뀌지 않는다', async () => {
    await withRollback(async (tx) => {
      flow.db = tx;
      flow.now = NOW;
      const { shopId } = await createTestShop(tx, { status: 'approved' });
      const other = await createTestShop(tx, { status: 'approved' });
      const { designerId } = await designerNamed(tx, shopId, '민지');
      const before = await savedOf(tx, shopId);
      const designer = await addStaff(tx, shopId, { isManager: false, designerId });
      const outsider = await addStaff(tx, other.shopId, { isManager: true, designerId: null });

      for (const [userId, code] of [
        [designer, 'MANAGER_ONLY'],
        [outsider, 'FORBIDDEN'],
      ] as const) {
        signIn(userId, 'owner');
        const path = `${shopId}/${crypto.randomUUID()}.jpg`;
        const blocked = { ok: false, error: { code } };
        expect(await saveShopProfile(shopId, PROFILE)).toMatchObject(blocked);
        expect(await saveShopLinks(shopId, { instagramUrl: INSTAGRAM })).toMatchObject(blocked);
        expect(await saveShopImage(shopId, { kind: 'style', path, menuId: null })).toMatchObject(
          blocked,
        );
      }
      expect(await savedOf(tx, shopId)).toEqual(before);
    });
  });
});
