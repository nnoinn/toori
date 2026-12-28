// 조건 알림 맞추기·보내는 때·문구 (C-604 ②, #750 3장). DB 없이 순수 함수만 본다.

import { describe, expect, it } from 'vitest';

import {
  type AlertItem,
  type AlertMatch,
  alertItemsSince,
  conditionAlertKey,
  conditionAlertText,
  conditionListHref,
  inTimeRange,
  matchAlertItems,
  matchedServices,
  type MatchCondition,
  morningAlertKey,
  morningAlertText,
  morningCutoff,
  splitBySendTime,
} from './condition-alert-rules';

/** 한국 시간 "2026-12-07T14:00" → Date */
const kst = (value: string) => new Date(`${value}:00+09:00`);

function slotItem(extra: Partial<AlertItem> = {}): AlertItem {
  return {
    kind: 'slot',
    id: 'slot-1',
    shopId: 'shop-1',
    shopName: '샘플 헤어',
    sigunguCode: '41273',
    category: 'hair',
    // 12/8(화) 14:00~15:00
    startAt: kst('2026-12-08T14:00'),
    endAt: kst('2026-12-08T15:00'),
    publishAt: kst('2026-12-07T10:00'),
    newCustomerOnly: false,
    services: [{ name: '여성 커트', salePrice: 21000, discountRate: 30 }],
    ...extra,
  };
}

function windowItem(extra: Partial<AlertItem> = {}): AlertItem {
  return slotItem({
    kind: 'window',
    id: 'window-1',
    startAt: kst('2026-12-08T14:00'),
    endAt: kst('2026-12-08T18:00'),
    services: [
      { name: '여성 커트', salePrice: 21000, discountRate: 30 },
      { name: '디지털 펌', salePrice: 60000, discountRate: 40 },
      { name: '뿌리 염색', salePrice: 35000, discountRate: 20 },
    ],
    ...extra,
  });
}

function condition(extra: Partial<MatchCondition> = {}): MatchCondition {
  return {
    id: 'cond-1',
    weekdays: [],
    timeRanges: [],
    minSalePrice: null,
    maxSalePrice: null,
    sigunguCode: '41273',
    category: null,
    minDiscountRate: null,
    updatedAt: kst('2026-12-07T09:00'),
    ...extra,
  };
}

describe('inTimeRange', () => {
  it('한 시술 매물은 시작 시각(한국 시간)이 구간 안이면 맞다. 구간은 시작 이상 끝 미만', () => {
    const at = (time: string) => slotItem({ startAt: kst(`2026-12-08T${time}`) });
    expect(inTimeRange(at('11:59'), 'morning')).toBe(true);
    expect(inTimeRange(at('12:00'), 'morning')).toBe(false);
    expect(inTimeRange(at('12:00'), 'afternoon')).toBe(true);
    // 분까지 센다
    expect(inTimeRange(at('12:10'), 'afternoon')).toBe(true);
    expect(inTimeRange(at('12:10'), 'morning')).toBe(false);
    expect(inTimeRange(at('17:59'), 'afternoon')).toBe(true);
    expect(inTimeRange(at('18:00'), 'afternoon')).toBe(false);
    expect(inTimeRange(at('18:00'), 'evening')).toBe(true);
    expect(inTimeRange(at('10:00'), 'evening')).toBe(false);
    expect(inTimeRange(at('00:00'), 'morning')).toBe(true);
  });

  it('시간대 매물은 시작~끝이 구간과 겹치면 맞다(끝이 구간 시작과 같으면 겹치지 않는다)', () => {
    const range = (from: string, to: string) =>
      windowItem({ startAt: kst(`2026-12-08T${from}`), endAt: kst(`2026-12-08T${to}`) });
    expect(inTimeRange(range('10:00', '13:00'), 'morning')).toBe(true);
    expect(inTimeRange(range('10:00', '13:00'), 'afternoon')).toBe(true);
    expect(inTimeRange(range('10:00', '13:00'), 'evening')).toBe(false);
    expect(inTimeRange(range('12:00', '18:00'), 'morning')).toBe(false);
    expect(inTimeRange(range('12:00', '18:00'), 'afternoon')).toBe(true);
    expect(inTimeRange(range('12:00', '18:00'), 'evening')).toBe(false);
  });

  it('자정을 넘는 시간대는 다음 날 오전과도 겹친다', () => {
    const overnight = windowItem({
      startAt: kst('2026-12-08T22:00'),
      endAt: kst('2026-12-09T01:00'),
    });
    expect(inTimeRange(overnight, 'evening')).toBe(true);
    expect(inTimeRange(overnight, 'morning')).toBe(true);
    expect(inTimeRange(overnight, 'afternoon')).toBe(false);
  });
});

