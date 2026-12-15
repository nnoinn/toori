// 여러 줄 고르기(공통 UI row-checks, 12/15 nnoinn)의 계산. 고른 것은 보이는 줄로만 세고, '전체 선택'은 보이는 줄을 모두 고르거나 푼다.
// 기댓값의 근거: docs/stage3-spec.md A-112 '목록 쓰는 법'(체크 칸과 '전체 선택'), 흔한 목록의 전체 선택(일부만 골랐으면 모두 고름)

import { describe, expect, it } from 'vitest';

import {
  allCheckedState,
  checkedInOrder,
  toggleAllChecked,
  toggleChecked,
} from './row-checks-rules';

const IDS = ['a', 'b', 'c'];

describe('여러 줄 고르기 계산 (공통 UI row-checks)', () => {
  it('고른 줄은 보이는 줄 순서대로 세고, 사라진 줄은 뺀다', () => {
    expect(checkedInOrder(IDS, new Set(['c', 'a']))).toEqual(['a', 'c']);
    // 새로 읽어 b·c가 사라지면 a만 남는다
    expect(checkedInOrder(['a'], new Set(['a', 'b', 'c']))).toEqual(['a']);
    expect(checkedInOrder([], new Set(['a']))).toEqual([]);
  });

  it('줄 하나를 누르면 고르고, 다시 누르면 풀며, 받은 묶음은 바꾸지 않는다', () => {
    const before = new Set(['a']);
    const added = toggleChecked(before, 'b');
    expect([...added].sort()).toEqual(['a', 'b']);
    expect([...toggleChecked(added, 'a')]).toEqual(['b']);
    expect([...before]).toEqual(['a']);
  });

  it("'전체 선택' 모양: 안 고름·일부·모두. 보이는 줄이 없으면 안 고름이다", () => {
    expect(allCheckedState(IDS, new Set())).toBe('none');
    expect(allCheckedState(IDS, new Set(['b']))).toBe('some');
    expect(allCheckedState(IDS, new Set(IDS))).toBe('all');
    // 보이지 않는 줄을 고른 것은 세지 않는다
    expect(allCheckedState(IDS, new Set(['x']))).toBe('none');
    expect(allCheckedState(['a'], new Set(['a', 'x']))).toBe('all');
    expect(allCheckedState([], new Set(['a']))).toBe('none');
  });

  it("'전체 선택'을 누르면 모두 고르고(일부만 골랐어도), 모두 골라져 있으면 모두 푼다", () => {
    expect([...toggleAllChecked(IDS, new Set())]).toEqual(IDS);
    expect([...toggleAllChecked(IDS, new Set(['b']))]).toEqual(IDS);
    expect([...toggleAllChecked(IDS, new Set(IDS))]).toEqual([]);
    // 보이는 줄이 없으면 고를 것이 없다
    expect([...toggleAllChecked([], new Set())]).toEqual([]);
  });
});
