// 예약 리마인드 보내기 (C-602, W17 ①, NOTI-32). 예약 읽기와 알림함에 넣기·푸시 보내기는 가짜로 바꾼다.
// 어떤 예약을 고르는지는 reminder-store.db.test.ts, 알림함과 푸시까지 이어지는지는 reminders.db.test.ts가 실제 DB로 본다.
// 기댓값의 근거: 기술 가이드 7장 '알림은 받을 사람 모두에게'(수로 자르지 않고, 다 못 보내면 다음 차례가 이어서 보낸다)

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { getDb } from '@/db';
import { NOTIFICATION_SAVE_CHUNK } from '@/server/policy/notifications';

import type { QueueItem } from './push-queue-store';
import type { DueReminder } from './reminder-store';

const state = vi.hoisted(() => ({
  due: {} as Record<number, DueReminder[]>,
  reads: [] as Record<string, unknown>[],
  /** 알림함에 넣은 묶음 */
  queued: [] as { accountType: string; event: string; ad: boolean; items: QueueItem[] }[],
  /** 넣지 못하는 예약. 이 예약이 든 묶음이 통째로 실패한다 */
  failFor: null as string | null,
  push: { sent: 0, failed: 0, quiet: 0, left: 0 },
  drains: [] as { now: Date; hasTime: () => boolean; expiringOnly?: boolean; queued: number }[],
}));

vi.mock('./reminder-store', async (original) => ({
  ...(await original<typeof import('./reminder-store')>()),
  readDueReminders: async (_db: unknown, input: { minutes: number }) => {
    state.reads.push(input);
    return state.due[input.minutes] ?? [];
  },
}));
vi.mock('./push-queue-store', () => ({
  queueNotifications: async (_db: unknown, input: (typeof state.queued)[number]) => {
    if (input.items.some((item) => item.userId === state.failFor)) throw new TypeError('db down');
    state.queued.push(input);
  },
}));
vi.mock('./push-queue', () => ({
  drainPushQueue: async (
    _db: unknown,
    now: Date,
    options: { hasTime: () => boolean; expiringOnly?: boolean },
  ) => {
    state.drains.push({ now, ...options, queued: state.queued.length });
    return state.push;
  },
}));

const { reminderMessage, sendDueReminders } = await import('./reminders');

const db = {} as ReturnType<typeof getDb>;
const NOW = new Date('2026-11-12T04:00:00.000Z');
// 한국 시간 11/12(목) 15:00
const START = new Date('2026-11-12T06:00:00.000Z');

function reminder(id: string): DueReminder {
  return {
    reservationId: id,
    customerUserId: `user-${id}`,
    shopName: '투리 미용실',
    startAt: START,
  };
}

function many(count: number): DueReminder[] {
  return Array.from({ length: count }, (_, i) => reminder(`r${i}`));
}

