// 상세 화면의 "신고함" 확인 (C-311, #684). 세션 고객으로만 묻고, 고객이 아니면 false인지 본다. DB는 가짜다.

import { beforeEach, describe, expect, it, vi } from 'vitest';

const CUSTOMER_ID = '5e6f7a8b-9c0d-4e1f-9a2b-3c4d5e6f7a8b';
const SHOP_ID = '6f7a8b9c-0d1e-4f2a-8b3c-4d5e6f7a8b9c';

const state = vi.hoisted(() => ({
  account: null as unknown,
  reported: true,
  calls: [] as unknown[],
}));

vi.mock('@/db', () => ({ getDb: () => 'db' }));
vi.mock('@/server/auth', () => ({ getCurrentAccount: async () => state.account }));
vi.mock('./store', () => ({
  hasReport: async (db: unknown, input: unknown) => {
    state.calls.push({ db, input });
    return state.reported;
  },
}));

const { hasReported } = await import('./read');

beforeEach(() => {
  state.account = { mode: 'customer', customerId: CUSTOMER_ID, userId: 'u' };
  state.reported = true;
  state.calls = [];
});

describe('신고했는지', () => {
  it('세션 고객과 대상으로 묻는다', async () => {
    expect(await hasReported({ kind: 'shop', id: SHOP_ID })).toBe(true);
    expect(state.calls).toEqual([
      { db: 'db', input: { customerId: CUSTOMER_ID, target: { kind: 'shop', id: SHOP_ID } } },
    ]);
  });

  it('로그인하지 않았거나 원장님 모드이거나 고객 계정이 없으면 묻지 않고 false', async () => {
    for (const account of [
      null,
      { mode: 'owner', customerId: CUSTOMER_ID, userId: 'u' },
      { mode: 'customer', customerId: null, userId: 'u' },
    ]) {
      state.account = account;
      expect(await hasReported({ kind: 'shop', id: SHOP_ID })).toBe(false);
    }
    expect(state.calls).toEqual([]);
  });

  it('대상 모양이 틀리면 false', async () => {
    expect(await hasReported({ kind: 'slot', id: 'x' })).toBe(false);
    expect(state.calls).toEqual([]);
  });
});
