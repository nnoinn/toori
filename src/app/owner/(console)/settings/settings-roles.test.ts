// 매장 설정의 역할 (S-415 권한 표, MEMBER-08·09·22). 매니저는 샵 정보, 메뉴·가격표, 디자이너, 사진·링크를 다루고 디자이너는 모두 막힌다.
// 사업자 정보와 정산 계좌, 업종 바꾸기, 원장님 프로필은 원장님만 다룬다. 역할 확인(require.ts)은 진짜를 쓰고 로그인한 계정만 가짜로 바꾼다.
// 역할을 통과했는지는 그다음 검사의 실패 코드로 본다(일부러 틀린 값을 보내서 DB까지 가지 않는다).
// 실제로 저장되는 것은 manager-settings.db.test.ts가 본다

import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { ShopActorRole } from '@/db/schema/members';

import { saveBusinessInfo } from './business/actions';
import { reorderDesigners, saveDesigner, saveDesignerServices } from './designers/actions';
import {
  deleteShopImage,
  reorderStyleImages,
  saveShopImage,
  saveShopLinks,
  setShopImageMenu,
} from './images/actions';
import { readMenuPhoto, reorderMenus, saveMenu, saveMenus, setMenuHidden } from './menu/actions';
import { savePayoutAccount } from './payout/actions';
import { settingsSections } from './sections';
import { getCategoryChangeImpact, saveShopProfile } from './shop/actions';
import { CATEGORY_OWNER_ONLY, toHoursRows } from './shop/shop-profile';

const SHOP = 'shop-a';

const state = vi.hoisted(() => ({
  role: 'owner' as string,
  /** 저장돼 있는 샵 정보. null이면 샵을 찾지 못한다 */
  profile: null as unknown,
}));

vi.mock('@/server/auth/current-account', () => ({
  checkCurrentAccount: async () => ({
    account: {
      userId: 'user-1',
      email: null,
      mode: 'owner',
      customerId: null,
      ownerId: 'owner-1',
      shopId: 'shop-a',
      shopRole: state.role,
      designer: state.role === 'designer' ? { id: 'designer-1', name: '민지' } : null,
      isAdmin: false,
    },
    unchecked: false,
  }),
}));
vi.mock('@/db', () => ({ getDb: () => ({}) }));
vi.mock('next/cache', () => ({ refresh: () => {} }));
// 샵을 찾지 못한 것으로 둔다. 역할을 통과하면 SHOP_NOT_FOUND가 나온다
vi.mock('./shop/shop-profile-store', () => ({ selectShopProfile: async () => state.profile }));
vi.mock('./menu/menu-store', () => ({ selectShopCategory: async () => null }));
vi.mock('./menu/menu-photo-reader', () => ({ getMenuPhotoReader: () => null }));

/** 매니저도 하는 저장 함수. 틀린 값으로 불러서, 역할을 통과하면 적어 둔 코드로 실패한다 */
const MANAGER_CALLS: Record<string, { call: () => Promise<unknown>; passed: string }> = {
  saveShopProfile: {
    call: () => saveShopProfile(SHOP, {}, { opened: {} }),
    passed: 'INVALID_INPUT',
  },
  saveShopImage: { call: () => saveShopImage(SHOP, {}), passed: 'INVALID_INPUT' },
  deleteShopImage: { call: () => deleteShopImage(SHOP, '없는 사진'), passed: 'IMAGE_NOT_FOUND' },
  reorderStyleImages: {
    call: () => reorderStyleImages(SHOP, '순서 아님'),
    passed: 'IMAGE_ORDER_CHANGED',
  },
  setShopImageMenu: {
    call: () => setShopImageMenu(SHOP, '없는 사진', null),
    passed: 'IMAGE_NOT_FOUND',
  },
  saveShopLinks: {
    call: () => saveShopLinks(SHOP, { instagramUrl: '주소 아님' }),
    passed: 'INVALID_INPUT',
  },
  saveMenu: { call: () => saveMenu(SHOP, '없는 메뉴', {}), passed: 'MENU_NOT_FOUND' },
  setMenuHidden: { call: () => setMenuHidden(SHOP, '없는 메뉴', true), passed: 'MENU_NOT_FOUND' },
  reorderMenus: { call: () => reorderMenus(SHOP, '순서 아님'), passed: 'MENU_ORDER_CHANGED' },
  readMenuPhoto: {
    call: () => readMenuPhoto(SHOP, new FormData()),
    passed: 'MENU_PHOTO_UNAVAILABLE',
  },
  saveMenus: { call: () => saveMenus(SHOP, []), passed: 'SHOP_NOT_FOUND' },
  saveDesigner: {
    call: () => saveDesigner(SHOP, '없는 디자이너', {}, { kind: 'keep' }),
    passed: 'DESIGNER_NOT_FOUND',
  },
  reorderDesigners: {
    call: () => reorderDesigners(SHOP, '순서 아님'),
    passed: 'DESIGNER_ORDER_CHANGED',
  },
  saveDesignerServices: {
    call: () => saveDesignerServices(SHOP, '없는 디자이너', []),
    passed: 'DESIGNER_NOT_FOUND',
  },
};

