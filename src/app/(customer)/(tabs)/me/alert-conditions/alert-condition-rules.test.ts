import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import {
  ALERT_CONDITIONS_NEEDS_CONSENT,
  alertConditionsFullText,
  alertConditionsRowNote,
  alertConditionTags,
  EMPTY_ALERT_CONDITION,
  isEmptyAlertCondition,
  keepEditTarget,
  NIGHT_ALERT_CONSENT_LINES,
  NIGHT_ALERT_CONSENT_TITLE,
  NIGHT_ALERT_LABEL,
  normalizeAlertCondition,
  WEEKDAY_DISPLAY_ORDER,
  weekdayName,
  weekdaySummary,
  withCondition,
  type AlertConditionValues,
} from './alert-condition-rules';

// 조건 알림 설정(C-604, #721). 요일은 0 일 ~ 6 토, 빈 목록·null은 '상관없음'(연결 26 #750)
const none = EMPTY_ALERT_CONDITION;

describe('normalizeAlertCondition', () => {
  it('겹친 값은 하나로 줄이고 요일은 0~6, 시간대는 오전·오후·저녁 순서로 놓는다', () => {
    expect(
      normalizeAlertCondition({
        ...none,
        weekdays: [6, 0, 6],
        timeRanges: ['evening', 'morning', 'evening'],
      }),
    ).toEqual({ ...none, weekdays: [0, 6], timeRanges: ['morning', 'evening'] });
  });

  it('요일 7개를 모두 고르면 상관없음(빈 목록)이다', () => {
    expect(normalizeAlertCondition({ ...none, weekdays: [1, 2, 3, 4, 5, 6, 0] }).weekdays).toEqual(
      [],
    );
  });

  it('요일 6개는 그대로 둔다', () => {
    expect(normalizeAlertCondition({ ...none, weekdays: [1, 2, 3, 4, 5, 6] }).weekdays).toEqual([
      1, 2, 3, 4, 5, 6,
    ]);
  });

  it('시간대 3개를 모두 고르면 상관없음이고, 2개는 그대로 둔다', () => {
    expect(
      normalizeAlertCondition({ ...none, timeRanges: ['evening', 'afternoon', 'morning'] })
        .timeRanges,
    ).toEqual([]);
    expect(
      normalizeAlertCondition({ ...none, timeRanges: ['afternoon', 'morning'] }).timeRanges,
    ).toEqual(['morning', 'afternoon']);
  });

  it('요일·시간대 말고 다른 칸은 그대로 둔다', () => {
    const values: AlertConditionValues = {
      weekdays: [5],
      timeRanges: ['afternoon'],
      minSalePrice: 20000,
      maxSalePrice: 30000,
      sigunguCode: '41271',
      category: 'hair',
      minDiscountRate: 30,
    };
    expect(normalizeAlertCondition(values)).toEqual(values);
  });
});

/** 칸 하나만 고른 조건 */
const SINGLE_PICKS: [string, Partial<AlertConditionValues>][] = [
  ['요일', { weekdays: [0] }],
  ['시간대', { timeRanges: ['morning'] }],
  ['최저가', { minSalePrice: 20000 }],
  ['최고가', { maxSalePrice: 20000 }],
  ['동네', { sigunguCode: '41273' }],
  ['업종', { category: 'nail_lash' }],
  ['할인율', { minDiscountRate: 10 }],
];

describe('isEmptyAlertCondition', () => {
  it('모든 칸이 상관없음이면 비었다', () => {
    expect(isEmptyAlertCondition(none)).toBe(true);
  });

  it.each(SINGLE_PICKS)('%s 하나만 골라도 비지 않았다', (_, picked) => {
    expect(isEmptyAlertCondition({ ...none, ...picked })).toBe(false);
  });

  it('요일 7개나 시간대 3개를 모두 고른 것만 있으면 상관없음과 같아서 비었다', () => {
    expect(isEmptyAlertCondition({ ...none, weekdays: [0, 1, 2, 3, 4, 5, 6] })).toBe(true);
    expect(
      isEmptyAlertCondition({ ...none, timeRanges: ['morning', 'afternoon', 'evening'] }),
    ).toBe(true);
  });
});

