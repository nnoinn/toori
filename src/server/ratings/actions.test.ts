// 이용 만족도 별점 남기기·고치기 (C-508, #691, 12/2 고치기). 권한, 입력 검사, 세션 고객의 예약만, 상태별 실패, 7일 안 고치기를 본다.
// DB는 가짜로 바꿔서 DB 없이 돈다. 남의 예약·한 줄에 고치기는 store.db.test.ts가 실제 DB로 본다.

import { beforeEach, describe, expect, it, vi } from 'vitest';

import { fail, ok } from '@/lib/result';

const CUSTOMER_ID = '5e6f7a8b-9c0d-4e1f-9a2b-3c4d5e6f7a8b';
const RESERVATION_ID = '4d5e6f7a-8b9c-4d0e-8f1a-2b3c4d5e6f7a';
const END = new Date('2026-11-01T11:00:00+09:00');
const CREATED_AT = new Date('2026-11-01T12:00:00+09:00');

const state = vi.hoisted(() => ({
  auth: null as unknown,
  now: new Date(0),
  target: null as unknown,
  saved: null as unknown,
  calls: [] as [string, unknown][],
}));

vi.mock('@/db', () => ({ getDb: () => 'db' }));
vi.mock('@/lib/request-time', () => ({ getRequestNow: async () => state.now }));
vi.mock('@/server/auth', () => ({ requireCustomer: async () => state.auth }));
vi.mock('./store', () => ({
  readRatingTarget: async (db: unknown, input: unknown) => {
    state.calls.push(['read', { db, input }]);
    return state.target;
  },
  upsertRating: async (db: unknown, input: unknown) => {
    state.calls.push(['upsert', { db, input }]);
    return state.saved;
  },
}));

const { submitRating } = await import('./actions');

const INPUT = { reservationId: RESERVATION_ID, score: 4 };

beforeEach(() => {
  state.auth = ok({ userId: 'u', customerId: CUSTOMER_ID });
  state.now = new Date(END.getTime() + 60_000);
  state.target = {
    status: 'completed',
    visitResult: 'visited',
    voidedAt: null,
    endAt: END,
    score: null,
  };
  state.saved = { score: 4, createdAt: CREATED_AT };
  state.calls = [];
});

describe('별점 남기기', () => {
  it('고객 로그인이 아니면 그 실패를 그대로 돌려주고 DB를 부르지 않는다', async () => {
    state.auth = fail('UNAUTHENTICATED', '로그인해 주세요');
    expect(await submitRating(INPUT)).toEqual({
      ok: false,
      error: { code: 'UNAUTHENTICATED', message: '로그인해 주세요' },
    });
    expect(state.calls).toEqual([]);
  });

  it('별점이 1~5 정수가 아니거나 예약 번호 모양이 틀리면 DB를 부르지 않는다', async () => {
    expect(await submitRating({ ...INPUT, score: 6 })).toEqual({
      ok: false,
      error: { code: 'INVALID_SCORE', message: '별을 1~5개 중에서 골라 주세요' },
    });
    expect(await submitRating({ ...INPUT, reservationId: 'x' })).toMatchObject({
      ok: false,
      error: { code: 'RESERVATION_NOT_FOUND' },
    });
    expect(state.calls).toEqual([]);
  });

  it('세션 고객의 예약으로 확인하고 별점을 저장한다', async () => {
    expect(await submitRating(INPUT)).toEqual({
      ok: true,
      data: { score: 4, createdAt: CREATED_AT },
    });
    expect(state.calls).toEqual([
      ['read', { db: 'db', input: { reservationId: RESERVATION_ID, customerId: CUSTOMER_ID } }],
      ['upsert', { db: 'db', input: { reservationId: RESERVATION_ID, score: 4 } }],
    ]);
  });

  it('7일 안이면 이미 남긴 별점도 새 점수로 고친다(같은 별을 다시 눌러도 된다)', async () => {
    state.target = { ...(state.target as object), score: 2 };
    state.saved = { score: 4, createdAt: CREATED_AT };
    expect(await submitRating(INPUT)).toEqual({
      ok: true,
      data: { score: 4, createdAt: CREATED_AT },
    });
    state.target = { ...(state.target as object), score: 4 };
    expect(await submitRating(INPUT)).toMatchObject({ ok: true });
    expect(state.calls.filter(([name]) => name === 'upsert')).toEqual([
      ['upsert', { db: 'db', input: { reservationId: RESERVATION_ID, score: 4 } }],
      ['upsert', { db: 'db', input: { reservationId: RESERVATION_ID, score: 4 } }],
    ]);
  });

  it('남의 예약이거나 없는 예약, 남기거나 고칠 수 없는 상태면 실패를 돌려주고 저장하지 않는다', async () => {
    state.target = null;
    expect(await submitRating(INPUT)).toMatchObject({
      error: { code: 'RESERVATION_NOT_FOUND' },
    });
    const cases: [Record<string, unknown>, Date, string][] = [
      [{}, new Date(END.getTime() - 1), 'NOT_ENDED'],
      [{}, new Date(END.getTime() + 7 * 24 * 60 * 60 * 1000), 'RATING_CLOSED'],
      [{ score: 3 }, new Date(END.getTime() + 7 * 24 * 60 * 60 * 1000), 'RATING_CLOSED'],
      [{ status: 'cancelled', visitResult: null }, state.now, 'NOT_RATABLE'],
      [{ voidedAt: END }, state.now, 'NOT_RATABLE'],
      [{ visitResult: 'no_show' }, state.now, 'NOT_RATABLE'],
      [{ visitResult: 'no_show', score: 5 }, state.now, 'NOT_RATABLE'],
    ];
    for (const [extra, now, code] of cases) {
      state.target = {
        status: 'completed',
        visitResult: 'visited',
        voidedAt: null,
        endAt: END,
        score: null,
        ...extra,
      };
      state.now = now;
      expect(await submitRating(INPUT)).toMatchObject({ ok: false, error: { code } });
    }
    expect(state.calls.some(([name]) => name === 'upsert')).toBe(false);
  });
});