/** 업종만 바꾼 샵 정보 */
const NAIL_PROFILE = {
  name: '테스트 미용실',
  category: 'nail_lash',
  phone: '031-555-1234',
  roadAddress: '경기 안산시 단원구 테스트로 1',
  addressDetail: '',
  description: '',
  hours: toHoursRows([]),
};

const codesFor = async (role: ShopActorRole) => {
  state.role = role;
  const codes: Record<string, unknown> = {};
  for (const [name, { call }] of Object.entries(MANAGER_CALLS)) {
    codes[name] = ((await call()) as { error?: { code: string } }).error?.code;
  }
  return codes;
};
const eachCode = (code: (name: string) => string) =>
  Object.fromEntries(Object.keys(MANAGER_CALLS).map((name) => [name, code(name)]));

describe('매장 설정의 역할 (S-415)', () => {
  beforeEach(() => {
    state.role = 'owner';
    state.profile = null;
  });

  it.each(['owner', 'manager'] as const)(
    '원장님과 매니저는 샵 정보, 메뉴·가격표, 디자이너, 사진·링크를 저장할 수 있다: %s',
    async (role) => {
      expect(await codesFor(role)).toEqual(eachCode((name) => MANAGER_CALLS[name].passed));
    },
  );

  it('디자이너는 샵 정보, 메뉴·가격표, 디자이너, 사진·링크를 저장할 수 없다', async () => {
    expect(await codesFor('designer')).toEqual(eachCode(() => 'MANAGER_ONLY'));
  });

  it.each(['manager', 'designer'] as const)(
    '사업자 정보와 정산 계좌는 원장님만 저장한다: %s는 막힌다',
    async (role) => {
      state.role = role;
      expect(await saveBusinessInfo(SHOP, {} as never)).toMatchObject({
        error: { code: 'OWNER_ONLY' },
      });
      expect(await savePayoutAccount(SHOP, {} as never)).toMatchObject({
        error: { code: 'OWNER_ONLY' },
      });
    },
  );

  it('업종은 원장님만 바꾼다. 매니저는 확인을 거쳤다고 보내도 막힌다', async () => {
    const opened = { ...NAIL_PROFILE, category: 'hair' };
    state.profile = { ...opened, businessHours: [] };
    expect(await saveShopProfile(SHOP, NAIL_PROFILE, { opened })).toMatchObject({
      error: { code: 'CATEGORY_CHANGE_NOT_CONFIRMED' },
    });
    state.role = 'manager';
    for (const confirmCategoryChange of [true, false]) {
      expect(
        await saveShopProfile(SHOP, NAIL_PROFILE, { opened, confirmCategoryChange }),
      ).toMatchObject({
        error: { code: 'OWNER_ONLY', message: expect.stringContaining(CATEGORY_OWNER_ONLY) },
      });
    }
    expect(await getCategoryChangeImpact(SHOP)).toMatchObject({ error: { code: 'OWNER_ONLY' } });
  });

  it('원장님 프로필을 만들며 정하지 않음 메뉴를 옮기는 것은 원장님만 한다', async () => {
    const ownerProfile = () => saveDesignerServices(SHOP, '없는 디자이너', [], true);
    expect(await ownerProfile()).toMatchObject({ error: { code: 'DESIGNER_NOT_FOUND' } });
    state.role = 'manager';
    expect(await ownerProfile()).toMatchObject({ error: { code: 'OWNER_ONLY' } });
  });
});

describe('매장 설정 첫 화면의 항목 (S-415)', () => {
  const titles = (role: ShopActorRole) => settingsSections(role).map((section) => section.title);

  it('원장님은 모든 항목을 본다', () => {
    expect(titles('owner')).toEqual([
      '샵 정보',
      '메뉴·가격표',
      '디자이너',
      '사진·링크',
      '사업자 정보',
      '정산 계좌',
    ]);
  });

  it('매니저에게는 샵 정보, 메뉴·가격표, 디자이너, 사진·링크가 보이고 사업자 정보와 정산 계좌는 보이지 않는다', () => {
    expect(titles('manager')).toEqual(['샵 정보', '메뉴·가격표', '디자이너', '사진·링크']);
  });
});
