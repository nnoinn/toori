// 주간 매물 등록 권유 알림 보내기(S-411, #626)와 이어서 하기(NOTI-30, #1023 서-18). 샵·판매 읽기, 권유 계산, 알림함에 넣기는 가짜로 바꾼다.
// 어떤 샵을 고르고 지난주 판매를 어떻게 세는지는 weekly-suggest-store.db.test.ts가 본다.
// 기댓값의 근거: docs/stage3-spec.md S-411, #626 2장(받는 샵·한 주 한 번·문구 표)과 정민석 답(no_history 문구, weeklySuggestHref)

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { getDb } from '@/db';
import type { WeeklySuggestion } from '@/features/weekly-suggest/weekly-suggest';

import type { WeeklySales, WeeklySuggestShop } from './weekly-suggest-store';

const state = vi.hoisted(() => ({
  shops: [] as WeeklySuggestShop[],
  suggestions: {} as Record<string, WeeklySuggestion | Error>,
  sales: {} as Record<string, WeeklySales>,
  salesReads: [] as { shopId: string; from: Date; to: Date }[],
  suggestCalls: [] as { shopId: string; now: Date }[],
  sent: [] as Record<string, unknown>[],
  /** 샵 id → 알림함에 넣다 실패할 횟수 */
  saveFailures: {} as Record<string, number>,
  targets: [] as unknown[],
}));

vi.mock('@/features/weekly-suggest/weekly-suggest-store', () => ({
  suggestWeeklySlots: async (_db: unknown, input: { shopId: string; now: Date }) => {
    state.suggestCalls.push(input);
    const result = state.suggestions[input.shopId];
    if (result instanceof Error) throw result;
    return result ?? { status: 'nothing_to_suggest' };
  },
}));
vi.mock('./weekly-suggest-store', () => ({
  // 실제 조회는 id 순서로 after 다음부터 읽는다(weekly-suggest-store.db.test.ts)
  readWeeklySuggestShops: async (_db: unknown, after: string | null) =>
    after === null
      ? state.shops
      : state.shops.slice(state.shops.findIndex((shop) => shop.shopId === after) + 1),
  readWeeklySales: async (_db: unknown, input: { shopId: string; from: Date; to: Date }) => {
    state.salesReads.push(input);
    return state.sales[input.shopId] ?? { count: 0, amount: 0 };
  },
}));
// 받는 사람은 샵마다 원장님 한 명과 매니저 한 명(고르기는 shop-recipients.db.test.ts가 실제 DB로 본다)
vi.mock('./shop-recipients', () => ({
  readShopRecipients: async (_db: unknown, target: { shopId: string }) => {
    state.targets.push(target);
    return [
      { userId: `${target.shopId}-owner`, isOwner: true },
      { userId: `${target.shopId}-manager`, isOwner: false },
    ];
  },
}));
vi.mock('./push-queue-store', () => ({
  queueNotifications: async (
    _db: unknown,
    { items, ...common }: { items: { dedupeKey: string }[] } & Record<string, unknown>,
  ) => {
    const shopId = items[0].dedupeKey.split(':')[2];
    if (state.saveFailures[shopId]) {
      state.saveFailures[shopId] -= 1;
      throw new TypeError('postgres://secret');
    }
    state.sent.push(...items.map((item) => ({ ...common, ...item })));
    return { saved: items.length, queued: 0 };
  },
}));

const {
  lastWeekRange,
  sendWeeklySuggestions,
  WEEKLY_SUGGEST_EVENT,
  weeklySuggestDedupeKey,
  weeklySuggestMessage,
} = await import('./weekly-suggest');

const db = 'db' as unknown as ReturnType<typeof getDb>;
// 2026-11-30(월) 10:00 한국 시각
const MONDAY_10 = new Date('2026-11-30T01:00:00Z');
const ITEM = {
  date: '2026-12-02',
  startTime: '14:00',
  menuId: 'm-1',
  discountRate: 30 as const,
  newCustomerOnly: false,
};

