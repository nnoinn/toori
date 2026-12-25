// 문의하는 계정(세션, #719). 고객·원장님 모드에 따라 그 계정을 주고, 가입 전·운영자 모드·로그인 안 함은 막는다.

import { beforeEach, describe, expect, it, vi } from 'vitest';

import { fail, ok } from '@/lib/result';

const state = vi.hoisted(() => ({ account: null as unknown }));

vi.mock('@/server/auth', async (original) => ({
  ...(await original<typeof import('@/server/auth')>()),
  requireAccount: async () =>
    state.account ? ok(state.account) : fail('UNAUTHENTICATED', '로그인이 필요해요'),
}));

const { requireInquirySender } = await import('./sender');

beforeEach(() => {
  state.account = null;
});

describe('문의하는 계정', () => {
  it('고객 모드면 고객 계정, 원장님 모드면 원장님 계정과 샵(입점 승인 전이어도 계정이 있으면 된다)', async () => {
    state.account = {
      userId: 'u1',
      mode: 'customer',
      customerId: 'c1',
      ownerId: 'o1',
      shopId: 's1',
    };
    expect(await requireInquirySender()).toEqual({
      ok: true,
      data: { kind: 'customer', userId: 'u1', customerId: 'c1' },
    });
    state.account = {
      userId: 'u1',
      mode: 'owner',
      customerId: 'c1',
      ownerId: 'o1',
      shopId: 's1',
      shopRole: 'designer',
      designer: { id: 'd1', name: '민지' },
    };
    expect(await requireInquirySender()).toEqual({
      ok: true,
      data: {
        kind: 'owner',
        userId: 'u1',
        ownerId: 'o1',
        shopId: 's1',
        role: 'designer',
        designerId: 'd1',
      },
    });
  });

  it('로그인 안 함·가입 전·운영자 모드는 막는다', async () => {
    const codeOf = async (account: unknown) => {
      state.account = account;
      const result = await requireInquirySender();
      return result.ok ? 'ok' : result.error.code;
    };
    expect(await codeOf(null)).toBe('UNAUTHENTICATED');
    expect(await codeOf({ userId: 'u', mode: 'customer', customerId: null })).toBe(
      'NO_CUSTOMER_ACCOUNT',
    );
    // 원장님 쪽 계정은 있는데 샵이 없다(나왔거나 내보내진 계정, S-415)
    expect(await codeOf({ userId: 'u', mode: 'owner', ownerId: 'o', shopId: null })).toBe(
      'NO_SHOP',
    );
    expect(await codeOf({ userId: 'u', mode: 'owner', ownerId: null, shopId: null })).toBe(
      'NO_OWNER_ACCOUNT',
    );
    expect(await codeOf({ userId: 'u', mode: 'admin', isAdmin: true, customerId: 'c' })).toBe(
      'WRONG_MODE',
    );
  });
});