describe('요일', () => {
  it('화면에는 월~일 순서로 놓는다', () => {
    expect(WEEKDAY_DISPLAY_ORDER.map(weekdayName).join('')).toBe('월화수목금토일');
  });

  it('월~금은 평일, 토·일은 주말로 줄인다(고른 순서와 상관없다)', () => {
    expect(weekdaySummary([5, 4, 3, 2, 1])).toBe('평일');
    expect(weekdaySummary([0, 6])).toBe('주말');
    expect(weekdaySummary([6, 0])).toBe('주말');
  });

  it('그 밖에는 월~일 순서로 잇는다', () => {
    expect(weekdaySummary([0, 3, 1])).toBe('월·수·일');
    expect(weekdaySummary([6])).toBe('토');
    expect(weekdaySummary([1, 2, 3, 4, 5, 6])).toBe('월·화·수·목·금·토');
    expect(weekdaySummary([5, 6, 0])).toBe('금·토·일');
  });

  it('고르지 않았으면 없다', () => {
    expect(weekdaySummary([])).toBeNull();
  });
});

describe('가격 꼬리표', () => {
  const priceTag = (maxSalePrice: number) => alertConditionTags({ ...none, maxSalePrice });

  it('직접 적은 최고가를 필터와 같은 글로 보인다(12/19 회의). 만 원 단위가 아니면 원 단위로 쓴다', () => {
    expect(priceTag(25000)).toEqual(['25,000원 이하']);
    expect(priceTag(70000)).toEqual(['7만 원 이하']);
  });

  it('최저가·최고가를 둘 다 적으면 범위로, 최저가만 적으면 "이상"으로 보인다(#932)', () => {
    const range = (minSalePrice: number, maxSalePrice: number | null) =>
      alertConditionTags({ ...none, minSalePrice, maxSalePrice });
    expect(range(20000, 50000)).toEqual(['2만~5만 원']);
    expect(range(15000, 30000)).toEqual(['15,000~30,000원']);
    expect(range(20000, null)).toEqual(['2만 원 이상']);
  });

  it('최저가가 최고가보다 크면 가격만 뺀다. "5만~3만 원"처럼 틀린 범위를 보여 주지 않는다', () => {
    const reversed = { ...none, minSalePrice: 50000, maxSalePrice: 30000 };
    expect(alertConditionTags({ ...reversed, weekdays: [6, 0], category: 'hair' })).toEqual([
      '주말',
      '미용실',
    ]);
    expect(alertConditionTags(reversed)).toEqual([]);
  });

  it('단추로 고르던 때 저장한 조건도 같은 글로 보인다(2만·3만·5만·10만 원)', () => {
    expect([20000, 30000, 50000, 100000].flatMap(priceTag)).toEqual([
      '2만 원 이하',
      '3만 원 이하',
      '5만 원 이하',
      '10만 원 이하',
    ]);
  });
});

describe('alertConditionTags', () => {
  it('요일·시간대·가격·동네·업종·할인율 순서로 줄인다', () => {
    expect(
      alertConditionTags({
        weekdays: [6, 0],
        timeRanges: ['evening'],
        minSalePrice: 20000,
        maxSalePrice: 30000,
        sigunguCode: '41271',
        category: 'hair',
        minDiscountRate: 30,
      }),
    ).toEqual(['주말', '저녁', '2만~3만 원', '안산시 상록구', '미용실', '할인 30% 이상']);
  });

  it('상관없음인 칸은 빼고, 시간대 여러 개는 잇는다', () => {
    expect(
      alertConditionTags({
        ...none,
        timeRanges: ['afternoon', 'morning'],
        category: 'nail_lash',
      }),
    ).toEqual(['오전·오후', '네일·속눈썹']);
  });

  it('할인율이 가장 큰 값이면 "이상"을 붙이지 않는다', () => {
    expect(alertConditionTags({ ...none, minDiscountRate: 50 })).toEqual(['할인 50%']);
  });

  it('요일 7개를 모두 고르면 요일은 보이지 않는다', () => {
    expect(
      alertConditionTags({ ...none, weekdays: [0, 1, 2, 3, 4, 5, 6], sigunguCode: '41273' }),
    ).toEqual(['안산시 단원구']);
  });

  it('동네 목록에 없는 코드는 그대로 보인다', () => {
    expect(alertConditionTags({ ...none, sigunguCode: '99999' })).toEqual(['99999']);
  });

  it('모두 상관없음이면 꼬리표가 없다', () => {
    expect(alertConditionTags(none)).toEqual([]);
  });
});

