// 조건 알림 보내기 (C-604 ②, #750 3장). 매물·손님 읽기, 보낸 키 읽기, 신규 고객 이력, notify는 가짜로 바꾼다.
// 어떤 매물과 손님을 읽는지는 condition-alert-store.db.test.ts가, 맞추기와 문구는 condition-alert-rules.test.ts가 본다.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { getDb } from '@/db';

import type { AlertCondition } from './alert-condition-rules';
import type { AlertItem } from './condition-alert-rules';
import type { AlertTarget } from './condition-alert-store';

const state = vi.hoisted(() => ({
  items: [] as AlertItem[],
  targets: [] as AlertTarget[],
  itemReads: [] as Record<string, unknown>[],
  targetReads: 0,
  sentKeys: new Set<string>(),
  keyReads: [] as string[][],
  visited: new Set<string>(),
  visitedReads: [] as { customerId: string; shopIds: string[] }[],
  sent: [] as Record<string, unknown>[],
  failFor: null as string | null,
  afterCallbacks: [] as (() => Promise<void>)[],
  itemReadError: null as Error | null,
  morningItems: new Map<string, string[]>(),
  morningReads: [] as { userIds: string[]; itemIds: string[]; since: Date }[],
}));

vi.mock('next/server', () => ({
  after: (callback: () => Promise<void>) => state.afterCallbacks.push(callback),
}));
vi.mock('@/db', () => ({ getDb: () => ({ fake: 'db' }) }));
vi.mock('./condition-alert-store', () => ({
  readAlertItems: async (_db: unknown, input: Record<string, unknown>) => {
    state.itemReads.push(input);
    if (state.itemReadError) throw state.itemReadError;
    return state.items;
  },
  readAlertTargets: async () => {
    state.targetReads += 1;
    return state.targets;
  },
  readMorningAlertItemIds: async (
    _db: unknown,
    input: { userIds: string[]; itemIds: string[]; since: Date },
  ) => {
    state.morningReads.push(input);
    return new Map(
      input.userIds.map((userId) => [
        userId,
        new Set((state.morningItems.get(userId) ?? []).filter((id) => input.itemIds.includes(id))),
      ]),
    );
  },
}));
vi.mock('./consent-recheck-store', () => ({
  readSentDedupeKeys: async (_db: unknown, keys: string[]) => {
    state.keyReads.push(keys);
    return new Set(keys.filter((key) => state.sentKeys.has(key)));
  },
}));
vi.mock('@/server/customers/new-customer', () => ({
  getVisitedShopIds: async (customerId: string, shopIds: string[]) => {
    state.visitedReads.push({ customerId, shopIds });
    return new Set(shopIds.filter((id) => state.visited.has(`${customerId}:${id}`)));
  },
}));
vi.mock('./notify', () => ({
  notify: async (_db: unknown, input: { userId: string; dedupeKey: string }) => {
    if (input.userId === state.failFor) throw new Error('push down');
    state.sent.push(input);
  },
}));

const { queueConditionAlerts, sendConditionAlerts } = await import('./condition-alerts');

const db = {} as ReturnType<typeof getDb>;
const kst = (value: string) => new Date(`${value}:00+09:00`);
/** 12/7(월) 14:00 */
const DAY = kst('2026-12-07T14:00');

function item(extra: Partial<AlertItem> = {}): AlertItem {
  return {
    kind: 'slot',
    id: 'slot-1',
    shopId: 'shop-1',
    shopName: '샘플 헤어',
    sigunguCode: '41273',
    category: 'hair',
    startAt: kst('2026-12-08T14:00'),
    endAt: kst('2026-12-08T15:00'),
    publishAt: kst('2026-12-07T13:58'),
    newCustomerOnly: false,
    services: [{ name: '여성 커트', salePrice: 21000, discountRate: 30 }],
    ...extra,
  };
}

