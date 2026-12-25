// 진행 중으로 남은 고객 취소 정리 (W14, #222). 고르는 기준과 결과 세기, 한 건이 실패해도 계속하는지 본다.
// 같이 도는 예약 무효 정리(A-108)와 옵션 환불 정리(S-111 ②)는 개수만 더하는지 본다
// (무효 정리 자체는 void-flow.test.ts, 옵션 환불 정리는 option-refund-flow.test.ts).

import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import type { getDb } from '@/db';

const state = vi.hoisted(() => ({
  stale: [] as { reservationId: string }[],
  reads: [] as unknown[],
  counts: [] as unknown[],
  settled: [] as string[],
  results: {} as Record<string, string | Error>,
  voids: { checked: 0, finished: 0, cleared: 0, left: 0 },
  options: { checked: 0, finished: 0, left: 0 },
}));

vi.mock('@/server/policy', () => ({
  ORDER_SWEEP_BATCH: 20,
  PAYMENTS_SWEEP_MINUTES: 10,
  STALE_CANCEL_MINUTES: 5,
}));
vi.mock('./refund-store', () => ({
  CANCEL_REFUND_REASONS: ['customer_cancel', 'agreed_cancel', 'owner_fault'],
  readStaleCancels: async (_db: unknown, input: unknown) => {
    state.reads.push(input);
    const { limit, offset = 0 } = input as { limit: number; offset?: number };
    return state.stale.slice(offset, offset + limit);
  },
}));
// 쌓인 수만 가짜로 주고, 이번에 볼 차례는 진짜 규칙(sweep-turn.ts)으로 정한다
vi.mock('./sweep-turn-store', () => ({
  countStaleRefunds: async (_db: unknown, input: unknown) => {
    state.counts.push(input);
    return state.stale.length;
  },
}));
vi.mock('./void-flow', () => ({ sweepStaleVoids: async () => state.voids }));
vi.mock('./option-refund-flow', () => ({ sweepStaleOptionRefunds: async () => state.options }));
vi.mock('./finish-cancel', () => ({
  settleRequestedCancel: async (_db: unknown, request: { reservationId: string }) => {
    state.settled.push(request.reservationId);
    const result = state.results[request.reservationId];
    if (result instanceof Error) throw result;
    return result;
  },
}));

const { sweepStaleCancels } = await import('./sweep-cancels');

const db = {} as ReturnType<typeof getDb>;
const NOW = new Date('2026-11-04T00:20:00.000Z');

beforeEach(() => {
  state.stale = [];
  state.reads = [];
  state.counts = [];
  state.settled = [];
  state.results = {};
  state.voids = { checked: 0, finished: 0, cleared: 0, left: 0 };
  state.options = { checked: 0, finished: 0, left: 0 };
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
});

it('5분 넘은 진행 중 취소를 20건까지 읽는다', async () => {
  expect(await sweepStaleCancels(db, NOW)).toEqual({
    checked: 0,
    finished: 0,
    cleared: 0,
    left: 0,
  });
  expect(state.reads).toEqual([
    { requestedBefore: new Date('2026-11-04T00:15:00.000Z'), limit: 20, offset: 0 },
  ]);
  expect(state.counts).toEqual([
    {
      reasons: ['customer_cancel', 'agreed_cancel', 'owner_fault'],
      requestedBefore: new Date('2026-11-04T00:15:00.000Z'),
    },
  ]);
});

it('못 끝내는 취소가 20건 쌓여도 그 뒤의 취소는 다음 실행이 끝낸다(#1023 서-6)', async () => {
  const stuck = Array.from({ length: 20 }, (_, index) => `stuck-${index + 1}`);
  state.stale = [...stuck, 'new'].map((reservationId) => ({ reservationId }));
  state.results = { ...Object.fromEntries(stuck.map((id) => [id, 'left'])), new: 'finished' };
  await sweepStaleCancels(db, NOW);
  await sweepStaleCancels(db, new Date(NOW.getTime() + 10 * 60 * 1000));
  expect(state.settled).toContain('new');
  // 오래된 것도 계속 본다
  expect(state.settled).toEqual(expect.arrayContaining(stuck));
  expect(state.settled).toHaveLength(40);
});

it('결과를 세고, 한 건이 실패해도 나머지를 계속한다', async () => {
  state.stale = ['a', 'b', 'c', 'd'].map((reservationId) => ({ reservationId }));
  state.results = { a: 'finished', b: new Error('연결 끊김'), c: 'cleared', d: 'left' };
  expect(await sweepStaleCancels(db, NOW)).toEqual({
    checked: 4,
    finished: 1,
    cleared: 1,
    left: 2,
  });
  expect(console.error).toHaveBeenCalledTimes(1);
});

it('진행 중 무효 정리(A-108)의 개수를 더한다', async () => {
  state.stale = [{ reservationId: 'a' }];
  state.results = { a: 'finished' };
  state.voids = { checked: 3, finished: 1, cleared: 1, left: 1 };
  expect(await sweepStaleCancels(db, NOW)).toEqual({
    checked: 4,
    finished: 2,
    cleared: 1,
    left: 1,
  });
});

it('진행 중 옵션 환불 정리(S-111 ②)의 개수를 더한다(지우는 것이 없어 cleared는 그대로)', async () => {
  state.stale = [{ reservationId: 'a' }];
  state.results = { a: 'cleared' };
  state.voids = { checked: 1, finished: 1, cleared: 0, left: 0 };
  state.options = { checked: 5, finished: 3, left: 2 };
  expect(await sweepStaleCancels(db, NOW)).toEqual({
    checked: 7,
    finished: 4,
    cleared: 1,
    left: 2,
  });
});