describe('matchedServices', () => {
  it('비운 조건은 상관없음이다', () => {
    expect(matchedServices(condition(), windowItem())).toHaveLength(3);
    // 동네를 비우면 어느 동네든 맞는다
    expect(matchedServices(condition({ sigunguCode: null }), slotItem())).toHaveLength(1);
  });

  it('동네·업종이 다르면 맞지 않는다', () => {
    expect(matchedServices(condition({ sigunguCode: '41271' }), slotItem())).toEqual([]);
    expect(matchedServices(condition({ category: 'nail_lash' }), slotItem())).toEqual([]);
    expect(matchedServices(condition({ category: 'hair' }), slotItem())).toHaveLength(1);
  });

  it('요일은 시작 날짜를 한국 시간으로 본다', () => {
    // UTC로는 12/7(월) 15:30이지만 한국 시간으로는 12/8(화) 00:30
    const item = slotItem({ startAt: new Date('2026-12-07T15:30:00.000Z') });
    expect(matchedServices(condition({ weekdays: [2] }), item)).toHaveLength(1);
    expect(matchedServices(condition({ weekdays: [1] }), item)).toEqual([]);
    expect(matchedServices(condition({ weekdays: [0, 6] }), slotItem())).toEqual([]);
  });

  it('시간대는 고른 구간 중 하나라도 맞으면 된다', () => {
    expect(matchedServices(condition({ timeRanges: ['morning'] }), slotItem())).toEqual([]);
    expect(
      matchedServices(condition({ timeRanges: ['morning', 'afternoon'] }), slotItem()),
    ).toHaveLength(1);
  });

  it('최소 판매가는 같거나 크면, 최대 판매가는 같거나 작으면, 최소 할인율은 같거나 크면 맞다', () => {
    expect(matchedServices(condition({ minSalePrice: 21000 }), slotItem())).toHaveLength(1);
    expect(matchedServices(condition({ minSalePrice: 21001 }), slotItem())).toEqual([]);
    expect(matchedServices(condition({ maxSalePrice: 21000 }), slotItem())).toHaveLength(1);
    expect(matchedServices(condition({ maxSalePrice: 20999 }), slotItem())).toEqual([]);
    expect(matchedServices(condition({ minDiscountRate: 30 }), slotItem())).toHaveLength(1);
    expect(matchedServices(condition({ minDiscountRate: 40 }), slotItem())).toEqual([]);
  });

  it('시간대 매물은 같은 서비스가 판매가와 할인율을 둘 다 맞아야 한다', () => {
    // 커트는 가격만, 펌은 할인율만 맞는다
    expect(
      matchedServices(condition({ maxSalePrice: 40000, minDiscountRate: 40 }), windowItem()),
    ).toEqual([]);
    expect(
      matchedServices(condition({ maxSalePrice: 60000, minDiscountRate: 40 }), windowItem()),
    ).toEqual([{ name: '디지털 펌', salePrice: 60000, discountRate: 40 }]);
  });

  it('시간대 매물은 같은 서비스가 최소·최대 판매가 사이여야 한다(#932)', () => {
    // 커트(21,000원)는 최대만, 펌(60,000원)은 최소만 맞고 그 사이 서비스는 없다
    expect(
      matchedServices(condition({ minSalePrice: 40000, maxSalePrice: 50000 }), windowItem()),
    ).toEqual([]);
    expect(
      matchedServices(condition({ minSalePrice: 30000, maxSalePrice: 50000 }), windowItem()),
    ).toEqual([{ name: '뿌리 염색', salePrice: 35000, discountRate: 20 }]);
  });
});

