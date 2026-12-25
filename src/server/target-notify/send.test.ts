// 대상 지정 알림(A-109)의 응답 뒤 푸시. 보내는 중으로 적은 알림만 보내고, 받으면 sent로, 한 기기도 못 받거나 오류면 failed로 바꾸며, 한 사람이 실패해도 나머지는 보낸다.
// 기댓값의 근거: notify와 같은 상태 규칙(X-505-1, #371), 12/10 계획(푸시는 응답 뒤, 동시에 TARGET_NOTIFY_PUSH_CONCURRENCY명)

import { beforeEach, describe, expect, it, vi } from 'vitest';

import { TARGET_NOTIFY_PUSH_CONCURRENCY } from '@/server/policy/target-notify';

const state = vi.hoisted(() => ({
  targets: new Map<string, { endpoint: string }[]>(),
  results: new Map<string, string[]>(),
  throws: new Set<string>(),
  sends: [] as { userId: string; message: unknown }[],
  failed: [] as [string, string][],
  marked: [] as string[],
  running: 0,
  maxRunning: 0,
}));

vi.mock('@/server/notifications/subscription-store', () => ({
  readPushTargets: async (_db: unknown, input: { userId: string; accountType: string }) => {
    if (state.throws.has(input.userId)) throw new TypeError('boom');
    return state.targets.get(`${input.accountType}:${input.userId}`) ?? [];
  },
}));
vi.mock('@/server/notifications/notify', () => ({
  sendToDevices: async (_db: unknown, targets: { endpoint: string }[], message: { id: string }) => {
    state.running += 1;
    state.maxRunning = Math.max(state.maxRunning, state.running);
    await new Promise((resolve) => setTimeout(resolve, 1));
    state.running -= 1;
    const userId = targets[0].endpoint;
    state.sends.push({ userId, message });
    return state.results.get(userId) ?? ['sent'];
  },
}));
vi.mock('@/server/notifications/push-sending-store', () => ({
  markPushSent: async (_db: unknown, id: string) => {
    state.marked.push(id);
  },
}));
vi.mock('./store', () => ({
  markTargetNotificationFailed: async (_db: unknown, id: string, error: string) => {
    state.failed.push([id, error]);
  },
}));

const { pushTargetNotifications } = await import('./send');

const MESSAGE = { title: '제목', body: '본문', url: '/home' };

function row(userId: string, status: 'sending' | 'no_device' = 'sending') {
  return { id: `n-${userId}`, userId, status };
}

beforeEach(() => {
  state.targets = new Map();
  state.results = new Map();
  state.throws = new Set();
  state.sends = [];
  state.failed = [];
  state.marked = [];
  state.running = 0;
  state.maxRunning = 0;
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

describe('응답 뒤 푸시', () => {
  it('보내는 중으로 적은 알림만, 그 계정 종류의 기기로 보낸다', async () => {
    state.targets.set('customer:a', [{ endpoint: 'a' }]);
    state.targets.set('customer:b', [{ endpoint: 'b' }]);
    state.targets.set('owner:c', [{ endpoint: 'c' }]);
    const summary = await pushTargetNotifications({} as never, {
      audience: 'customer',
      rows: [row('a'), row('b', 'no_device'), row('c')],
      message: MESSAGE,
    });
    expect(state.sends).toEqual([
      { userId: 'a', message: { id: 'n-a', ...MESSAGE, accountType: 'customer' } },
    ]);
    // c는 고객 기기가 없어서(원장님 기기만) 못 받았다
    expect(state.failed).toEqual([['n-c', 'no_device']]);
    // 받은 것을 확인한 알림만 보냄으로 바꾼다(#1023 서-12)
    expect(state.marked).toEqual(['n-a']);
    expect(summary).toEqual({ sent: 1, failed: 1 });
  });

  it('한 기기도 받지 못하면 결과를 적어 failed로 바꾸고, 오류가 나도 나머지는 보낸다', async () => {
    for (const id of ['a', 'b', 'c']) state.targets.set(`customer:${id}`, [{ endpoint: id }]);
    state.results.set('a', ['expired', 'failed']);
    state.throws.add('b');
    const summary = await pushTargetNotifications({} as never, {
      audience: 'customer',
      rows: [row('a'), row('b'), row('c')],
      message: MESSAGE,
    });
    expect(state.failed).toEqual([
      ['n-b', 'error'],
      ['n-a', 'expired,failed'],
    ]);
    expect(state.sends.map((s) => s.userId).sort()).toEqual(['a', 'c']);
    expect(state.marked).toEqual(['n-c']);
    expect(summary).toEqual({ sent: 1, failed: 2 });
  });

  it(`동시에 ${TARGET_NOTIFY_PUSH_CONCURRENCY}명씩 보낸다`, async () => {
    const ids = Array.from({ length: TARGET_NOTIFY_PUSH_CONCURRENCY * 2 + 3 }, (_, i) => `u${i}`);
    for (const id of ids) state.targets.set(`customer:${id}`, [{ endpoint: id }]);
    const summary = await pushTargetNotifications({} as never, {
      audience: 'customer',
      rows: ids.map((id) => row(id)),
      message: MESSAGE,
    });
    expect(state.maxRunning).toBe(TARGET_NOTIFY_PUSH_CONCURRENCY);
    expect(summary).toEqual({ sent: ids.length, failed: 0 });
  });
});
