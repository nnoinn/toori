// 회원 목록에서 고른 사람의 계산(A-109 ③). 기댓값: docs/stage3-spec.md A-109(머리 줄 체크 칸은 모든 쪽의 사람을 고른다, 12/23 nnoinn)

import { describe, expect, it } from 'vitest';

import { NO_PICKS, picksState, togglePick } from './user-picks';

const KIM = { id: 'a', name: '김하나' };
const LEE = { id: 'b', name: '이두리' };

describe('회원 목록에서 고른 사람', () => {
  it('고르면 이름까지 기억하고, 다시 누르면 그 사람만 풀린다', () => {
    const both = togglePick(togglePick(NO_PICKS, KIM), LEE);
    expect([...both]).toEqual([
      ['a', '김하나'],
      ['b', '이두리'],
    ]);
    expect([...togglePick(both, KIM)]).toEqual([['b', '이두리']]);
    // 앞에서 고른 묶음은 그대로다
    expect(both.size).toBe(2);
  });

  it('머리 줄은 모든 쪽의 사람을 다 골랐을 때만 모두이고, 한 쪽을 다 골라도 일부다', () => {
    expect(picksState(0, 45)).toBe('none');
    expect(picksState(20, 45)).toBe('some');
    expect(picksState(45, 45)).toBe('all');
    // 모두 고른 뒤 한 명이 탈퇴해 고를 수 있는 사람이 줄어도 모두다
    expect(picksState(45, 44)).toBe('all');
    // 고를 수 있는 사람이 없는 목록
    expect(picksState(0, 0)).toBe('none');
  });
});
