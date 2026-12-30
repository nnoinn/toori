// 차례를 기다리는 푸시 보내기 (NOTI-23, #1023 서-18). 사람 수로 자르지 않고 모두 보내는지, 시간이 다 되면 남기고 멈추는지,
// 한 사람이 실패해도 나머지를 보내는지, 광고성은 밤에 보내지 않는지, 때가 지난 예약 리마인드는 보내지 않는지(NOTI-32) 본다. DB와 푸시는 가짜다.
// 꺼내기·저장은 push-queue-store.db.test.ts, 동시에 꺼내기는 push-queue-concurrency.db.test.ts가 실제 DB로 본다.
// 기댓값의 근거: 기술 가이드 7장 '알림은 받을 사람 모두에게', PUSH_QUIET_HOURS(밤 9시~아침 8시)

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { PUSH_QUEUE_BATCH } from '@/server/policy/notifications';

type Row = { id: string; userId: string; accountType: string; payload: Record<string, unknown> };

const state = vi.hoisted(() => ({
  waiting: [] as unknown[],
  noDevice: new Set<string>(),
  results: new Map<string, string[]>(),
  throws: new Set<string>(),
  sent: [] as { id: string; title: string; url: string; account: string; expiresAt?: Date }[],
  outcomes: [] as { id: string; result: string }[],
  claims: [] as { now: Date; limit: number; ads: boolean; expiringOnly?: boolean }[],
  closed: [] as Date[],
  running: 0,
  maxRunning: 0,
  onClaim: null as null | (() => void),
}));

const isAdRow = (row: unknown) => (row as Row).payload.ad === true;
const isExpiringRow = (row: unknown) => (row as Row).payload.expiresAt !== undefined;

vi.mock('./push-queue-store', () => ({
  claimQueuedPushes: async (
    _db: unknown,
    input: { now: Date; limit: number; ads: boolean; expiringOnly?: boolean },
  ): Promise<unknown[]> => {
    state.claims.push(input);
    state.onClaim?.();
    const picked = state.waiting
      .filter((row) => (input.ads || !isAdRow(row)) && (!input.expiringOnly || isExpiringRow(row)))
      .slice(0, input.limit);
    state.waiting = state.waiting.filter((row) => !picked.includes(row));
    return picked;
  },
  closeQuietPushes: async (_db: unknown, now: Date) => {
    state.closed.push(now);
    const ads = state.waiting.filter(isAdRow);
    state.waiting = state.waiting.filter((row) => !isAdRow(row));
    return ads.length;
  },
  countQueuedPushes: async (_db: unknown, _now: Date, options: { expiringOnly?: boolean }) =>
    state.waiting.filter((row) => !options.expiringOnly || isExpiringRow(row)).length,
  markPushOutcomes: async (_db: unknown, outcomes: { id: string; result: string }[]) => {
    state.outcomes.push(...outcomes);
  },
}));
vi.mock('./subscription-store', () => ({
  pushTargetKey: (row: { userId: string; accountType: string }) =>
    `${row.accountType}:${row.userId}`,
  readPushTargetsOf: async (_db: unknown, rows: Row[]) =>
    new Map(
      rows
        .filter((row) => !state.noDevice.has(row.userId))
        .map((row) => [`${row.accountType}:${row.userId}`, [{ endpoint: row.userId }]]),
    ),
}));
vi.mock('./digest', async () => {
  const { utcToKst } = await import('@/lib/time');
  return {
    isQuietHour: (now: Date) => {
      const { hour } = utcToKst(now);
      return hour >= 21 || hour < 8;
    },
  };
});
vi.mock('./notify', () => ({
  sendToDevices: async (
    _db: unknown,
    _targets: unknown,
    message: { id: string; title: string; url: string; accountType: string; expiresAt?: Date },
  ) => {
    state.running += 1;
    state.maxRunning = Math.max(state.maxRunning, state.running);
    await new Promise((resolve) => setTimeout(resolve, 1));
    state.running -= 1;
    if (state.throws.has(message.id)) throw new TypeError('boom');
    const { id, title, url, accountType, expiresAt } = message;
    state.sent.push({ id, title, url, account: accountType, expiresAt });
    return state.results.get(id) ?? ['sent'];
  },
}));

const { drainPushQueue } = await import('./push-queue');

