// 매장 설정의 역할 (S-415 권한 표, MEMBER-08·09). 매니저는 샵 정보와 사진·링크를 다루고, 디자이너는 둘 다 막힌다.
// 사업자 정보와 정산 계좌는 원장님만 다룬다. 역할 확인(require.ts)은 진짜를 쓰고 로그인한 계정만 가짜로 바꾼다.
// 역할을 통과했는지는 그다음 검사의 실패 코드로 본다(일부러 틀린 값을 보내서 DB까지 가지 않는다).
// 실제로 저장되는 것은 manager-settings.db.test.ts가 본다

import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { ShopActorRole } from '@/db/schema/members';

import { saveBusinessInfo } from './business/actions';
import {
  deleteShopImage,
  reorderStyleImages,
  saveShopImage,
  saveShopLinks,
  setShopImageMenu,
} from './images/actions';
import { savePayoutAccount } from './payout/actions';
import { settingsSections } from './sections';
import { getCategoryChangeImpact, saveShopProfile } from './shop/actions';

const SHOP = 'shop-a';

const state = vi.hoisted(() => ({ role: 'owner' as string }));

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
vi.mock('./shop/shop-profile-store', () => ({ selectShopProfile: async () => null }));

/** 샵 정보와 사진·링크 저장 함수. 틀린 값으로 불러서, 역할을 통과하면 적어 둔 코드로 실패한다 */
const MANAGER_CALLS: Record<string, { call: () => Promise<unknown>; passed: string }> = {
  getCategoryChangeImpact: {
    call: () => getCategoryChangeImpact(SHOP),
    passed: 'SHOP_NOT_FOUND',
  },
  saveShopProfile: { call: () => saveShopProfile(SHOP, {}), passed: 'INVALID_INPUT' },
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
  });

  it.each(['owner', 'manager'] as const)(
    '원장님과 매니저는 샵 정보와 사진·링크를 저장할 수 있다: %s',
    async (role) => {
      expect(await codesFor(role)).toEqual(eachCode((name) => MANAGER_CALLS[name].passed));
    },
  );

  it('디자이너는 샵 정보와 사진·링크를 저장할 수 없다', async () => {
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

  // 메뉴·가격표와 디자이너 목록도 매니저가 다루지만(권한 표) 그 화면은 다음 PR에서 연다
  it('매니저에게는 열 수 있는 샵 정보와 사진·링크만 보인다', () => {
    expect(titles('manager')).toEqual(['샵 정보', '사진·링크']);
  });
});
