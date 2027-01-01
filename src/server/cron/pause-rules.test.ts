// 전체 점검으로 쉰 예약 작업 알아보기와 따라잡을 때(A-117, OPS-22). 기댓값의 근거: docs/stage3-spec.md A-117 '예약 작업(cron)'과
// 알림 규칙(밤 9시~아침 8시에는 보내지 않는다, C-601), 주간 권유는 월요일 시작 주(S-411).

import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import { WEEKLY_SUGGEST_HOUR } from '@/server/policy/cron';

import {
  digestDueAt,
  lastPausedAt,
  settlementResume,
  shouldCatchUp,
  shouldContinueDigest,
  shouldContinueWeeklySuggest,
  trailingPause,
  weeklySuggestResume,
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
const digestRun = (startedAt: Date, digest: number, consentRecheck = 0, feeGradeNotices = 0) => ({
  startedAt,
  summary: {
    digest: { sent: 1, left: digest },
    consentRecheck: { sent: 0, left: consentRecheck },
    feeGradeNotices: { sent: 0, left: feeGradeNotices },
  },
});
/** 새 매물 알림만 실패한 실행 */
const digestFailed = (startedAt: Date) => ({
  startedAt,
  summary: { digest: { stepError: 'Error: read failed' }, consentRecheck: { sent: 0, left: 0 } },
});

describe('shouldContinueDigest: 시간이 모자라 남긴 새 매물 알림을 이어서 할지 (NOTI-28)', () => {
  const NOW = kst('17T13:10');

  it('오늘 가장 최근 실행이 남긴 사람이 있으면 이어서 한다. 동의 확인 알림이나 수수료 등급 알림만 남아도 같다', () => {
    expect(shouldContinueDigest([digestRun(kst('17T13:00'), 701)], NOW)).toBe(true);
    expect(shouldContinueDigest([digestRun(kst('17T13:00'), 0, 3)], NOW)).toBe(true);
    expect(shouldContinueDigest([digestRun(kst('17T13:00'), 0, 0, 2)], NOW)).toBe(true);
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

describe('주간 권유가 시간이 모자라 남긴 샵을 이어서 하기 (NOTI-30)', () => {
  // 12/21은 월요일, 12/27은 그 주의 일요일
  const FIRST = kst('21T10:00');
  const NOW = kst('21T10:10');
  const suggestRun = (startedAt: Date, left: number, lastShopId: string | null) => ({
    startedAt,
    ok: true,
    summary: { suggest: { sent: 1, left, lastShopId }, pushQueue: { left: 9 } },
  });
  const failed = (startedAt: Date) => ({
    startedAt,
    summary: { suggest: { stepError: 'TypeError: boom' }, pushQueue: { left: 9 } },
  });

  it('이번 주 가장 최근 실행이 남긴 샵이 있으면 마지막으로 본 샵 다음부터 한다. 한 곳도 보지 못했으면 처음부터다', () => {
    expect(weeklySuggestResume([suggestRun(FIRST, 13, 's-9')], NOW)).toEqual({ after: 's-9' });
    expect(weeklySuggestResume([suggestRun(FIRST, 23, null)], NOW)).toEqual({ after: null });
    const later = suggestRun(kst('21T10:05'), 3, 's-19');
    expect(weeklySuggestResume([later, suggestRun(FIRST, 13, 's-9')], NOW)).toEqual({
      after: 's-19',
    });
  });

  it('모두 했으면 이어서 하지 않는다. 푸시만 남은 것은 리마인드 작업이 보낸다', () => {
    const done = suggestRun(kst('21T10:05'), 0, 's-22');
    expect(weeklySuggestResume([done, suggestRun(FIRST, 13, 's-9')], NOW)).toBeNull();
    expect(weeklySuggestResume([], NOW)).toBeNull();
  });

  it('이어서 하던 실행이 실패했거나 끊겼거나 쉬었으면 그 앞의 실행 다음부터 한다', () => {
    const first = suggestRun(FIRST, 13, 's-9');
    for (const broken of [empty, failed, paused]) {
      expect(weeklySuggestResume([broken(kst('21T10:05')), first], NOW)).toEqual({ after: 's-9' });
    }
    // 통째로 실패한 주는 이어서 할 곳이 없다. 처음부터 다시 할지는 아래 describe가 본다
    expect(weeklySuggestResume([failed(FIRST)], NOW)).toBeNull();
    // 남은 수를 적지 않던 예전 기록
    expect(weeklySuggestResume([ran(FIRST)], NOW)).toBeNull();
  });

  it('같은 주 안에서만, 밤 9시~아침 8시를 빼고 한다', () => {
    const runs = [suggestRun(FIRST, 13, 's-9')];
    const at = (text: string) => shouldContinueWeeklySuggest(runs, kst(text));
    expect(at('21T10:05')).toBe(true);
    expect(at('21T20:59')).toBe(true);
    expect(at('21T21:00')).toBe(false);
    expect(at('22T07:59')).toBe(false);
    expect(at('22T08:00')).toBe(true);
    expect(at('27T20:59')).toBe(true);
    // 다음 주 월요일 10시 실행은 처음 샵부터 새로 한다
    expect(at('28T09:00')).toBe(false);
    expect(weeklySuggestResume(runs, kst('28T10:00'))).toBeNull();
  });
});

describe('주간 권유가 통째로 실패한 날 처음부터 다시 하기 (NOTI-30, 12/29 nnoinn)', () => {
  // 12/21은 월요일, 12/22는 화요일
  const FIRST = kst('21T10:00');
  type Run = Parameters<typeof shouldContinueWeeklySuggest>[0][number];
  const run = (startedAt: Date, ok: boolean | null, summary: unknown = null): Run => ({
    startedAt,
    ok,
    summary,
  });
  const again = (runs: readonly Run[], text: string) =>
    shouldContinueWeeklySuggest(runs, kst(text));
  const stepFailed = { suggest: { stepError: 'TypeError: boom' }, pushQueue: { left: 9 } };

  it('실패로 끝났으면 다음 5분 차례부터 그날 밤 9시 전까지 다시 한다. 다음 날로 넘어가지 않는다', () => {
    // 작업이 통째로 던진 기록과, 권유만 실패하고 푸시는 보낸 기록
    for (const failed of [run(FIRST, false), run(FIRST, false, stepFailed)]) {
      expect(again([failed], '21T10:05')).toBe(true);
      expect(again([failed], '21T20:59')).toBe(true);
      expect(again([failed], '21T21:00')).toBe(false);
      expect(again([failed], '22T08:00')).toBe(false);
    }
  });

  it('다시 한 것도 실패하면 또 하고, 성공하면 그만한다', () => {
    const first = run(FIRST, false);
    expect(again([run(kst('21T10:05'), false), first], '21T10:10')).toBe(true);
    const done = run(kst('21T10:10'), true, { suggest: { sent: 3, left: 0, lastShopId: 's-3' } });
    expect(again([done, run(kst('21T10:05'), false), first], '21T10:15')).toBe(false);
  });

  it('끝난 기록이 없으면 아직 도는 중일 수 있어서 시작하고 10분을 기다린다', () => {
    const open = run(FIRST, null);
    expect(again([open], '21T10:05')).toBe(false);
    expect(again([open], '21T10:09:59')).toBe(false);
    expect(again([open], '21T10:10')).toBe(true);
    // 앞이 실패했어도 지금 다시 하는 중이면 겹쳐 돌리지 않는다
    expect(again([run(kst('21T10:05'), null), run(FIRST, false)], '21T10:10')).toBe(false);
  });

  it('월요일인데 이번 주 실행 기록이 아예 없으면 10시 10분부터 한다. 다른 요일에는 하지 않는다', () => {
    const lastWeek = run(kst('14T10:00'), true, { suggest: { left: 0, lastShopId: 's-3' } });
    for (const runs of [[], [lastWeek]]) {
      expect(again(runs, '21T09:00')).toBe(false);
      expect(again(runs, '21T10:09:59')).toBe(false);
      expect(again(runs, '21T10:10')).toBe(true);
      expect(again(runs, '21T20:59')).toBe(true);
      expect(again(runs, '21T21:00')).toBe(false);
      expect(again(runs, '22T10:10')).toBe(false);
      expect(again(runs, '27T10:10')).toBe(false);
    }
  });

  it('이번 주에 권유를 돌린 결과가 있으면 그 뒤나 푸시가 실패했어도 처음부터 다시 하지 않는다', () => {
    const done = { suggest: { sent: 3, left: 0, lastShopId: 's-3' } };
    const pushFailed = { ...done, pushQueue: { stepError: 'TypeError: boom' } };
    expect(again([run(FIRST, false, pushFailed)], '21T10:05')).toBe(false);
    expect(again([run(kst('21T10:05'), false), run(FIRST, true, done)], '21T10:10')).toBe(false);
    // 남은 수를 적지 않던 예전 성공 기록
    expect(again([run(FIRST, true, { sent: 1 })], '21T10:05')).toBe(false);
  });

  it('점검으로 쉰 뒤 화요일에 돌린 것이 실패하면 화요일에 다시 한다', () => {
    const tuesday = run(kst('22T08:00'), false);
    const runs = [tuesday, run(FIRST, true, { paused: true })];
    expect(again(runs, '22T08:05')).toBe(true);
    expect(again(runs, '23T08:00')).toBe(false);
  });

  it('월요일 작업 시각은 예약 파일과 같다(예약은 UTC라 9시간을 더한다)', () => {
    const sql = readFileSync('src/db/cron/weekly-suggest.sql', 'utf8');
    expect(sql).toContain(`'0 ${WEEKLY_SUGGEST_HOUR - 9} * * 1'`);
  });
});

describe('정산 묶기가 시간이 모자라 남긴 샵을 이어서 묶기 (SETTLE-22)', () => {
  // 12/17은 목요일(지급일)
  const FIRST = kst('17T00:30');
  const NOW = kst('17T00:40');
  const batchRun = (
    startedAt: Date,
    left: number,
    lastShopId: string | null,
    payoutDate = '2026-12-17',
  ) => ({ startedAt, summary: { status: 'done', payoutDate, shops: 1, left, lastShopId } });

  it('그 지급일의 가장 최근 실행이 남긴 샵이 있으면 마지막으로 본 샵 다음부터 묶는다. 한 곳도 보지 못했으면 처음부터다', () => {
    expect(settlementResume([batchRun(FIRST, 13, 's-9')], NOW)).toEqual({ after: 's-9' });
    expect(settlementResume([batchRun(FIRST, 23, null)], NOW)).toEqual({ after: null });
    const later = batchRun(kst('17T00:35'), 3, 's-19');
    expect(settlementResume([later, batchRun(FIRST, 13, 's-9')], NOW)).toEqual({ after: 's-19' });
  });

  it('모두 묶었거나 묶지 않는 날이었으면 이어서 하지 않는다', () => {
    const done = batchRun(kst('17T00:35'), 0, 's-22');
    expect(settlementResume([done, batchRun(FIRST, 13, 's-9')], NOW)).toBeNull();
    expect(settlementResume([], NOW)).toBeNull();
    for (const summary of [
      { status: 'not_payout_day' },
      { status: 'payment_fee_rate_missing', payoutDate: '2026-12-17' },
      // 남은 수를 적지 않던 예전 기록
      { status: 'done', payoutDate: '2026-12-17', shops: 1 },
    ]) {
      expect(settlementResume([{ startedAt: FIRST, summary }], NOW)).toBeNull();
    }
  });

  it('이어서 묶던 실행이 실패했거나 끊겼으면 그 앞의 실행 다음부터 한다. 새벽 작업이 통째로 실패했으면 다음 날 새벽을 기다린다', () => {
    const runs = [empty(kst('17T00:35')), batchRun(FIRST, 13, 's-9')];
    expect(settlementResume(runs, NOW)).toEqual({ after: 's-9' });
    expect(settlementResume([empty(FIRST)], NOW)).toBeNull();
  });

  it('지급일 다음 날까지만 그 지급일로 이어서 묶고, 밤에도 한다', () => {
    const runs = [batchRun(FIRST, 13, 's-9')];
    const at = (text: string) => settlementResume(runs, kst(text));
    expect(at('17T23:55')).toEqual({ after: 's-9' });
    expect(at('18T00:05')).toEqual({ after: 's-9' });
    expect(at('18T23:55')).toEqual({ after: 's-9' });
    expect(at('19T00:00')).toBeNull();
    // 다음 지급일(12/24)은 처음 샵부터 새로 묶는다
    expect(at('24T00:35')).toBeNull();
    const next = batchRun(kst('24T00:30'), 5, 's-4', '2026-12-24');
    expect(settlementResume([next, ...runs], kst('24T00:35'))).toEqual({ after: 's-4' });
  });

  it('다음 날 새벽 작업이 점검으로 쉬었으면 이어서 하지 않고 처음 샵부터 다시 본다(전날 실패한 샵도 묶게)', () => {
    const runs = [paused(kst('18T00:30')), batchRun(FIRST, 13, 's-9')];
    expect(settlementResume(runs, kst('18T00:35'))).toBeNull();
  });
});