beforeEach(() => {
  state.shops = [];
  state.suggestions = {};
  state.sales = {};
  state.salesReads = [];
  state.suggestCalls = [];
  state.sent = [];
  state.saveFailures = {};
  state.targets = [];
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('문구와 주소', () => {
  it('권할 매물이 있으면 지난주 판매 한 줄과 골라 둔 수, 누르면 권유를 채워 여는 등록 화면. 매니저 문구에는 판매가 없다', () => {
    expect(
      weeklySuggestMessage('suggested', {
        itemCount: 3,
        lastWeek: { count: 12, amount: 1_234_500 },
      }),
    ).toEqual({
      title: '이번 주 빈 시간을 올려 보세요',
      body: '지난주 판매 12건·1,234,500원. 잘 팔린 시간으로 매물 3개를 골라 뒀어요',
      url: '/owner/slots/new?from=weekly-suggest',
      staff: { body: '잘 팔린 시간으로 매물 3개를 골라 뒀어요' },
    });
  });

  it('지난주 판매가 없으면 판매 한 줄을 빼고 골라 둔 수만', () => {
    expect(
      weeklySuggestMessage('suggested', { itemCount: 1, lastWeek: { count: 0, amount: 0 } }),
    ).toMatchObject({ body: '잘 팔린 시간으로 매물 1개를 골라 뒀어요' });
  });

  it('판매 기록이 없으면 한 번도 올리지 않은 샵에도 맞는 문구, 누르면 등록 화면(지난 매물로 빠르게 올리기)', () => {
    expect(
      weeklySuggestMessage('no_history', { itemCount: 0, lastWeek: { count: 0, amount: 0 } }),
    ).toEqual({
      title: '이번 주 빈 시간을 올려 보세요',
      body: '비어 있는 시간을 할인 매물로 올려 보세요',
      url: '/owner/slots/new',
    });
  });

  it('권할 날짜가 없으면 보내지 않는다', () => {
    expect(
      weeklySuggestMessage('nothing_to_suggest', {
        itemCount: 0,
        lastWeek: { count: 5, amount: 70_000 },
      }),
    ).toBeNull();
  });

  it('지난주는 이번 주 월요일 0시(한국 시각) 전 7일이다', () => {
    expect(lastWeekRange('2026-11-30')).toEqual({
      from: new Date('2026-11-22T15:00:00Z'),
      to: new Date('2026-11-29T15:00:00Z'),
    });
  });

  it('같은 샵에는 같은 주에 한 번(주와 샵으로 중복을 막는다)', () => {
    expect(weeklySuggestDedupeKey('2026-11-30', 's-1')).toBe('slot.weekly_suggest:2026-11-30:s-1');
    expect(weeklySuggestDedupeKey('2026-12-07', 's-1')).not.toBe(
      weeklySuggestDedupeKey('2026-11-30', 's-1'),
    );
  });
});

/** 판매 기록이 없는 샵 여러 곳. id 순서다 */
function shopsUpTo(count: number): WeeklySuggestShop[] {
  const shops = Array.from({ length: count }, (_, i) => ({
    shopId: `s-${String(i).padStart(4, '0')}`,
  }));
  state.suggestions = Object.fromEntries(
    shops.map(({ shopId }) => [shopId, { status: 'no_history' as const }]),
  );
  return shops;
}

/** 원장님 알림이 들어간 샵(id 순서). 두 번 들어갔으면 두 번 나온다 */
const sentShops = () =>
  state.sent
    .map((item) => String(item.userId))
    .filter((userId) => userId.endsWith('-owner'))
    .map((userId) => userId.replace('-owner', ''))
    .sort();

describe('sendWeeklySuggestions', () => {
  it('샵마다 권유를 계산해 권할 것이 있는 샵의 원장님·매니저에게 보내고 샵 개수를 돌려준다(지난주 판매는 원장님에게만, S-415)', async () => {
    state.shops = [{ shopId: 's-suggested' }, { shopId: 's-new' }, { shopId: 's-full' }];
    state.suggestions = {
      's-suggested': { status: 'suggested', weekStart: '2026-11-30', items: [ITEM, ITEM] },
      's-new': { status: 'no_history' },
      's-full': { status: 'nothing_to_suggest' },
    };
    state.sales = { 's-suggested': { count: 4, amount: 56_000 } };

    expect(await sendWeeklySuggestions(db, MONDAY_10)).toEqual({
      shops: 3,
      sent: 2,
      nothingToSuggest: 1,
      failed: 0,
      left: 0,
      lastShopId: 's-full',
    });
    expect(state.suggestCalls).toEqual([
      { shopId: 's-suggested', now: MONDAY_10 },
      { shopId: 's-new', now: MONDAY_10 },
      { shopId: 's-full', now: MONDAY_10 },
    ]);
    // 지난주 판매는 권할 매물이 있는 샵만 읽는다(문구에 그 샵만 쓴다)
    expect(state.salesReads).toEqual([
      {
        shopId: 's-suggested',
        from: new Date('2026-11-22T15:00:00Z'),
        to: new Date('2026-11-29T15:00:00Z'),
      },
    ]);
    // 샵 몇 곳을 같이 처리해서 보내는 순서는 정해지지 않는다
    const byUser = (a: Record<string, unknown>, b: Record<string, unknown>) =>
      String(a.userId).localeCompare(String(b.userId));
    // 광고성이 아니다(샵에 가는 서비스 안내)
    const suggested = {
      accountType: 'owner',
      ad: false,
      event: WEEKLY_SUGGEST_EVENT,
      dedupeKey: 'slot.weekly_suggest:2026-11-30:s-suggested',
      title: '이번 주 빈 시간을 올려 보세요',
      url: '/owner/slots/new?from=weekly-suggest',
    };
    const noHistory = {
      accountType: 'owner',
      ad: false,
      event: WEEKLY_SUGGEST_EVENT,
      dedupeKey: 'slot.weekly_suggest:2026-11-30:s-new',
      title: '이번 주 빈 시간을 올려 보세요',
      body: '비어 있는 시간을 할인 매물로 올려 보세요',
      url: '/owner/slots/new',
    };
    expect([...state.sent].sort(byUser)).toEqual([
      { ...noHistory, userId: 's-new-manager' },
      { ...noHistory, userId: 's-new-owner' },
      {
        ...suggested,
        userId: 's-suggested-manager',
        body: '잘 팔린 시간으로 매물 2개를 골라 뒀어요',
      },
      {
        ...suggested,
        userId: 's-suggested-owner',
        body: '지난주 판매 4건·56,000원. 잘 팔린 시간으로 매물 2개를 골라 뒀어요',
      },
    ]);
    // 샵 전체 알림이라 디자이너를 고르지 않는다(매니저가 아닌 디자이너 계정에는 가지 않는다)
    expect(state.targets).toHaveLength(2);
    expect(state.targets).toEqual(
      expect.arrayContaining([
        { shopId: 's-suggested', designerIds: [] },
        { shopId: 's-new', designerIds: [] },
      ]),
    );
  });

  it('일요일 밤에 불러도 그 주(월요일 시작)로 센다', async () => {
    state.shops = [{ shopId: 's-new' }];
    state.suggestions = { 's-new': { status: 'no_history' } };
    // 2026-12-06(일) 23:30 한국 시각
    await sendWeeklySuggestions(db, new Date('2026-12-06T14:30:00Z'));
    expect(state.sent).toMatchObject([
      { dedupeKey: 'slot.weekly_suggest:2026-11-30:s-new' },
      { dedupeKey: 'slot.weekly_suggest:2026-11-30:s-new' },
    ]);
  });

  it('한 샵에서 두 번 실패해도 나머지 샵은 보내고 실패를 센다', async () => {
    state.shops = [{ shopId: 's-broken' }, { shopId: 's-new' }];
    state.suggestions = { 's-broken': new Error('db down'), 's-new': { status: 'no_history' } };
    expect(await sendWeeklySuggestions(db, MONDAY_10)).toEqual({
      shops: 2,
      sent: 1,
      nothingToSuggest: 0,
      failed: 1,
      left: 0,
      lastShopId: 's-new',
    });
    expect(state.sent).toMatchObject([{ userId: 's-new-owner' }, { userId: 's-new-manager' }]);
  });

  it('받을 샵이 없으면 아무것도 보내지 않는다', async () => {
    expect(await sendWeeklySuggestions(db, MONDAY_10)).toEqual({
      shops: 0,
      sent: 0,
      nothingToSuggest: 0,
      failed: 0,
      left: 0,
      lastShopId: null,
    });
    expect(state.sent).toEqual([]);
  });

  it('한 샵을 알림함에 넣다 실패하면 그 샵만 한 번 더 한다. 로그에는 오류 이름만 남긴다', async () => {
    state.shops = shopsUpTo(3);
    state.saveFailures = { 's-0001': 1, 's-0002': 2 };
    expect(await sendWeeklySuggestions(db, MONDAY_10)).toMatchObject({
      shops: 3,
      sent: 2,
      failed: 1,
    });
    expect(sentShops()).toEqual(['s-0000', 's-0001']);
    const logged = JSON.stringify(vi.mocked(console.error).mock.calls);
    expect(logged).toContain('TypeError');
    expect(logged).not.toContain('secret');
  });

  it('시간이 다 되면 하던 묶음까지만 하고, 남은 샵 수와 마지막으로 본 샵을 적는다. 그 샵 다음부터 이어서 하면 모든 샵이 한 번씩 받는다(NOTI-30)', async () => {
    state.shops = shopsUpTo(23);
    // 다섯 곳씩 두 묶음을 한 뒤 시간이 다 된다
    const hasTime = vi.fn().mockReturnValueOnce(true).mockReturnValueOnce(true);
    const first = await sendWeeklySuggestions(db, MONDAY_10, { hasTime });
    expect(first).toEqual({
      shops: 10,
      sent: 10,
      nothingToSuggest: 0,
      failed: 0,
      left: 13,
      lastShopId: 's-0009',
    });

    const second = await sendWeeklySuggestions(db, MONDAY_10, { after: first.lastShopId });
    expect(second).toMatchObject({ shops: 13, sent: 13, left: 0, lastShopId: 's-0022' });
    expect(sentShops()).toEqual(state.shops.map((shop) => shop.shopId));
    // 앞에서 본 샵은 다시 계산하지 않는다
    expect(state.suggestCalls).toHaveLength(23);
  });

  it('시작할 때 이미 시간이 없으면 아무것도 하지 않고 이어서 할 곳을 그대로 둔다', async () => {
    state.shops = shopsUpTo(7);
    const hasTime = () => false;
    expect(await sendWeeklySuggestions(db, MONDAY_10, { hasTime })).toMatchObject({
      shops: 0,
      left: 7,
      lastShopId: null,
    });
    expect(await sendWeeklySuggestions(db, MONDAY_10, { after: 's-0004', hasTime })).toMatchObject({
      shops: 0,
      left: 2,
      lastShopId: 's-0004',
    });
    expect(state.suggestCalls).toEqual([]);
  });
});
