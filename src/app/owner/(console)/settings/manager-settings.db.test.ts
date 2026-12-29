// 매니저가 매장 설정의 샵 정보, 메뉴·가격표, 디자이너, 사진·링크를 저장하는지 서버 함수로 이어서 본다(S-415 권한 표, MEMBER-08·09·22, 실제 DB).
// 역할은 실제 샵 연결(shop_members)에서 읽는다. 로그인·요청 시각은 tests/flows/fakes의 가짜를 쓰고,
// 주소→좌표 변환도 가짜를 쓰고 스타일 사진만 더해서 카카오와 Storage를 부르지 않는다

import { eq } from 'drizzle-orm';
import { afterAll, beforeEach, expect, it, vi } from 'vitest';

import { designers, menus, owners, shopImages, shopMembers, shops } from '@/db/schema';
import { ok } from '@/lib/result';

import { createTestShop, createTestUser, designerNamed } from '../../../../../tests/db/fixtures';
import {
  closeTestDb,
  describeDb,
  type TestTx,
  withRollback,
} from '../../../../../tests/db/test-db';
import { flow, resetFlow, signIn } from '../../../../../tests/flows/fakes';
import { reorderDesigners, saveDesigner } from './designers/actions';
import { saveShopImage, saveShopLinks } from './images/actions';
import { readMenuPhoto, saveMenu, setMenuHidden } from './menu/actions';
import { savePayoutAccount } from './payout/actions';
import { saveShopProfile } from './shop/actions';
import { toShopProfileInput } from './shop/shop-info-changes';
import { selectShopProfile } from './shop/shop-profile-store';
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

// 업종을 바꾸면 예약하는 입점 심사는 settings/shop/actions.db.test.ts가 본다
vi.mock('@/server/shops/ai-review', () => ({ scheduleShopReview: () => {} }));

/** 메뉴판 사진 읽기에 넘어간 원장님 id. 진짜 AI는 부르지 않는다 */
const photoReads = vi.hoisted(() => [] as string[]);
vi.mock('./menu/menu-photo-reader', () => ({
  getMenuPhotoReader: () => async (_photo: unknown, _category: unknown, ownerId: string) => {
    photoReads.push(ownerId);
    return ok([]);
  },
}));

/** 도로명 주소를 좌표로 바꾸는 1~2초 사이에 일어나는 일. 카카오는 부르지 않는다 */
const geocoding = vi.hoisted(() => ({ meanwhile: async () => {} }));
vi.mock('@/features/map/geocode', () => ({
  geocodeAddress: async () => {
    await geocoding.meanwhile();
    return ok({
      roadAddress: NEW_ADDRESS,
      jibunAddress: '경기 안산시 상록구 본오동 2',
      lat: 37.3,
      lng: 126.85,
      region: { sido: '경기', sigungu: '안산시 상록구', sigunguCode: '41271' },
    });
  },
}));

const NEW_ADDRESS = '경기 안산시 상록구 새주소로 2';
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

/** 디자이너 이름·직급·소개 */
const DESIGNER = { name: '지수', title: '', intro: '' };

/** 그 디자이너의 새 메뉴 */
const menuInput = (designerId: string) => ({
  serviceType: 'cut',
  name: '매니저가 더한 커트',
  listPrice: '30,000',
  durationMinutes: 60,
  description: '',
  designer: { kind: 'pick' as const, id: designerId },
});

/** 지금 샵 정보를 화면에 연 때의 값으로 */
const openedOf = async (tx: TestTx, shopId: string) => {
  const profile = await selectShopProfile(tx, shopId);
  if (!profile) throw new Error('샵이 없다');
  return toShopProfileInput(profile);
};

/** 그 샵의 메뉴(이름과 숨긴 시각) */
const menusOf = (tx: TestTx, shopId: string) =>
  tx
    .select({
      id: menus.id,
      name: menus.name,
      designerId: menus.designerId,
      hiddenAt: menus.hiddenAt,
    })
    .from(menus)
    .where(eq(menus.shopId, shopId))
    .orderBy(menus.sortOrder);