describe('문구', () => {
  it('밤에도 받기는 밤 9시~아침 8시(광고성 알림 야간 금지 시간)', () => {
    expect(NIGHT_ALERT_LABEL).toBe('밤 9시~아침 8시에도 받기');
  });

  it('밤에도 받기 동의 제목·설명이 동의 문구 7-1(야간 알림 수신 동의)과 줄마다 같다', () => {
    // 문서는 제목 다음 한 줄, 나머지는 "- " 목록이고 끝에 마침표가 없다. 화면은 줄마다 마침표로 끝난다
    const doc = readFileSync(join(process.cwd(), 'docs/legal/consent-texts.md'), 'utf8');
    const block = doc.split('### 7-1. ')[1].split('```')[1].split('\n').slice(1).filter(Boolean);
    const plain = (line: string) => line.replace(/^- /, '').replace(/\.$/, '');
    expect([NIGHT_ALERT_CONSENT_TITLE, ...NIGHT_ALERT_CONSENT_LINES].map(plain)).toEqual(
      block.map(plain),
    );
    expect(NIGHT_ALERT_CONSENT_TITLE).toBe('(선택) 야간 알림 수신 동의');
  });

  it('동의가 없을 때는 관심 동네·팔로우한 샵 새 매물 알림 동의를 받는다(#750)', () => {
    expect(ALERT_CONDITIONS_NEEDS_CONSENT).toBe(
      "조건 알림은 광고성 정보라서 '관심 동네·팔로우한 샵 새 매물 알림' 수신에 동의해야 받을 수 있어요.",
    );
  });

  it('최대 개수는 서버가 준 값으로 보여 준다', () => {
    expect(alertConditionsFullText(5)).toBe(
      '조건 알림은 5개까지 만들 수 있어요. 새로 만들려면 하나를 지워 주세요.',
    );
  });

  it('내 정보의 조건 알림 줄은 조건이 있으면 개수를 보여 준다', () => {
    expect(alertConditionsRowNote(2)).toBe('조건 2개 · 맞는 매물이 올라오면 바로 알려 드려요');
    expect(alertConditionsRowNote(1)).toBe('조건 1개 · 맞는 매물이 올라오면 바로 알려 드려요');
    expect(alertConditionsRowNote(0)).toBe('조건을 정해 두면 맞는 매물을 바로 알려 드려요');
    expect(alertConditionsRowNote(null)).toBe('맞는 매물이 올라오면 바로 알려 드려요');
  });
});

describe('keepEditTarget (서버에서 목록이 새로 왔을 때 열린 고르기 칸)', () => {
  const list = [{ id: 'a' }, { id: 'b' }];

  it('새 조건을 고르던 칸은 그대로 둔다. 다른 화면에 갔다 와도 고른 것이 지워지지 않는다', () => {
    expect(keepEditTarget({ kind: 'new' }, list)).toEqual({ kind: 'new' });
    expect(keepEditTarget({ kind: 'new' }, [])).toEqual({ kind: 'new' });
  });

  it('고치던 조건이 목록에 있으면 그대로 두고, 다른 탭이나 기기에서 지웠으면 닫는다', () => {
    expect(keepEditTarget({ kind: 'edit', id: 'b' }, list)).toEqual({ kind: 'edit', id: 'b' });
    expect(keepEditTarget({ kind: 'edit', id: 'b' }, [{ id: 'a' }])).toBeNull();
  });

  it('열린 칸이 없으면 그대로 없다', () => {
    expect(keepEditTarget(null, list)).toBeNull();
  });
});

describe('withCondition (저장한 조건을 목록에 넣기)', () => {
  const list = [
    { id: 'a', name: '하나' },
    { id: 'b', name: '둘' },
  ];

  it('새 조건은 맨 뒤에 더한다', () => {
    expect(withCondition(list, { id: 'c', name: '셋' })).toEqual([
      ...list,
      { id: 'c', name: '셋' },
    ]);
  });

  it('고친 조건은 그 자리에서 바꾼다. 서버의 새 목록에 이미 들어온 새 조건도 두 번 보이지 않는다', () => {
    expect(withCondition(list, { id: 'a', name: '고침' })).toEqual([
      { id: 'a', name: '고침' },
      { id: 'b', name: '둘' },
    ]);
  });
});