describe('matchAlertItems', () => {
  it('조건을 만들거나 고친 시각보다 먼저 게시된 매물은 맞추지 않는다(같은 시각은 맞춘다)', () => {
    const items = [
      slotItem({ id: 'before', publishAt: kst('2026-12-07T08:59') }),
      slotItem({ id: 'same', publishAt: kst('2026-12-07T09:00') }),
    ];
    expect(matchAlertItems([condition()], items).map((match) => match.item.id)).toEqual(['same']);
  });

  it('조건 여러 개에 맞으면 한 번만 담고, 맞은 서비스는 매물 순서대로 합치고, 맞은 조건을 모두 적는다', () => {
    const cheap = condition({ id: 'cheap', maxSalePrice: 30000 });
    const deep = condition({ id: 'deep', minDiscountRate: 40 });
    const far = condition({ id: 'far', sigunguCode: '41271' });
    const [match, ...rest] = matchAlertItems([cheap, deep, far], [windowItem()]);
    expect(rest).toEqual([]);
    expect(match.services.map((service) => service.name)).toEqual(['여성 커트', '디지털 펌']);
    expect(match.conditionIds).toEqual(['cheap', 'deep']);
  });

  it('어느 조건에도 맞지 않으면 빈 목록', () => {
    expect(matchAlertItems([condition({ category: 'nail_lash' })], [slotItem()])).toEqual([]);
    expect(matchAlertItems([], [slotItem()])).toEqual([]);
  });
});

describe('morningCutoff · alertItemsSince', () => {
  it('가장 최근의 아침 8시(한국 시간). 8시 정각이면 그때다', () => {
    expect(morningCutoff(kst('2026-12-07T07:59'))).toEqual(kst('2026-12-06T08:00'));
    expect(morningCutoff(kst('2026-12-07T08:00'))).toEqual(kst('2026-12-07T08:00'));
    expect(morningCutoff(kst('2026-12-07T23:30'))).toEqual(kst('2026-12-07T08:00'));
    expect(morningCutoff(kst('2026-12-08T00:10'))).toEqual(kst('2026-12-07T08:00'));
  });

  it('읽을 매물은 아침 8시보다 24시간 앞부터', () => {
    expect(alertItemsSince(kst('2026-12-07T10:00'))).toEqual(kst('2026-12-06T08:00'));
    expect(alertItemsSince(kst('2026-12-07T07:00'))).toEqual(kst('2026-12-05T08:00'));
  });
});

describe('splitBySendTime', () => {
  const match = (id: string, publishAt: string): AlertMatch => ({
    item: slotItem({ id, publishAt: kst(publishAt) }),
    services: slotItem().services,
    conditionIds: ['cond-1'],
  });
  const matches = [
    match('old', '2026-12-06T07:59'),
    match('yesterday', '2026-12-06T08:00'),
    match('night', '2026-12-07T02:00'),
    match('morning', '2026-12-07T07:59'),
    match('today', '2026-12-07T08:00'),
  ];
  const ids = (list: AlertMatch[]) => list.map((m) => m.item.id);

  it('밤에도 받는 손님: 밤낮 없이 최근 24시간에 게시된 매물을 바로 보내고 아침 모음은 없다', () => {
    const now = kst('2026-12-07T08:00');
    for (const quiet of [true, false]) {
      const plan = splitBySendTime({ matches, nightAlert: true, quiet, now });
      // 12/6 08:00 이후
      expect(ids(plan.immediate)).toEqual(['yesterday', 'night', 'morning', 'today']);
      expect(plan.morning).toEqual([]);
    }
  });

  it('밤에도 받지 않는 손님: 밤에는 아무것도 보내지 않는다', () => {
    const plan = splitBySendTime({
      matches,
      nightAlert: false,
      quiet: true,
      now: kst('2026-12-07T07:55'),
    });
    expect(plan).toEqual({ immediate: [], morning: [] });
  });

  it('밤에도 받지 않는 손님: 낮에는 아침 8시 뒤 게시는 바로, 그 앞 24시간 게시는 아침 모음으로', () => {
    const plan = splitBySendTime({
      matches,
      nightAlert: false,
      quiet: false,
      now: kst('2026-12-07T08:05'),
    });
    expect(ids(plan.immediate)).toEqual(['today']);
    expect(ids(plan.morning)).toEqual(['yesterday', 'night', 'morning']);
  });
});