beforeEach(() => {
  state.due = {};
  state.reads = [];
  state.queued = [];
  state.failFor = null;
  state.push = { sent: 0, failed: 0, quiet: 0, left: 0 };
  state.drains = [];
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('reminderMessage', () => {
  it('2시간 전은 날짜와 시각, 15분 전은 시각만 쓴다', () => {
    expect(reminderMessage(120, reminder('r'))).toEqual({
      title: '예약 2시간 전이에요',
      body: '투리 미용실 · 11/12(목) 15:00',
    });
    expect(reminderMessage(15, reminder('r'))).toEqual({
      title: '예약 15분 전이에요',
      body: '투리 미용실 · 15:00 시작',
    });
  });
});

describe('sendDueReminders', () => {
  it('때가 가까운 15분 전부터 보고, 다음 리마인드 때까지만 고른다. 읽는 수에 제한이 없다', async () => {
    await sendDueReminders(db, NOW);
    expect(state.reads).toEqual([
      { minutes: 15, nextMinutes: 0, now: NOW, missedUntil: null },
      { minutes: 120, nextMinutes: 15, now: NOW, missedUntil: null },
    ]);
  });

  it('전체 점검(A-117)으로 쉰 마지막 시각을 두 리마인드 모두에 넘긴다', async () => {
    const missedUntil = new Date(NOW.getTime() - 10 * 60_000);
    await sendDueReminders(db, NOW, { missedUntil });
    expect(state.reads).toMatchObject([
      { minutes: 15, missedUntil },
      { minutes: 120, missedUntil },
    ]);
  });

  it('고객에게 예약 상세 주소로 보내고, 리마인드마다 따로 한 번만 가게 키를 나눈다. 광고성이 아니다', async () => {
    state.due = { 120: [reminder('a')], 15: [reminder('b')] };
    expect(await sendDueReminders(db, NOW)).toMatchObject({ due: 2, failed: 0, left: 0 });
    expect(state.queued).toEqual([
      {
        accountType: 'customer',
        event: 'reservation.reminder',
        ad: false,
        items: [
          {
            userId: 'user-b',
            dedupeKey: 'reservation.reminder:15m:customer:b',
            title: '예약 15분 전이에요',
            body: '투리 미용실 · 15:00 시작',
            url: '/reservations/b',
            expiresAt: START,
          },
          {
            userId: 'user-a',
            dedupeKey: 'reservation.reminder:120m:customer:a',
            title: '예약 2시간 전이에요',
            body: '투리 미용실 · 11/12(목) 15:00',
            url: '/reservations/a',
            expiresAt: new Date('2026-11-12T05:45:00.000Z'),
          },
        ],
      },
    ]);
  });

  it('폰이 꺼져 있어도 2시간 전 리마인드는 15분 전까지만, 15분 전 리마인드는 예약 시작까지만 기다린다(#1023 서-10)', async () => {
    state.due = { 120: [reminder('a')], 15: [reminder('b')] };
    await sendDueReminders(db, NOW);
    const minutesBeforeStart = new Map(
      state.queued[0].items.map(({ userId, expiresAt }) => [
        userId,
        (START.getTime() - expiresAt!.getTime()) / 60_000,
      ]),
    );
    expect(minutesBeforeStart).toEqual(
      new Map([
        ['user-a', 15],
        ['user-b', 0],
      ]),
    );
  });

  it(`보낼 예약이 많아도 ${NOTIFICATION_SAVE_CHUNK}건씩 나눠 모두 넣은 뒤에 푸시를 보낸다. 다른 푸시가 밀려 있어도 리마인드만 꺼낸다`, async () => {
    const all = many(NOTIFICATION_SAVE_CHUNK * 2 + 1);
    state.due = { 120: all };
    state.push = { sent: 7, failed: 2, quiet: 0, left: 3 };
    const hasTime = () => true;
    expect(await sendDueReminders(db, NOW, { hasTime })).toEqual({
      due: all.length,
      failed: 0,
      left: 0,
      pushSent: 7,
      pushFailed: 2,
      pushLeft: 3,
    });
    expect(state.queued.map(({ items }) => items.length)).toEqual([
      NOTIFICATION_SAVE_CHUNK,
      NOTIFICATION_SAVE_CHUNK,
      1,
    ]);
    expect(state.queued.flatMap(({ items }) => items.map((item) => item.userId))).toEqual(
      all.map((due) => due.customerUserId),
    );
    expect(state.drains).toEqual([{ now: NOW, hasTime, expiringOnly: true, queued: 3 }]);
  });

  it('한 묶음을 넣지 못해도 나머지 묶음은 넣고 푸시도 보낸다. 넣지 못한 수를 센다', async () => {
    state.due = { 120: many(NOTIFICATION_SAVE_CHUNK + 4) };
    state.failFor = 'user-r3';
    expect(await sendDueReminders(db, NOW)).toMatchObject({
      due: NOTIFICATION_SAVE_CHUNK + 4,
      failed: NOTIFICATION_SAVE_CHUNK,
      left: 0,
    });
    expect(state.queued.map(({ items }) => items.length)).toEqual([4]);
    expect(state.drains).toHaveLength(1);
    expect(console.error).toHaveBeenCalledWith(
      '[notify] 리마인드를 알림함에 넣지 못함:',
      'TypeError',
    );
  });

  it('시간이 다 되면 넣던 묶음까지만 넣고, 남은 수를 돌려준다', async () => {
    state.due = { 120: many(NOTIFICATION_SAVE_CHUNK * 2 + 1) };
    let turns = 0;
    expect(await sendDueReminders(db, NOW, { hasTime: () => (turns += 1) <= 1 })).toMatchObject({
      due: NOTIFICATION_SAVE_CHUNK * 2 + 1,
      failed: 0,
      left: NOTIFICATION_SAVE_CHUNK + 1,
    });
    expect(state.queued).toHaveLength(1);
  });

  it('새로 보낼 리마인드가 없어도 앞 차례가 남긴 푸시는 이어서 보낸다', async () => {
    state.push = { sent: 5, failed: 0, quiet: 0, left: 0 };
    expect(await sendDueReminders(db, NOW)).toMatchObject({ due: 0, pushSent: 5 });
    expect(state.queued).toEqual([]);
    expect(state.drains).toHaveLength(1);
  });
});