const db = 'db' as unknown as Parameters<typeof drainPushQueue>[0];
// 한국 시간 12/25 14:00(낮), 20:59:59.950(밤 바로 전), 21:00(밤 시작)
const DAY = new Date('2026-12-25T05:00:00Z');
const NEARLY_NIGHT = new Date('2026-12-25T11:59:59.950Z');
const NIGHT = new Date('2026-12-25T12:00:00Z');
const always = { hasTime: () => true };

function rows(count: number, payload: Record<string, unknown> = {}, prefix = 'n'): Row[] {
  return Array.from({ length: count }, (_, i) => ({
    id: `${prefix}-${i}`,
    userId: `${prefix}-user-${i}`,
    accountType: 'customer',
    payload: { title: `제목 ${i}`, body: '본문', url: '/home', ...payload },
  }));
}

beforeEach(() => {
  state.waiting = [];
  state.noDevice = new Set();
  state.results = new Map();
  state.throws = new Set();
  state.sent = [];
  state.outcomes = [];
  state.claims = [];
  state.closed = [];
  state.maxRunning = 0;
  state.onClaim = null;
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('차례를 기다리는 푸시 보내기', () => {
  it(`${PUSH_QUEUE_BATCH}명씩 동시에, 기다리는 사람이 없을 때까지 모두 보낸다`, async () => {
    const all = rows(PUSH_QUEUE_BATCH * 3 + 1);
    state.waiting = [...all];
    expect(await drainPushQueue(db, DAY, always)).toEqual({
      sent: all.length,
      failed: 0,
      quiet: 0,
      left: 0,
    });
    expect(state.sent.map((push) => push.id)).toEqual(all.map((row) => row.id));
    expect(state.outcomes).toEqual(all.map((row) => ({ id: row.id, result: 'sent' })));
    expect(state.maxRunning).toBe(PUSH_QUEUE_BATCH);
    expect(state.claims.every((claim) => claim.limit === PUSH_QUEUE_BATCH)).toBe(true);
  });

  it('시간이 다 되면 새로 꺼내지 않고 남은 사람 수를 돌려준다. 다시 부르면 남은 사람에게 이어서 보낸다', async () => {
    const all = rows(PUSH_QUEUE_BATCH * 2 + 30);
    state.waiting = [...all];
    let turns = 0;
    const once = { hasTime: () => (turns += 1) <= 1 };
    expect(await drainPushQueue(db, DAY, once)).toEqual({
      sent: PUSH_QUEUE_BATCH,
      failed: 0,
      quiet: 0,
      left: PUSH_QUEUE_BATCH + 30,
    });
    expect(await drainPushQueue(db, DAY, always)).toMatchObject({
      sent: PUSH_QUEUE_BATCH + 30,
      left: 0,
    });
    expect(state.sent.map((push) => push.id)).toEqual(all.map((row) => row.id));
  });

  it('시간이 처음부터 없으면 아무도 꺼내지 않는다', async () => {
    state.waiting = rows(3);
    expect(await drainPushQueue(db, DAY, { hasTime: () => false })).toEqual({
      sent: 0,
      failed: 0,
      quiet: 0,
      left: 3,
    });
    expect(state.claims).toEqual([]);
  });

  it('한 사람이 실패해도 나머지는 보내고, 받지 못한 까닭을 사람마다 적는다', async () => {
    state.waiting = rows(5);
    state.results.set('n-0', ['expired', 'failed']);
    state.results.set('n-1', ['expired', 'sent']);
    state.throws.add('n-2');
    state.noDevice.add('n-user-3');
    expect(await drainPushQueue(db, DAY, always)).toEqual({
      sent: 2,
      failed: 3,
      quiet: 0,
      left: 0,
    });
    expect(state.outcomes).toEqual([
      { id: 'n-0', result: 'expired,failed' },
      { id: 'n-1', result: 'sent' },
      { id: 'n-2', result: 'error' },
      { id: 'n-3', result: 'no_device' },
      { id: 'n-4', result: 'sent' },
    ]);
  });

  it('그 계정 종류의 기기로 그 알림의 내용을 보낸다. 쓸모가 끝나는 시각이 있으면 같이 넘긴다', async () => {
    const [customer] = rows(1, { expiresAt: '2026-12-25T06:00:00.000Z' });
    const owner = { ...rows(1, { url: '/owner' }, 'o')[0], accountType: 'owner' };
    state.waiting = [customer, owner];
    await drainPushQueue(db, DAY, always);
    expect(state.sent).toEqual([
      {
        id: 'n-0',
        title: '제목 0',
        url: '/home',
        account: 'customer',
        expiresAt: new Date('2026-12-25T06:00:00Z'),
      },
      { id: 'o-0', title: '제목 0', url: '/owner', account: 'owner', expiresAt: undefined },
    ]);
  });

  it('기다리는 사이에 때가 지난 알림은 보내지 않고 까닭을 적는다. 때와 같은 시각부터 지난 것이다', async () => {
    const until = (at: Date) => ({ expiresAt: at.toISOString() });
    state.waiting = [
      ...rows(1, until(new Date(DAY.getTime() - 60_000)), 'past'),
      ...rows(1, until(DAY), 'now'),
      ...rows(1, until(new Date(DAY.getTime() + 60_000)), 'later'),
    ];
    vi.spyOn(performance, 'now').mockReturnValue(0);
    expect(await drainPushQueue(db, DAY, always)).toEqual({
      sent: 1,
      failed: 2,
      quiet: 0,
      left: 0,
    });
    expect(state.sent.map((push) => push.id)).toEqual(['later-0']);
    expect(state.outcomes).toEqual([
      { id: 'past-0', result: 'too_late' },
      { id: 'now-0', result: 'too_late' },
      { id: 'later-0', result: 'sent' },
    ]);
  });

  it('때가 있는 알림만 보내라고 하면 다른 푸시는 꺼내지도, 남은 수에 세지도 않는다', async () => {
    const expiring = { expiresAt: new Date(DAY.getTime() + 60_000).toISOString() };
    state.waiting = [...rows(5), ...rows(PUSH_QUEUE_BATCH + 2, expiring, 'soon')];
    let turns = 0;
    const once = { hasTime: () => (turns += 1) <= 1, expiringOnly: true };
    expect(await drainPushQueue(db, DAY, once)).toEqual({
      sent: PUSH_QUEUE_BATCH,
      failed: 0,
      quiet: 0,
      left: 2,
    });
    expect(await drainPushQueue(db, DAY, { ...always, expiringOnly: true })).toMatchObject({
      sent: 2,
      left: 0,
    });
    expect(state.sent.every((push) => push.id.startsWith('soon-'))).toBe(true);
    expect(state.waiting).toHaveLength(5);
  });

  it('때가 있는 알림만 보낼 때는 밤이어도 보내고, 광고성 푸시를 끝내는 일은 하지 않는다', async () => {
    const expiring = { expiresAt: new Date(NIGHT.getTime() + 60_000).toISOString() };
    state.waiting = [...rows(3, { ad: true }, 'ad'), ...rows(1, expiring, 'soon')];
    expect(await drainPushQueue(db, NIGHT, { ...always, expiringOnly: true })).toEqual({
      sent: 1,
      failed: 0,
      quiet: 0,
      left: 0,
    });
    expect(state.closed).toEqual([]);
    expect(state.waiting).toHaveLength(3);
  });

  it('밤 9시가 지나면 광고성 푸시는 보내지 않고 끝내고, 나머지는 보낸다', async () => {
    state.waiting = [...rows(4, { ad: true }, 'ad'), ...rows(2)];
    expect(await drainPushQueue(db, NIGHT, always)).toEqual({
      sent: 2,
      failed: 0,
      quiet: 4,
      left: 0,
    });
    expect(state.sent.map((push) => push.id)).toEqual(['n-0', 'n-1']);
    expect(state.claims.every((claim) => !claim.ads)).toBe(true);
    expect(state.closed).toHaveLength(1);
  });

  it('보내는 사이에 밤 9시가 되면 남은 광고성 푸시부터 보내지 않는다', async () => {
    state.waiting = rows(PUSH_QUEUE_BATCH + 7, { ad: true }, 'ad');
    const clock = vi.spyOn(performance, 'now').mockReturnValue(0);
    // 처음 꺼낸 뒤 0.05초가 지나 밤 9시가 된다
    state.onClaim = () => clock.mockReturnValue(50);
    expect(await drainPushQueue(db, NEARLY_NIGHT, always)).toEqual({
      sent: PUSH_QUEUE_BATCH,
      failed: 0,
      quiet: 7,
      left: 0,
    });
    expect(state.closed).toEqual([NIGHT]);
  });

  it('시간이 다 됐어도 밤이면 남은 광고성 푸시는 끝낸다. 다음 날 아침에 뒤늦게 가지 않는다', async () => {
    state.waiting = [...rows(3, { ad: true }, 'ad'), ...rows(2)];
    expect(await drainPushQueue(db, NIGHT, { hasTime: () => false })).toEqual({
      sent: 0,
      failed: 0,
      quiet: 3,
      left: 2,
    });
  });
});