describe('중복 방지 키', () => {
  it('매물은 손님·매물마다, 아침 모음은 손님·한국 날짜마다', () => {
    expect(conditionAlertKey('c1', 's1')).toBe('condition_alert:c1:s1');
    expect(morningAlertKey('c1', '2026-12-07')).toBe('condition_alert.morning:c1:2026-12-07');
  });
});

describe('conditionAlertText', () => {
  it('한 시술 매물: 샵 · 서비스 · 시작 시각 · 할인율, 끄는 곳, 매물 상세 주소', () => {
    expect(
      conditionAlertText({ item: slotItem(), services: slotItem().services, conditionIds: [] }),
    ).toEqual({
      title: '(광고) 투리 · 조건에 맞는 매물이 올라왔어요',
      body: '샘플 헤어 · 여성 커트 · 12/8(화) 14:00 · 30% 할인. 알림 끄기: 내 정보 > 조건 알림',
      url: '/slots/slot-1',
    });
  });

  it('시간대 매물: 맞은 첫 서비스 외 N개 · 시작~끝 · 맞은 서비스 중 최대 할인율, 시간대 상세 주소', () => {
    const item = windowItem();
    expect(
      conditionAlertText({ item, services: item.services.slice(0, 2), conditionIds: [] }),
    ).toEqual({
      title: '(광고) 투리 · 조건에 맞는 매물이 올라왔어요',
      body: '샘플 헤어 · 여성 커트 외 1개 · 12/8(화) 14:00~18:00 · 최대 40% 할인. 알림 끄기: 내 정보 > 조건 알림',
      url: '/windows/window-1',
    });
  });

  it('시간대 매물에 맞은 서비스가 하나면 "외 N개"가 없고, 자정을 넘으면 끝에 (익일)', () => {
    const item = windowItem({
      startAt: kst('2026-12-08T22:00'),
      endAt: kst('2026-12-09T01:00'),
    });
    expect(conditionAlertText({ item, services: [item.services[2]], conditionIds: [] }).body).toBe(
      '샘플 헤어 · 뿌리 염색 · 12/8(화) 22:00~01:00(익일) · 최대 20% 할인. 알림 끄기: 내 정보 > 조건 알림',
    );
  });
});

describe('conditionListHref', () => {
  it('동네·업종·시간대·할인율을 목록 필터 주소로. 요일과 최소·최대 판매가는 넣지 않는다', () => {
    expect(
      conditionListHref(
        condition({
          category: 'hair',
          timeRanges: ['morning', 'evening'],
          minDiscountRate: 30,
          weekdays: [1],
          minSalePrice: 10000,
          maxSalePrice: 30000,
        }),
      ),
    ).toBe('/home/list?region=41273&category=hair&time=morning&time=evening&discount=30');
  });

  it('목록 필터에 넣을 것이 없으면 목록 첫 화면', () => {
    expect(conditionListHref(condition({ sigunguCode: null, maxSalePrice: 30000 }))).toBe(
      '/home/list',
    );
  });
});

describe('morningAlertText', () => {
  const a = condition({ id: 'a', category: 'hair' });
  const b = condition({ id: 'b', sigunguCode: '41271' });
  const match = (conditionIds: string[], discountRates: number[]): AlertMatch => ({
    item: slotItem(),
    services: discountRates.map((rate) => ({ name: '커트', salePrice: 20000, discountRate: rate })),
    conditionIds,
  });

  it('개수와 맞은 서비스의 최대 할인율, 주소는 맞은 매물이 가장 많은 조건의 목록', () => {
    expect(
      morningAlertText([match(['a'], [20]), match(['b'], [50, 10]), match(['b'], [30])], [a, b]),
    ).toEqual({
      title: '(광고) 투리 · 밤사이 조건에 맞는 매물 3개가 올라왔어요',
      body: '최대 50% 할인. 알림 끄기: 내 정보 > 조건 알림',
      url: '/home/list?region=41271',
    });
  });

  it('맞은 개수가 같으면 먼저 만든 조건', () => {
    expect(morningAlertText([match(['b'], [20]), match(['a'], [20])], [a, b]).url).toBe(
      '/home/list?region=41273&category=hair',
    );
  });
});
