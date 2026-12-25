// 알림 기록과 보내기 (X-505-1, W16, #371). 켜 둔 기기, 기기 없음(no_device), 중복, 끝난 구독, 실패 기록을 본다. 푸시와 구독 저장은 가짜로 바꾼다. 실제 중복 막기는 notify.db.test.ts가 본다.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { getDb } from '@/db';

const state = vi.hoisted(() => ({
  targets: [] as { endpoint: string }[],
  results: {} as Record<string, string>,
  sent: [] as [string, string][],
  options: [] as unknown[],
  deleted: [] as string[],
}));

vi.mock('./subscription-store', () => ({
  readPushTargets: async () => state.targets,
  deleteExpiredPushSubscription: async (_db: unknown, endpoint: string) => {
    state.deleted.push(endpoint);
  },
}));
vi.mock('./send-web-push', async (original) => ({
  ...(await original<typeof import('./send-web-push')>()),
  sendWebPush: async (target: { endpoint: string }, payload: string, options: unknown) => {
    state.sent.push([target.endpoint, payload]);
    state.options.push(options);
    if (state.results[target.endpoint] === 'stop') throw new Error('멈춤');
    return state.results[target.endpoint] ?? 'sent';
  },
}));

const { notify } = await import('./notify');

const INPUT = {
  userId: 'user-1',
  accountType: 'owner' as const,
  event: 'reservation.confirmed',
  dedupeKey: 'reservation.confirmed:owner:r-1',
  title: '새 예약이 들어왔어요',
  body: '커트 · 11/5(목) 15:00',
  url: '/owner/reservations/r-1',
};

/** insert와 update만 흉내 낸다. claimed가 false면 같은 dedupe_key가 이미 있는 것이다 */
function fakeDb(claimed = true) {
  const inserted: unknown[] = [];
  const updated: unknown[] = [];
  const db = {
    insert: () => ({
      values: (row: unknown) => {
        inserted.push(row);
        return {
          onConflictDoNothing: () => ({ returning: async () => (claimed ? [{ id: 'n-1' }] : []) }),
        };
      },
    }),
    update: () => ({
      set: (row: unknown) => {
        updated.push(row);
        return { where: async () => {} };
      },
    }),
  } as unknown as ReturnType<typeof getDb>;
  return { db, inserted, updated };
}

beforeEach(() => {
  state.targets = [{ endpoint: 'a' }, { endpoint: 'b' }];
  state.results = {};
  state.sent = [];
  state.options = [];
  state.deleted = [];
});

afterEach(() => {
  vi.useRealTimers();
});

