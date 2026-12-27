// 전체 점검으로 쉰 예약 작업 알아보기와 따라잡을 때(A-117, OPS-22). 기댓값의 근거: docs/stage3-spec.md A-117 '예약 작업(cron)'과
// 알림 규칙(밤 9시~아침 8시에는 보내지 않는다, C-601), 주간 권유는 월요일 시작 주(S-411).

import { describe, expect, it } from 'vitest';

import {
  digestDueAt,
  lastPausedAt,
  shouldCatchUp,
  shouldContinueDigest,
  trailingPause,
} from './pause-rules';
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

/** 새 매물 알림 작업의 실행. left는 다음 차례로 넘긴 수다 */
const digestRun = (startedAt: Date, digest: number, consentRecheck = 0) => ({
  startedAt,
  summary: { digest: { sent: 1, left: digest }, consentRecheck: { sent: 0, left: consentRecheck } },
});
/** 새 매물 알림만 실패한 실행 */
const digestFailed = (startedAt: Date) => ({
  startedAt,
  summary: { digest: { stepError: 'Error: read failed' }, consentRecheck: { sent: 0, left: 0 } },
});

describe('shouldContinueDigest: 시간이 모자라 남긴 새 매물 알림을 이어서 할지 (NOTI-28)', () => {
  const NOW = kst('17T13:10');

  it('오늘 가장 최근 실행이 남긴 사람이 있으면 이어서 한다. 동의 확인 알림만 남아도 같다', () => {
    expect(shouldContinueDigest([digestRun(kst('17T13:00'), 701)], NOW)).toBe(true);
    expect(shouldContinueDigest([digestRun(kst('17T13:00'), 0, 3)], NOW)).toBe(true);
    expect(shouldContinueDigest([digestRun(kst('17T13:00'), 0)], NOW)).toBe(false);
    // 이어서 해서 모두 끝냈다
    expect(
      shouldContinueDigest([digestRun(kst('17T13:05'), 0), digestRun(kst('17T13:00'), 701)], NOW),
    ).toBe(false);
  });

  it('이어서 하던 실행이 실패했거나 끊겼으면 그 앞의 실행이 남긴 것을 이어서 한다', () => {
    const first = digestRun(kst('17T13:00'), 701);
    expect(shouldContinueDigest([empty(kst('17T13:05')), first], NOW)).toBe(true);
    expect(shouldContinueDigest([digestFailed(kst('17T13:05')), first], NOW)).toBe(true);
    // 처음부터 실패한 날은 이어서 하지 않는다. 다음 날 오후 1시에 새로 한다
    expect(shouldContinueDigest([digestFailed(kst('17T13:00'))], NOW)).toBe(false);
    expect(shouldContinueDigest([empty(kst('17T13:00'))], NOW)).toBe(false);
  });

  it('남은 수를 적지 않던 예전 기록과 쉰 기록에는 하지 않는다', () => {
    expect(
      shouldContinueDigest([{ startedAt: kst('17T13:00'), summary: { digest: { sent: 1 } } }], NOW),
    ).toBe(false);
    expect(shouldContinueDigest([paused(kst('17T13:00'))], NOW)).toBe(false);
    expect(shouldContinueDigest([], NOW)).toBe(false);
  });

  it('같은 날 밤 9시 전까지만 한다', () => {
    const runs = [digestRun(kst('17T13:00'), 701)];
    expect(shouldContinueDigest(runs, kst('17T20:59'))).toBe(true);
    expect(shouldContinueDigest(runs, kst('17T21:00'))).toBe(false);
    expect(shouldContinueDigest(runs, kst('18T09:00'))).toBe(false);
  });
});

describe('digestDueAt: 새 매물 알림을 보냈어야 할 시각', () => {
  const NOW = kst('20T13:10');
  const first = kst('20T13:00');

  it('평소에는 지금이다. 어제 남긴 사람이 있어도 오늘 알림은 오늘 것이다', () => {
    expect(digestDueAt([], NOW)).toEqual(NOW);
    expect(digestDueAt([digestRun(C, 0)], NOW)).toEqual(NOW);
    expect(digestDueAt([digestRun(C, 701)], NOW)).toEqual(NOW);
    expect(digestDueAt([empty(C)], NOW)).toEqual(NOW);
  });

  it('이어서 쉬었으면 그 첫 차례다(A-117)', () => {
    expect(digestDueAt([paused(C), paused(B), digestRun(A, 0)], NOW)).toEqual(B);
  });

  it('오늘 남긴 사람에게 이어서 보낼 때는 그 첫 차례다. 사이에 끊긴 실행이 있어도 같다(NOTI-28)', () => {
    const runs = [empty(kst('20T13:05')), digestRun(first, 701), digestRun(C, 0)];
    expect(digestDueAt(runs, NOW)).toEqual(first);
    // 쉰 뒤에 돌린 실행이 다 보내지 못했으면 쉰 첫 차례까지 거슬러 간다
    expect(digestDueAt([digestRun(first, 701), paused(C), digestRun(B, 0)], NOW)).toEqual(C);
  });

  it('오늘 다 보낸 뒤 다시 돌면(동의 확인만 남음) 지금이다', () => {
    expect(digestDueAt([digestRun(first, 0, 3), digestRun(C, 0)], NOW)).toEqual(NOW);
  });
});