describeDb('매니저의 매장 설정 (S-415, 실제 DB)', () => {
  beforeEach(() => {
    resetFlow();
    geocoding.meanwhile = async () => {};
  });
  afterAll(closeTestDb);

  it('매니저는 자기 샵의 샵 정보와 사진·링크를 저장하고, 정산 계좌는 막힌다', async () => {
    await withRollback(async (tx) => {
      flow.db = tx;
      flow.now = NOW;
      const { shopId } = await createTestShop(tx, { status: 'approved' });
      const path = `${shopId}/${crypto.randomUUID()}.jpg`;
      signIn(await addStaff(tx, shopId, { isManager: true, designerId: null }), 'owner');

      const opened = await openedOf(tx, shopId);
      expect(await saveShopProfile(shopId, PROFILE, { opened })).toMatchObject({ ok: true });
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

  it('매니저는 디자이너와 메뉴를 더하고 숨기며, 메뉴판 사진 한도는 그 샵 원장님 것으로 센다', async () => {
    await withRollback(async (tx) => {
      flow.db = tx;
      flow.now = NOW;
      photoReads.length = 0;
      const { shopId } = await createTestShop(tx, { status: 'approved' });
      signIn(await addStaff(tx, shopId, { isManager: true, designerId: null }), 'owner');

      const added = await saveDesigner(shopId, null, DESIGNER, { kind: 'keep' });
      if (!added.ok) throw new Error(added.error.message);
      expect(await reorderDesigners(shopId, [added.designerId])).toMatchObject({ ok: true });
      expect(await saveMenu(shopId, null, menuInput(added.designerId))).toEqual({ ok: true });
      const menu = (await menusOf(tx, shopId)).at(-1)!;
      expect(menu).toMatchObject({
        name: '매니저가 더한 커트',
        designerId: added.designerId,
        hiddenAt: null,
      });
      expect(await setMenuHidden(shopId, menu.id, true)).toMatchObject({ ok: true });
      expect((await menusOf(tx, shopId)).at(-1)!.hiddenAt).not.toBeNull();

      const form = new FormData();
      form.set('photo', new File([new Uint8Array([1])], 'menu.png', { type: 'image/png' }));
      expect(await readMenuPhoto(shopId, form)).toEqual(ok([]));
      const [shop] = await tx
        .select({ ownerId: shops.ownerId })
        .from(shops)
        .where(eq(shops.id, shopId));
      expect(photoReads).toEqual([shop.ownerId]);
    });
  });

  it('매니저가 업종을 바꿔 보내면 막히고, 업종도 메뉴도 그대로다', async () => {
    await withRollback(async (tx) => {
      flow.db = tx;
      flow.now = NOW;
      const { shopId } = await createTestShop(tx, { status: 'approved' });
      const before = await menusOf(tx, shopId);
      signIn(await addStaff(tx, shopId, { isManager: true, designerId: null }), 'owner');

      expect(
        await saveShopProfile(
          shopId,
          { ...PROFILE, category: 'nail_lash' },
          { opened: await openedOf(tx, shopId), confirmCategoryChange: true },
        ),
      ).toMatchObject({ error: { code: 'OWNER_ONLY' } });
      expect(
        await tx.select({ category: shops.category }).from(shops).where(eq(shops.id, shopId)),
      ).toEqual([{ category: 'hair' }]);
      expect(await menusOf(tx, shopId)).toEqual(before);
    });
  });

  it('매니저가 주소를 저장하는 사이 원장님이 업종을 바꾸면, 주소만 저장되고 업종은 바꾼 그대로다', async () => {
    await withRollback(async (tx) => {
      flow.db = tx;
      flow.now = NOW;
      const shop = await createTestShop(tx, { status: 'approved' });
      const { shopId } = shop;
      const managerId = await addStaff(tx, shopId, { isManager: true, designerId: null });
      const opened = await openedOf(tx, shopId);
      geocoding.meanwhile = async () => {
        signIn(shop.createdBy, 'owner');
        const nail = { ...PROFILE, category: 'nail_lash' };
        expect(
          await saveShopProfile(shopId, nail, { opened, confirmCategoryChange: true }),
        ).toMatchObject({
          ok: true,
          data: { resetMenus: 1 },
        });
      };

      signIn(managerId, 'owner');
      expect(
        await saveShopProfile(shopId, { ...PROFILE, roadAddress: NEW_ADDRESS }, { opened }),
      ).toMatchObject({ ok: true });
      expect(
        await tx
          .select({ category: shops.category, roadAddress: shops.roadAddress })
          .from(shops)
          .where(eq(shops.id, shopId)),
      ).toEqual([{ category: 'nail_lash', roadAddress: NEW_ADDRESS }]);
    });
  });

  it('원장님과 매니저가 서로 다른 칸을 바꾸면 둘 다 남고, 같은 칸을 바꾸면 늦은 쪽은 하나도 저장되지 않는다 (MEMBER-25)', async () => {
    await withRollback(async (tx) => {
      flow.db = tx;
      flow.now = NOW;
      const shop = await createTestShop(tx, { status: 'approved' });
      const { shopId } = shop;
      const managerId = await addStaff(tx, shopId, { isManager: true, designerId: null });
      signIn(shop.createdBy, 'owner');
      expect(
        await saveShopProfile(shopId, PROFILE, { opened: await openedOf(tx, shopId) }),
      ).toMatchObject({ ok: true });

      // 둘이 같은 값을 보고 화면을 연다. 원장님은 전화번호, 매니저는 소개를 바꾼다
      const opened = await openedOf(tx, shopId);
      const phone = '031-777-7777';
      expect(await saveShopProfile(shopId, { ...opened, phone }, { opened })).toMatchObject({
        ok: true,
      });
      signIn(managerId, 'owner');
      const description = '둘이 같이 고친 소개';
      expect(await saveShopProfile(shopId, { ...opened, description }, { opened })).toMatchObject({
        ok: true,
        data: { saved: { phone, description } },
      });
      expect(await openedOf(tx, shopId)).toEqual({ ...opened, phone, description });

      // 같은 전화번호 칸을 다르게 바꾸면 같이 보낸 샵 이름도 저장되지 않는다
      const late = { ...opened, name: '늦은 이름', phone: '031-888-8888' };
      expect(await saveShopProfile(shopId, late, { opened })).toMatchObject({
        ok: false,
        error: { code: 'EDITED_BY_OTHER', conflicts: ['phone'], latest: { phone, description } },
      });
      expect(await openedOf(tx, shopId)).toEqual({ ...opened, phone, description });

      // 저장됐는데 답을 받지 못해 똑같이 다시 누르면 막지 않는다(ERR-05)
      expect(await saveShopProfile(shopId, { ...opened, phone }, { opened })).toMatchObject({
        ok: true,
      });
    });
  });

  it('업종을 거의 동시에 두 번 저장해도 새 업종에서 메뉴를 또 초기화하지 않는다', async () => {
    await withRollback(async (tx) => {
      flow.db = tx;
      flow.now = NOW;
      const shop = await createTestShop(tx, { status: 'approved' });
      const { shopId } = shop;
      signIn(shop.createdBy, 'owner');
      const opened = await openedOf(tx, shopId);
      const nail = { ...PROFILE, category: 'nail_lash' };
      const options = { opened, confirmCategoryChange: true };
      geocoding.meanwhile = async () => {
        expect(await saveShopProfile(shopId, nail, options)).toMatchObject({
          ok: true,
          data: { resetMenus: 1 },
        });
        // 먼저 온 저장이 끝나자마자 새 업종의 메뉴를 올렸다
        await tx.insert(menus).values({
          shopId,
          serviceType: 'gel_nail',
          name: '새로 올린 젤네일',
          listPrice: 30_000,
          durationMinutes: 60,
          sortOrder: 1,
        });
      };
      expect(
        await saveShopProfile(shopId, { ...nail, roadAddress: NEW_ADDRESS }, options),
      ).toMatchObject({ ok: true, data: { resetMenus: 0, saved: { category: 'nail_lash' } } });
      const added = (await menusOf(tx, shopId)).find((menu) => menu.name === '새로 올린 젤네일');
      expect(added).toMatchObject({ hiddenAt: null });
    });
  });

  it('주소를 좌표로 바꾸는 사이 다른 사람이 주소를 바꾸면 저장할 때 다시 보고 막는다 (MEMBER-25)', async () => {
    await withRollback(async (tx) => {
      flow.db = tx;
      flow.now = NOW;
      const { shopId } = await createTestShop(tx, { status: 'approved' });
      signIn(await addStaff(tx, shopId, { isManager: true, designerId: null }), 'owner');
      const opened = await openedOf(tx, shopId);
      geocoding.meanwhile = async () => {
        await tx.update(shops).set({ addressDetail: '원장님 5층' }).where(eq(shops.id, shopId));
      };
      expect(
        await saveShopProfile(shopId, { ...PROFILE, roadAddress: NEW_ADDRESS }, { opened }),
      ).toMatchObject({ ok: false, error: { code: 'EDITED_BY_OTHER', conflicts: ['address'] } });
      expect(await openedOf(tx, shopId)).toEqual({ ...opened, addressDetail: '원장님 5층' });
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
      const menusBefore = await menusOf(tx, shopId);
      const designer = await addStaff(tx, shopId, { isManager: false, designerId });
      const outsider = await addStaff(tx, other.shopId, { isManager: true, designerId: null });

      for (const [userId, code] of [
        [designer, 'MANAGER_ONLY'],
        [outsider, 'FORBIDDEN'],
      ] as const) {
        signIn(userId, 'owner');
        const path = `${shopId}/${crypto.randomUUID()}.jpg`;
        const blocked = { ok: false, error: { code } };
        expect(await saveShopProfile(shopId, PROFILE, { opened: PROFILE })).toMatchObject(blocked);
        expect(await saveShopLinks(shopId, { instagramUrl: INSTAGRAM })).toMatchObject(blocked);
        expect(await saveShopImage(shopId, { kind: 'style', path, menuId: null })).toMatchObject(
          blocked,
        );
        expect(await saveMenu(shopId, null, menuInput(designerId!))).toMatchObject(blocked);
        expect(await saveDesigner(shopId, null, DESIGNER, { kind: 'keep' })).toMatchObject(blocked);
      }
      expect(await savedOf(tx, shopId)).toEqual(before);
      expect(await menusOf(tx, shopId)).toEqual(menusBefore);
      expect(
        await tx
          .select({ name: designers.name })
          .from(designers)
          .where(eq(designers.shopId, shopId)),
      ).toEqual([{ name: '민지' }]);
    });
  });
});