describe('notify', () => {
  it('켜 둔 기기마다 보내고 기록을 남긴다. 내용에 알림 id와 받는 계정 종류가 들어간다', async () => {
    const { db, inserted, updated } = fakeDb();
    await notify(db, INPUT);
    expect(inserted).toEqual([
      {
        userId: 'user-1',
        accountType: 'owner',
        event: 'reservation.confirmed',
        dedupeKey: 'reservation.confirmed:owner:r-1',
        channel: 'web_push',
        payload: { title: INPUT.title, body: INPUT.body, url: INPUT.url },
        status: 'failed',
        error: expect.stringMatching(/^sending:\d{4}-/),
      },
    ]);
    expect(state.sent.map(([endpoint]) => endpoint)).toEqual(['a', 'b']);
    expect(JSON.parse(state.sent[0][1])).toEqual({
      id: 'n-1',
      title: INPUT.title,
      body: INPUT.body,
      url: INPUT.url,
      account: 'owner',
    });
    // 한 기기라도 받은 뒤에만 '보냄'으로 바꾼다
    expect(updated).toEqual([{ status: 'sent', error: null }]);
  });

  it('담긴 매물 id(itemIds)를 넘기면 알림 내용에 같이 남기고, 기기에 보내는 내용에는 넣지 않는다(#750)', async () => {
    const { db, inserted } = fakeDb();
    await notify(db, { ...INPUT, itemIds: ['slot-1', 'window-1'] });
    expect(inserted[0]).toMatchObject({
      payload: {
        title: INPUT.title,
        body: INPUT.body,
        url: INPUT.url,
        itemIds: ['slot-1', 'window-1'],
      },
    });
    expect(JSON.parse(state.sent[0][1])).not.toHaveProperty('itemIds');
  });

  it.each([
    { name: '15분 뒤', expiresAt: '2026-11-12T06:00:00.000Z', ttlSeconds: 900 },
    { name: '1초가 안 남음', expiresAt: '2026-11-12T05:45:00.900Z', ttlSeconds: 0 },
    { name: '이미 지남', expiresAt: '2026-11-12T05:44:00.000Z', ttlSeconds: 0 },
    { name: '이틀 뒤면 24시간까지만', expiresAt: '2026-11-14T05:45:00.000Z', ttlSeconds: 86_400 },
  ])(
    '푸시 서버는 소용없어지는 시각(expiresAt)까지만 들고 있고, 그 시각을 기록에 남긴다: $name',
    async ({ expiresAt, ttlSeconds }) => {
      vi.useFakeTimers({ now: new Date('2026-11-12T05:45:00.000Z'), toFake: ['Date'] });
      const { db, inserted } = fakeDb();
      await notify(db, { ...INPUT, expiresAt: new Date(expiresAt) });
      expect(state.options).toEqual([{ ttlSeconds }, { ttlSeconds }]);
      expect(inserted[0]).toMatchObject({ payload: { title: INPUT.title, expiresAt } });
      expect(JSON.parse(state.sent[0][1])).not.toHaveProperty('expiresAt');
    },
  );

  it('expiresAt이 없으면 들고 있을 시간을 따로 정하지 않는다(24시간)', async () => {
    await notify(fakeDb().db, INPUT);
    expect(state.options).toEqual([{ ttlSeconds: undefined }, { ttlSeconds: undefined }]);
  });

  it('켜 둔 기기가 없어도 알림함에 남게 no_device로 기록하고, 보내지는 않는다(NOTI-05)', async () => {
    state.targets = [];
    const { db, inserted, updated } = fakeDb();
    await notify(db, INPUT);
    expect(inserted).toEqual([
      {
        userId: 'user-1',
        accountType: 'owner',
        event: 'reservation.confirmed',
        dedupeKey: 'reservation.confirmed:owner:r-1',
        channel: 'web_push',
        payload: { title: INPUT.title, body: INPUT.body, url: INPUT.url },
        status: 'no_device',
      },
    ]);
    expect(state.sent).toEqual([]);
    expect(updated).toEqual([]);
  });

  it('같은 dedupe_key가 이미 있으면 보내지 않는다', async () => {
    const { db, updated } = fakeDb(false);
    await notify(db, INPUT);
    expect(state.sent).toEqual([]);
    expect(updated).toEqual([]);
  });

  it('끝난 구독은 지운다. 다른 기기가 받았으면 sent다', async () => {
    state.results = { a: 'expired' };
    const { db, updated } = fakeDb();
    await notify(db, INPUT);
    expect(state.deleted).toEqual(['a']);
    expect(updated).toEqual([{ status: 'sent', error: null }]);
  });

  it('보내다 멈추면 보냄으로 적지 않는다. 보내지 못함과 보내기 시작한 시각이 남는다(#1023 서-12)', async () => {
    state.results = { b: 'stop' };
    const { db, inserted, updated } = fakeDb();
    await expect(notify(db, INPUT)).rejects.toThrow('멈춤');
    expect(inserted).toEqual([
      expect.objectContaining({
        status: 'failed',
        error: expect.stringMatching(/^sending:\d{4}-/),
      }),
    ]);
    expect(updated).toEqual([]);
  });

  it('한 기기도 못 받으면 failed로 바꾸고 다시 보내지 않는다', async () => {
    state.results = { a: 'expired', b: 'failed' };
    const { db, updated } = fakeDb();
    await notify(db, INPUT);
    expect(updated).toEqual([{ status: 'failed', error: 'expired,failed' }]);
    expect(state.sent).toHaveLength(2);
  });
});
