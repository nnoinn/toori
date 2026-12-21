// 전체 점검으로 쉰 예약 작업 알아보기와 따라잡을 때(A-117, OPS-22). 기댓값의 근거: docs/stage3-spec.md A-117 '예약 작업(cron)'과
// 알림 규칙(밤 9시~아침 8시에는 보내지 않는다, C-601), 주간 권유는 월요일 시작 주(S-411).

import { describe, expect, it } from 'vitest';

import { lastPausedAt, shouldCatchUp, trailingPause } from './pause-rules';
import { isPaused } from './paused';

const kst = (text: string) => new Date(`2026-12-${text}+09:00`);
const paused = (startedAt: Date) => ({ startedAt, summary: { paused: true } });
const ran = (startedAt: Date) => ({ startedAt, summary: { sent: 1 } });
// 도는 중이거나 실패한 실행
const empty = (startedAt: Date) => ({ startedAt, summary: null });

const [A, B, C, D] = [kst('17T13:00'), kst('18T13:00'), kst('19T13:00'), kst('20T13:00')];

describe('isPaused', () => {
  it('아무 일도 하지 않은 실행만 쉰 것이다. 결제만 멈춤에 주문·취소 정리만 쉰 실행은 아니다', () => {
    expect(isPaused({ paused: true })).toBe(true);
    for (const summary of [
      { paused: true, windowHolds: 1 },
      { paused: false },
      { paused: 'yes' },
      { sent: 1 },
      {},
      null,
      undefined,
      'paused',
    ]) {
      expect([summary, isPaused(summary)]).toEqual([summary, false]);
    }
  });
});

describe('trailingPause: 가장 최근 실행까지 이어서 쉰 구간', () => {
  it('이어서 쉰 첫 실행과 마지막 실행 시각을 준다', () => {
    expect(trailingPause([paused(D), paused(C), ran(B), paused(A)])).toEqual({ first: C, last: D });
    expect(trailingPause([paused(D), ran(C)])).toEqual({ first: D, last: D });
    expect(trailingPause([paused(D), paused(C)])).toEqual({ first: C, last: D });
  });

  it('쉰 뒤에 한 번이라도 돌았으면(실패했거나 도는 중이어도) 없다. 그래서 따라잡기는 한 번만 한다', () => {
    expect(trailingPause([ran(D), paused(C)])).toBeNull();
    expect(trailingPause([empty(D), paused(C)])).toBeNull();
    expect(trailingPause([])).toBeNull();
  });
});

describe('lastPausedAt: 가장 최근에 쉰 시각', () => {
  it('그 뒤에 평소처럼 돈 실행이 있어도 찾는다', () => {
    expect(lastPausedAt([ran(D), empty(C), paused(B), paused(A)])).toEqual(B);
    expect(lastPausedAt([ran(D), empty(C)])).toBeNull();
  });
});

describe('shouldCatchUp: 점검이 끝난 뒤 쉰 작업을 돌릴지', () => {
  // 12/20은 일요일, 12/21은 월요일
  it('정산 묶기는 밤이어도, 날이 바뀌었어도 돌린다(지급일 다음 날에도 그 지급일로 묶는다)', () => {
    expect(shouldCatchUp('settlement-batch', kst('17T00:30'), kst('17T04:00'))).toBe(true);
    expect(shouldCatchUp('settlement-batch', kst('17T00:30'), kst('18T00:05'))).toBe(true);
  });

  it('새 매물 알림은 같은 날 밤 9시 전까지만 돌린다', () => {
    expect(shouldCatchUp('slot-digest', kst('17T13:00'), kst('17T14:05'))).toBe(true);
    expect(shouldCatchUp('slot-digest', kst('17T13:00'), kst('17T20:59'))).toBe(true);
    expect(shouldCatchUp('slot-digest', kst('17T13:00'), kst('17T21:00'))).toBe(false);
    // 다음 날은 오후 1시 실행이 쉰 날 것까지 보낸다
    expect(shouldCatchUp('slot-digest', kst('17T13:00'), kst('18T09:00'))).toBe(false);
  });

  it('주간 권유는 같은 주 안에서, 밤이 아닐 때 돌린다. 밤이면 아침 8시까지 기다린다', () => {
    expect(shouldCatchUp('weekly-suggest', kst('21T10:00'), kst('21T12:00'))).toBe(true);
    expect(shouldCatchUp('weekly-suggest', kst('21T10:00'), kst('21T23:00'))).toBe(false);
    expect(shouldCatchUp('weekly-suggest', kst('21T10:00'), kst('22T07:59'))).toBe(false);
    expect(shouldCatchUp('weekly-suggest', kst('21T10:00'), kst('22T08:00'))).toBe(true);
    expect(shouldCatchUp('weekly-suggest', kst('21T10:00'), kst('27T12:00'))).toBe(true);
    expect(shouldCatchUp('weekly-suggest', kst('21T10:00'), kst('28T09:00'))).toBe(false);
  });
});
