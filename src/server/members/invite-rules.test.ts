// 초대 화면이 보여 줄 상태 (S-415, MEMBER-02·04): 로그인·계정 종류·연결된 샵으로 정한다.

import { describe, expect, it } from 'vitest';

import { MEMBER_ERRORS } from './errors';
import { inviteExpiresAt, type InviteViewerInput, inviteViewerState } from './invite-rules';

const SHOP = 'shop-invite';
const base: InviteViewerInput = {
  account: { mode: 'owner', ownerId: 'owner-1', shopId: null, shopRole: null },
  inviteShopId: SHOP,
  restorable: false,
  sessionName: '간편 이름',
  ownerName: '민지',
};
const viewer = (input: Partial<InviteViewerInput>) => inviteViewerState({ ...base, ...input });
const blocked = (code: keyof typeof MEMBER_ERRORS) => ({
  state: 'blocked',
  code,
  message: MEMBER_ERRORS[code],
});

describe('inviteViewerState', () => {
  it('로그인하지 않았으면 로그인으로, 고객·운영자 모드면 원장님 쪽 로그인을 안내한다', () => {
    expect(viewer({ account: null })).toEqual({ state: 'login_required' });
    for (const mode of ['customer', 'admin'] as const) {
      expect(viewer({ account: { ...base.account!, mode } })).toEqual({ state: 'customer_mode' });
    }
  });

  it('원장님 쪽 계정이 없으면 간편 로그인 이름으로 계정 만들기를, 되살릴 계정이 있으면 되살리기를 먼저 안내한다', () => {
    const none = { ...base.account!, ownerId: null };
    expect(viewer({ account: none })).toEqual({ state: 'needs_account', name: '간편 이름' });
    expect(viewer({ account: none, sessionName: null })).toEqual({
      state: 'needs_account',
      name: null,
    });
    expect(viewer({ account: none, restorable: true })).toEqual(blocked('WITHDRAWN_RESTORABLE'));
  });

  it('샵이 없는 원장님 쪽 계정은 바로 들어갈 수 있다', () => {
    expect(viewer({})).toEqual({ state: 'ready', name: '민지' });
  });

  it('이미 연결된 계정: 그 샵 원장님·서브관리자, 다른 샵 원장님·서브관리자를 나눈다', () => {
    const inShop = (shopId: string, shopRole: 'owner' | 'manager' | 'designer') =>
      viewer({ account: { ...base.account!, shopId, shopRole } });
    expect(inShop(SHOP, 'owner')).toEqual(blocked('OWN_SHOP'));
    expect(inShop(SHOP, 'designer')).toEqual(blocked('ALREADY_MEMBER'));
    expect(inShop(SHOP, 'manager')).toEqual(blocked('ALREADY_MEMBER'));
    expect(inShop('other', 'owner')).toEqual(blocked('OTHER_SHOP_OWNER'));
    expect(inShop('other', 'designer')).toEqual(blocked('OTHER_SHOP_STAFF'));
    expect(inShop('other', 'manager')).toEqual(blocked('OTHER_SHOP_STAFF'));
  });
});

describe('inviteExpiresAt', () => {
  it('만든 때부터 7일(INVITE_EXPIRY_DAYS) 뒤다', () => {
    const now = new Date('2026-12-18T03:00:00Z');
    expect(inviteExpiresAt(now)).toEqual(new Date('2026-12-25T03:00:00Z'));
  });
});
