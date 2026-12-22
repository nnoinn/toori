// 조건 알림 입력 검사와 정리(C-604, 연결 26 #750). DB 없이 돈다.

import { describe, expect, it } from 'vitest';

import { fail, ok } from '@/lib/result';

import {
  isEmptyCondition,
  parseAlertConditionInput,
  type ParsedAlertCondition,
} from './alert-condition-rules';

const EMPTY: ParsedAlertCondition = {
  weekdays: [],
  timeRanges: [],
  minSalePrice: null,
  maxSalePrice: null,
  sigunguCode: null,
  category: null,
  minDiscountRate: null,
};
const SANGNOK = '41271';

const invalid = fail('INVALID_INPUT', '조건을 다시 골라 주세요');

describe('parseAlertConditionInput', () => {
  it('모든 칸을 고른 조건을 그대로 받고, 요일·시간대는 겹침을 없애 목록 순서로 맞춘다', () => {
    expect(
      parseAlertConditionInput({
        weekdays: [6, 0, 3, 6],
        timeRanges: ['evening', 'morning', 'evening'],
        minSalePrice: 10000,
        maxSalePrice: 30000,
        sigunguCode: SANGNOK,
        category: 'nail_lash',
        minDiscountRate: 30,
      }),
    ).toEqual(
      ok({
        weekdays: [0, 3, 6],
        timeRanges: ['morning', 'evening'],
        minSalePrice: 10000,
        maxSalePrice: 30000,
        sigunguCode: SANGNOK,
        category: 'nail_lash',
        minDiscountRate: 30,
      }),
    );
  });

  it('한 칸만 골라도 된다(나머지는 상관없음)', () => {
    for (const one of [
      { weekdays: [1] },
      { timeRanges: ['afternoon'] },
      { minSalePrice: 1 },
      { maxSalePrice: 1 },
      { sigunguCode: SANGNOK },
      { category: 'hair' },
      { minDiscountRate: 10 },
      { minDiscountRate: 50 },
    ]) {
      expect(parseAlertConditionInput({ ...EMPTY, ...one })).toEqual(ok({ ...EMPTY, ...one }));
    }
  });

  it('모든 칸이 상관없음이면 EMPTY_CONDITION(#750 Q2)', () => {
    expect(parseAlertConditionInput(EMPTY)).toEqual(
      fail('EMPTY_CONDITION', '조건을 하나 이상 골라 주세요'),
    );
  });

  it('최소 판매가가 최대보다 크면 INVALID_PRICE_RANGE(같으면 받는다, #932)', () => {
    expect(
      parseAlertConditionInput({ ...EMPTY, minSalePrice: 30001, maxSalePrice: 30000 }),
    ).toEqual(fail('INVALID_PRICE_RANGE', '최저가는 최고가보다 클 수 없어요'));
    const same = { ...EMPTY, minSalePrice: 30000, maxSalePrice: 30000 };
    expect(parseAlertConditionInput(same)).toEqual(ok(same));
  });

  it('최소 판매가 칸을 안 보내면 상관없음(null)으로 받는다', () => {
    const withoutMin = { ...EMPTY, minSalePrice: undefined, maxSalePrice: 30000 };
    expect(parseAlertConditionInput(withoutMin)).toEqual(
      ok({ ...EMPTY, minSalePrice: null, maxSalePrice: 30000 }),
    );
  });

  it('동네 고르기 목록에 없는 동네면 INVALID_REGION', () => {
    expect(parseAlertConditionInput({ ...EMPTY, sigunguCode: '99999' })).toEqual(
      fail('INVALID_REGION', '고를 수 없는 동네예요'),
    );
  });

  it('목록에 없는 요일·시간대·업종·할인율, 1 미만이거나 정수가 아닌 최소·최대 판매가는 INVALID_INPUT', () => {
    for (const wrong of [
      { weekdays: [7] },
      { weekdays: [-1] },
      { weekdays: [1.5] },
      { timeRanges: ['night'] },
      { category: 'spa' },
      { minDiscountRate: 15 },
      { minDiscountRate: 0 },
      { minDiscountRate: 60 },
      { minSalePrice: 0 },
      { minSalePrice: -1000 },
      { minSalePrice: 1000.5 },
      { minSalePrice: 2_147_483_648 },
      { maxSalePrice: 0 },
      { maxSalePrice: -1000 },
      { maxSalePrice: 1000.5 },
      { maxSalePrice: 2_147_483_648 },
      { sigunguCode: '41271000000' },
    ]) {
      expect(parseAlertConditionInput({ ...EMPTY, ...wrong }), JSON.stringify(wrong)).toEqual(
        invalid,
      );
    }
  });

  it('칸이 빠졌거나 모양이 다르면 INVALID_INPUT', () => {
    expect(parseAlertConditionInput({ ...EMPTY, weekdays: undefined })).toEqual(invalid);
    expect(parseAlertConditionInput({ ...EMPTY, minSalePrice: '10000' })).toEqual(invalid);
    expect(parseAlertConditionInput({ ...EMPTY, maxSalePrice: '30000' })).toEqual(invalid);
    expect(parseAlertConditionInput({ ...EMPTY, weekdays: 1 })).toEqual(invalid);
    expect(parseAlertConditionInput(null)).toEqual(invalid);
  });

  it('요일·시간대가 지나치게 길면 INVALID_INPUT', () => {
    expect(parseAlertConditionInput({ ...EMPTY, weekdays: Array(15).fill(1) })).toEqual(invalid);
    expect(parseAlertConditionInput({ ...EMPTY, timeRanges: Array(7).fill('morning') })).toEqual(
      invalid,
    );
  });
});

describe('isEmptyCondition', () => {
  it('모든 칸이 비어야 true', () => {
    expect(isEmptyCondition(EMPTY)).toBe(true);
    expect(isEmptyCondition({ ...EMPTY, weekdays: [0] })).toBe(false);
    expect(isEmptyCondition({ ...EMPTY, timeRanges: ['morning'] })).toBe(false);
    expect(isEmptyCondition({ ...EMPTY, minSalePrice: 1 })).toBe(false);
    expect(isEmptyCondition({ ...EMPTY, maxSalePrice: 1 })).toBe(false);
    expect(isEmptyCondition({ ...EMPTY, sigunguCode: SANGNOK })).toBe(false);
    expect(isEmptyCondition({ ...EMPTY, category: 'hair' })).toBe(false);
    expect(isEmptyCondition({ ...EMPTY, minDiscountRate: 10 })).toBe(false);
  });
});