function cond(extra: Partial<AlertCondition> = {}): AlertCondition {
  return {
    id: 'cond-1',
    weekdays: [],
    timeRanges: [],
    minSalePrice: null,
    maxSalePrice: null,
    sigunguCode: '41273',
    category: null,
    minDiscountRate: null,
    createdAt: kst('2026-12-01T09:00'),
    updatedAt: kst('2026-12-01T09:00'),
    ...extra,
  };
}

function target(customerId: string, extra: Partial<AlertTarget> = {}): AlertTarget {
  return {
    customerId,
    userId: `user-${customerId}`,
    nightAlert: false,
    conditions: [cond()],
    ...extra,
  };
}

const sentKeys = () => state.sent.map((input) => input.dedupeKey);

beforeEach(() => {
  state.items = [];
  state.targets = [];
  state.itemReads = [];
  state.targetReads = 0;
  state.sentKeys = new Set();
  state.keyReads = [];
  state.visited = new Set();
  state.visitedReads = [];
  state.sent = [];
  state.failFor = null;
  state.afterCallbacks = [];
  state.itemReadError = null;
  state.morningItems = new Map();
  state.morningReads = [];
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe('sendConditionAlerts', () => {
  it('볼 매물이 없으면 손님을 읽지 않는다. 매물은 아침 8시보다 24시간 앞부터 읽는다', async () => {
    expect(await sendConditionAlerts(db, DAY)).toEqual({
      items: 0,
      customers: 0,
      sent: 0,
      morning: 0,
      failed: 0,
    });
    expect(state.itemReads).toEqual([
      { since: kst('2026-12-06T08:00'), now: DAY, scope: undefined },
    ]);
    expect(state.targetReads).toBe(0);
  });

  it('낮에는 맞은 매물마다 알림 하나를 보낸다(손님 계정, 매물마다 중복 방지 키)', async () => {
    state.items = [item(), item({ id: 'slot-2', sigunguCode: '41271' })];
    state.targets = [target('c1')];
    expect(await sendConditionAlerts(db, DAY)).toEqual({
      items: 2,
      customers: 1,
      sent: 1,
      morning: 0,
      failed: 0,
    });
    expect(state.sent).toEqual([
      {
        userId: 'user-c1',
        accountType: 'customer',
        event: 'condition_alert',
        dedupeKey: 'condition_alert:c1:slot-1',
        title: '(광고) 투리 · 조건에 맞는 매물이 올라왔어요',
        body: '샘플 헤어 · 여성 커트 · 12/8(화) 14:00 · 30% 할인. 알림 끄기: 내 정보 > 조건 알림',
        url: '/slots/slot-1',
      },
    ]);
  });

  it('이미 보낸 매물은 다시 보내지 않는다(키는 한 번에 모아 읽는다)', async () => {
    state.items = [item(), item({ id: 'slot-2' })];
    state.targets = [target('c1'), target('c2')];
    state.sentKeys = new Set(['condition_alert:c1:slot-1']);
    const summary = await sendConditionAlerts(db, DAY);
    expect(summary.sent).toBe(3);
    expect(sentKeys()).toEqual([
      'condition_alert:c1:slot-2',
      'condition_alert:c2:slot-1',
      'condition_alert:c2:slot-2',
    ]);
    expect(state.keyReads).toHaveLength(1);
  });

  it('조건을 고친 뒤 게시된 매물만 보낸다', async () => {
    state.items = [item({ publishAt: kst('2026-12-07T13:00') })];
    state.targets = [target('c1', { conditions: [cond({ updatedAt: kst('2026-12-07T13:30') })] })];
    expect((await sendConditionAlerts(db, DAY)).sent).toBe(0);
    // 보낼 것이 없으면 보낸 키도 읽지 않는다
    expect(state.keyReads).toEqual([]);
  });

  it('신규 고객 전용 매물은 그 샵 이력이 있는 손님에게 보내지 않는다. 전용 매물이 없으면 이력을 읽지 않는다', async () => {
    state.items = [item({ newCustomerOnly: true }), item({ id: 'slot-2', shopId: 'shop-2' })];
    state.targets = [target('c1'), target('c2')];
    state.visited = new Set(['c1:shop-1']);
    await sendConditionAlerts(db, DAY);
    expect(sentKeys()).toEqual([
      'condition_alert:c1:slot-2',
      'condition_alert:c2:slot-1',
      'condition_alert:c2:slot-2',
    ]);
    expect(state.visitedReads).toEqual([
      { customerId: 'c1', shopIds: ['shop-1'] },
      { customerId: 'c2', shopIds: ['shop-1'] },
    ]);

    state.items = [item({ id: 'slot-3' })];
    state.visitedReads = [];
    await sendConditionAlerts(db, DAY);
    expect(state.visitedReads).toEqual([]);
  });

  it('밤에는 밤에도 받기를 켠 손님에게만 바로 보낸다', async () => {
    const night = kst('2026-12-07T23:00');
    state.items = [item({ publishAt: kst('2026-12-07T22:58') })];
    state.targets = [target('day'), target('night', { nightAlert: true })];
    expect(await sendConditionAlerts(db, night)).toMatchObject({ customers: 2, sent: 1 });
    expect(sentKeys()).toEqual(['condition_alert:night:slot-1']);
  });

  it('아침 8시 뒤에는 밤에도 받지 않는 손님에게 밤사이 매물을 알림 하나로 모아 보낸다(따로 받은 매물은 빼고, 하루 한 번)', async () => {
    const morning = kst('2026-12-07T08:05');
    state.items = [
      item({ id: 'evening', publishAt: kst('2026-12-06T19:00') }),
      item({
        id: 'night',
        publishAt: kst('2026-12-07T01:00'),
        services: [{ name: '디지털 펌', salePrice: 60000, discountRate: 50 }],
      }),
      item({ id: 'dawn', publishAt: kst('2026-12-07T06:00') }),
      item({ id: 'now', publishAt: kst('2026-12-07T08:01') }),
    ];
    state.targets = [target('c1')];
    state.sentKeys = new Set(['condition_alert:c1:evening']);
    expect(await sendConditionAlerts(db, morning)).toMatchObject({ sent: 1, morning: 1 });
    expect(state.sent).toEqual([
      expect.objectContaining({ dedupeKey: 'condition_alert:c1:now' }),
      {
        userId: 'user-c1',
        accountType: 'customer',
        event: 'condition_alert.morning',
        dedupeKey: 'condition_alert.morning:c1:2026-12-07',
        title: '(광고) 투리 · 밤사이 조건에 맞는 매물 2개가 올라왔어요',
        body: '최대 50% 할인. 알림 끄기: 내 정보 > 조건 알림',
        url: '/home/list?region=41273',
        // 담긴 매물을 남겨 두면 다시 열려도 또 보내지 않는다(#750 12/11)
        itemIds: ['night', 'dawn'],
      },
    ]);

    // 같은 날 다시 돌면 아침 모음은 보내지 않는다
    state.sent = [];
    state.sentKeys = new Set([
      'condition_alert:c1:evening',
      'condition_alert:c1:now',
      'condition_alert.morning:c1:2026-12-07',
    ]);
    expect(await sendConditionAlerts(db, kst('2026-12-07T08:10'))).toMatchObject({
      sent: 0,
      morning: 0,
    });
    expect(state.sent).toEqual([]);
  });

  it('아침 모음을 받은 뒤 밤에도 받기를 켜도 모음에 담긴 매물은 다시 보내지 않는다(밤 0시가 지나도)', async () => {
    state.items = [
      item({ id: 'night', publishAt: kst('2026-12-07T01:00') }),
      item({ id: 'dawn', publishAt: kst('2026-12-07T06:00') }),
      item({ id: 'late', publishAt: kst('2026-12-07T22:58') }),
    ];
    // 12/7 아침 8시 뒤 밤사이 매물(night·dawn)을 아침 모음으로 받았고, 그 뒤 밤에도 받기를 켰다
    state.targets = [target('c1', { nightAlert: true })];
    state.sentKeys = new Set(['condition_alert.morning:c1:2026-12-07']);
    expect(await sendConditionAlerts(db, kst('2026-12-07T23:00'))).toMatchObject({
      sent: 1,
      morning: 0,
    });
    expect(sentKeys()).toEqual(['condition_alert:c1:late']);

    // 12/8 새벽 2시: dawn은 아직 24시간 안이지만 12/7 아침 모음에 담겼다
    state.sent = [];
    state.sentKeys.add('condition_alert:c1:late');
    expect((await sendConditionAlerts(db, kst('2026-12-08T02:00'))).sent).toBe(0);
    expect(state.sent).toEqual([]);
  });

  it('예전 아침 모음으로 받은 매물은 다시 열려 바로 보낼 차례가 돼도 그 손님에게 다시 보내지 않는다(#750)', async () => {
    // 아침 모음에 담겼던 매물이 예약됐다가 취소로 다시 열렸다(다시 연 시각을 게시 시각으로 읽는다)
    state.items = [
      item({ id: 'reopened', publishAt: kst('2026-12-07T13:58') }),
      item({ id: 'fresh', publishAt: kst('2026-12-07T13:59') }),
    ];
    state.targets = [target('c1'), target('c2')];
    state.morningItems = new Map([['user-c1', ['reopened']]]);
    expect(await sendConditionAlerts(db, DAY)).toMatchObject({ sent: 3 });
    expect(sentKeys().sort()).toEqual(
      [
        'condition_alert:c1:fresh',
        'condition_alert:c2:reopened',
        'condition_alert:c2:fresh',
      ].sort(),
    );
    // 받을 손님과 맞은 매물로, 7일 안의 아침 모음을 한 번에 읽는다
    expect(state.morningReads).toEqual([
      {
        userIds: ['user-c1', 'user-c2'],
        itemIds: ['reopened', 'fresh'],
        since: kst('2026-11-30T14:00'),
      },
    ]);
  });

  it('한 손님에게 보내다 실패해도 나머지는 보내고 실패 수를 센다', async () => {
    state.items = [item()];
    state.targets = [target('c1'), target('c2'), target('c3')];
    state.failFor = 'user-c2';
    expect(await sendConditionAlerts(db, DAY)).toMatchObject({ sent: 2, failed: 1 });
    expect(sentKeys()).toEqual(['condition_alert:c1:slot-1', 'condition_alert:c3:slot-1']);
  });
});

describe('queueConditionAlerts', () => {
  it('넘긴 매물·시간대만(중복 없이) 응답 뒤에 맞춰 보낸다', async () => {
    // 지금 시각으로 보내는 때를 나누므로 낮 시각에 고정한다(아침 8시 전이면 아침 모음이 된다)
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(DAY);
    state.items = [item()];
    state.targets = [target('c1')];
    queueConditionAlerts({ slotIds: ['slot-1', 'slot-1'], windowIds: ['window-1'] });
    expect(state.sent).toEqual([]);
    expect(state.afterCallbacks).toHaveLength(1);
    await state.afterCallbacks[0]();
    expect(state.itemReads).toEqual([
      expect.objectContaining({ scope: { slotIds: ['slot-1'], windowIds: ['window-1'] } }),
    ]);
    expect(sentKeys()).toEqual(['condition_alert:c1:slot-1']);
  });

  it('넘긴 것이 없으면 아무것도 하지 않는다', () => {
    queueConditionAlerts({});
    queueConditionAlerts({ slotIds: [], windowIds: [] });
    expect(state.afterCallbacks).toEqual([]);
  });

  it('보내다 실패해도 던지지 않는다(저장에는 영향이 없다)', async () => {
    state.itemReadError = new Error('db down');
    queueConditionAlerts({ slotIds: ['slot-1'] });
    await expect(state.afterCallbacks[0]()).resolves.toBeUndefined();
    expect(console.error).toHaveBeenCalledWith('[notify] 조건 알림 실패:', 'Error');
  });
});
