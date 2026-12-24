// 주간 매물 등록 권유 알림 보내기(S-411, #626). 샵·판매 읽기, 권유 계산, notify는 가짜로 바꾼다.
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
  readWeeklySuggestShops: async () => state.shops,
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
vi.mock('./notify', () => ({
  notify: async (_db: unknown, input: Record<string, unknown>) => {
    state.sent.push(input);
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
    const suggested = {
      accountType: 'owner',
      event: WEEKLY_SUGGEST_EVENT,
      dedupeKey: 'slot.weekly_suggest:2026-11-30:s-suggested',
      title: '이번 주 빈 시간을 올려 보세요',
      url: '/owner/slots/new?from=weekly-suggest',
    };
    const noHistory = {
      accountType: 'owner',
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

  it('한 샵에서 실패해도 나머지 샵은 보내고 실패를 센다', async () => {
    state.shops = [{ shopId: 's-broken' }, { shopId: 's-new' }];
    state.suggestions = { 's-broken': new Error('db down'), 's-new': { status: 'no_history' } };
    expect(await sendWeeklySuggestions(db, MONDAY_10)).toEqual({
      shops: 2,
      sent: 1,
      nothingToSuggest: 0,
      failed: 1,
    });
    expect(state.sent).toMatchObject([{ userId: 's-new-owner' }, { userId: 's-new-manager' }]);
  });

  it('받을 샵이 없으면 아무것도 보내지 않는다', async () => {
    expect(await sendWeeklySuggestions(db, MONDAY_10)).toEqual({
      shops: 0,
      sent: 0,
      nothingToSuggest: 0,
      failed: 0,
    });
    expect(state.sent).toEqual([]);
  });
});
