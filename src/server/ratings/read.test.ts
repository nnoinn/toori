// 내 예약 상세의 별점 칸 상태 (C-508, #691). 세션 고객으로만 묻고, 고객이 아니면 none인지 본다. DB는 가짜다.

import { beforeEach, describe, expect, it, vi } from 'vitest';

const CUSTOMER_ID = '5e6f7a8b-9c0d-4e1f-9a2b-3c4d5e6f7a8b';
const RESERVATION_ID = '4d5e6f7a-8b9c-4d0e-8f1a-2b3c4d5e6f7a';
const END = new Date('2026-11-01T11:00:00+09:00');

const state = vi.hoisted(() => ({
  account: null as unknown,
  target: null as unknown,
  calls: [] as unknown[],
}));

vi.mock('@/db', () => ({ getDb: () => 'db' }));
vi.mock('@/lib/request-time', () => ({
  getRequestNow: async () => new Date('2026-11-01T12:00:00+09:00'),
}));
vi.mock('@/server/auth', () => ({ getCurrentAccount: async () => state.account }));
vi.mock('./store', () => ({
  readRatingTarget: async (db: unknown, input: unknown) => {
    state.calls.push({ db, input });
    return state.target;
  },
}));

const { getRatingState } = await import('./read');

beforeEach(() => {
  state.account = { mode: 'customer', customerId: CUSTOMER_ID, userId: 'u' };
  state.target = {
    status: 'completed',
    visitResult: 'visited',
    voidedAt: null,
    endAt: END,
    score: null,
  };
  state.calls = [];
});

describe('별점 칸 상태', () => {
  it('세션 고객의 예약으로 묻고, 끝난 지 7일 안이면 open과 마감 시각, 남긴 별', async () => {
    expect(await getRatingState(RESERVATION_ID)).toEqual({
      status: 'open',
      closesAt: new Date('2026-11-08T11:00:00+09:00'),
      score: null,
    });
    expect(state.calls).toEqual([
      { db: 'db', input: { reservationId: RESERVATION_ID, customerId: CUSTOMER_ID } },
    ]);
  });

  it('로그인하지 않았거나 원장님 모드이거나 고객 계정이 없거나 번호 모양이 틀리면 묻지 않고 none', async () => {
    for (const account of [
      null,
      { mode: 'owner', customerId: CUSTOMER_ID, userId: 'u' },
      { mode: 'customer', customerId: null, userId: 'u' },
    ]) {
      state.account = account;
      expect(await getRatingState(RESERVATION_ID)).toEqual({ status: 'none' });
    }
    state.account = { mode: 'customer', customerId: CUSTOMER_ID, userId: 'u' };
    expect(await getRatingState('x')).toEqual({ status: 'none' });
    expect(state.calls).toEqual([]);
  });

  it('남의 예약이면 none', async () => {
    state.target = null;
    expect(await getRatingState(RESERVATION_ID)).toEqual({ status: 'none' });
  });
});
