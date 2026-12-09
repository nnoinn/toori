// 손님이 고른 추가 요금 옵션 확인 pickExtraOptions·optionIdsSchema (S-111 ②, #659 4장). 계산만 하는 함수라 DB 없이 돈다.

import { describe, expect, it } from 'vitest';

import { EXTRA_OPTIONS_PER_MENU } from '@/server/policy/extra-options';

import { optionIdsSchema, pickExtraOptions } from './options';

const LONG = { id: 'opt-long', name: '기장 추가(어깨 아래)', amount: 5_000, group: '기장' };
const LONGER = { id: 'opt-longer', name: '기장 추가(허리 아래)', amount: 10_000, group: '기장' };
const CLINIC = { id: 'opt-clinic', name: '클리닉', amount: 3_000 };
const PARTS = { id: 'opt-parts', name: '파츠', amount: 2_000, group: '' };
const OPTIONS = [LONG, LONGER, CLINIC, PARTS];

describe('pickExtraOptions', () => {
  it('고른 id를 매물의 옵션 줄로 바꾸고 금액을 더한다. 줄은 보낸 순서가 아니라 매물에 적힌 순서', () => {
    expect(pickExtraOptions(OPTIONS, ['opt-clinic', 'opt-long'])).toEqual({
      options: [LONG, CLINIC],
      optionsAmount: 8_000,
    });
  });

  it('아무것도 안 고르면 빈 줄과 0원', () => {
    expect(pickExtraOptions(OPTIONS, [])).toEqual({ options: [], optionsAmount: 0 });
    expect(pickExtraOptions([], [])).toEqual({ options: [], optionsAmount: 0 });
  });

  it('묶음은 하나만 고를 수 있고, 안 골라도 된다. 묶음이 없거나 빈 이름인 옵션은 몇 개든 고를 수 있다', () => {
    expect(pickExtraOptions(OPTIONS, ['opt-longer'])?.optionsAmount).toBe(10_000);
    expect(pickExtraOptions(OPTIONS, ['opt-clinic', 'opt-parts'])?.optionsAmount).toBe(5_000);
    expect(
      pickExtraOptions([CLINIC, { ...CLINIC, id: 'opt-clinic-2' }], ['opt-clinic', 'opt-clinic-2']),
    ).not.toBeNull();
    expect(
      pickExtraOptions([PARTS, { ...PARTS, id: 'opt-parts-2' }], ['opt-parts', 'opt-parts-2']),
    ).not.toBeNull();
  });

  it.each<[string, string[]]>([
    ['매물에 없는 id', ['opt-perm']],
    ['있는 id와 없는 id를 섞음', ['opt-clinic', 'opt-perm']],
    ['같은 id 두 번', ['opt-clinic', 'opt-clinic']],
    ['같은 묶음에서 둘', ['opt-long', 'opt-longer']],
  ])('%s → null', (_, optionIds) => {
    expect(pickExtraOptions(OPTIONS, optionIds)).toBeNull();
  });
});

describe('optionIdsSchema', () => {
  it('빈 목록과 메뉴 하나의 옵션 줄 수까지 받는다', () => {
    expect(optionIdsSchema.safeParse([]).success).toBe(true);
    const most = Array.from({ length: EXTRA_OPTIONS_PER_MENU }, (_, i) => `opt-${i}`);
    expect(optionIdsSchema.safeParse(most).success).toBe(true);
    expect(optionIdsSchema.safeParse([...most, 'opt-more']).success).toBe(false);
  });

  it.each([
    ['빈 id', ['']],
    ['100자보다 긴 id', ['x'.repeat(101)]],
    ['문자열이 아닌 id', [1]],
    ['목록이 아님', 'opt-long'],
  ])('%s → 실패', (_, input) => {
    expect(optionIdsSchema.safeParse(input).success).toBe(false);
  });
});
