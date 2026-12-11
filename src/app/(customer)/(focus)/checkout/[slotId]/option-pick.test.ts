import { describe, expect, it } from 'vitest';

import type { ExtraOption } from '@/db/schema/shops';

import { pickedIdInGroup, pickedOptions, pickInGroup, toggleOption } from './option-pick';

// 원장님이 적은 순서: 기장 묶음 둘, 따로 고르는 옵션 둘, 숱 묶음 둘
const OPTIONS: ExtraOption[] = [
  { id: 'shoulder', name: '어깨 아래 기장', amount: 5000, group: '기장' },
  { id: 'chest', name: '가슴 아래 기장', amount: 10000, group: '기장' },
  { id: 'scalp', name: '두피 스케일링', amount: 8000 },
  { id: 'clinic', name: '클리닉 트리트먼트', amount: 10000 },
  { id: 'thick', name: '숱 많음', amount: 3000, group: '숱' },
  { id: 'very-thick', name: '숱 아주 많음', amount: 6000, group: '숱' },
];

describe('예약 확인 옵션 고르기 (S-111 ②)', () => {
  it('하나만 고르기 묶음은 하나만: 같은 묶음의 전에 고른 것은 빠지고 다른 묶음·묶음 밖은 그대로다', () => {
    const selected = ['shoulder', 'scalp', 'thick'];
    expect(pickInGroup(OPTIONS, selected, '기장', 'chest')).toEqual(['chest', 'scalp', 'thick']);
  });

  it("'고르지 않음'이면 그 묶음만 비운다(🟡 묶음도 고르지 않아도 된다)", () => {
    expect(pickInGroup(OPTIONS, ['chest', 'clinic', 'very-thick'], '기장', null)).toEqual([
      'clinic',
      'very-thick',
    ]);
  });

  it('묶음 밖 옵션은 여러 개를 켜고 끌 수 있다', () => {
    const two = toggleOption(OPTIONS, toggleOption(OPTIONS, [], 'scalp', true), 'clinic', true);
    expect(two).toEqual(['scalp', 'clinic']);
    expect(toggleOption(OPTIONS, two, 'scalp', false)).toEqual(['clinic']);
  });

  it('묶음 옵션을 체크로 켜도 같은 묶음에서는 하나만 남는다', () => {
    expect(toggleOption(OPTIONS, ['shoulder', 'scalp'], 'chest', true)).toEqual(['chest', 'scalp']);
  });

  it('고른 순서와 상관없이 늘 원장님이 적은 순서다', () => {
    let selected: string[] = [];
    for (const id of ['very-thick', 'clinic', 'shoulder']) {
      selected = toggleOption(OPTIONS, selected, id, true);
    }
    expect(selected).toEqual(['shoulder', 'clinic', 'very-thick']);
  });

  it('매물에 없는 id는 고르지 않고, 다른 묶음의 옵션을 묶음 고르기로 넣지 않는다', () => {
    expect(toggleOption(OPTIONS, ['gone'], 'missing', true)).toEqual([]);
    expect(pickInGroup(OPTIONS, [], '기장', 'thick')).toEqual([]);
  });

  it('묶음 이름 앞뒤 공백은 같은 묶음으로 본다(매물 상세 보이기와 같다)', () => {
    const spaced: ExtraOption[] = [
      { id: 'a', name: '어깨 아래', amount: 5000, group: ' 기장' },
      { id: 'b', name: '가슴 아래', amount: 10000, group: '기장 ' },
    ];
    expect(toggleOption(spaced, ['a'], 'b', true)).toEqual(['b']);
    expect(pickedIdInGroup(spaced, ['b'], '기장')).toBe('b');
  });

  it('묶음에서 고른 옵션 id를 알려 주고, 없으면 null이다', () => {
    expect(pickedIdInGroup(OPTIONS, ['clinic', 'very-thick'], '숱')).toBe('very-thick');
    expect(pickedIdInGroup(OPTIONS, ['clinic'], '기장')).toBeNull();
  });

  it('고른 옵션 줄은 적은 순서로 이름·금액을 그대로 준다', () => {
    expect(pickedOptions(OPTIONS, ['clinic', 'shoulder'])).toEqual([OPTIONS[0], OPTIONS[3]]);
    expect(pickedOptions(OPTIONS, [])).toEqual([]);
  });
});
