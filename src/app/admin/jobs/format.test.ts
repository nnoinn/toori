// 예약 작업 화면 표시 모양 (#373 ⑥).

import { describe, expect, it } from 'vitest';

import { CRON_JOBS } from '@/db/schema';

import {
  CRON_JOB_LABELS,
  CRON_JOB_SCHEDULES,
  CRON_OUTCOME_LABELS,
  CRON_STATE_LABELS,
  durationLabel,
  failureReasons,
  staleLimitLabel,
  type SummaryView,
  summaryView,
  toCronJob,
} from './format';

const at = (seconds: number) => new Date(Date.UTC(2026, 10, 16, 3, 0, seconds));

describe('예약 작업 표시', () => {
  it('작업 4개 모두 이름과 주기가 있다', () => {
    for (const job of CRON_JOBS) {
      expect(CRON_JOB_LABELS[job], job).toBeTruthy();
      expect(CRON_JOB_SCHEDULES[job], job).toBeTruthy();
    }
  });

  it('상태 4가지와 실행 결과 4가지 모두 이름이 있다', () => {
    for (const state of ['ok', 'failing', 'stale', 'no_record'] as const) {
      expect(CRON_STATE_LABELS[state], state).toBeTruthy();
    }
    for (const outcome of ['ok', 'failed', 'running', 'stopped'] as const) {
      expect(CRON_OUTCOME_LABELS[outcome], outcome).toBeTruthy();
    }
  });

  it('늦음 기준은 분이나 시간으로', () => {
    expect(staleLimitLabel('payments-sweep')).toBe('30분');
    expect(staleLimitLabel('reminders')).toBe('15분');
    expect(staleLimitLabel('settlement-batch')).toBe('26시간');
  });

  it('주소 값은 아는 작업만', () => {
    expect(toCronJob('reminders')).toBe('reminders');
    expect(toCronJob('unknown')).toBeNull();
    expect(toCronJob(undefined)).toBeNull();
  });

  it('걸린 시간과 처리 개수', () => {
    expect(durationLabel(at(0), null)).toBe('-');
    expect(durationLabel(at(0), new Date(at(0).getTime() + 400))).toBe('1초 미만');
    expect(durationLabel(at(0), at(42))).toBe('42초');
    expect(durationLabel(at(0), at(125))).toBe('2분 5초');
    // 경계: 딱 1초는 "1초", 59초까지 초, 딱 60초부터 분
    expect(durationLabel(at(0), at(1))).toBe('1초');
    expect(durationLabel(at(0), at(59))).toBe('59초');
    expect(durationLabel(at(0), at(60))).toBe('1분 0초');
  });
});

const ok = (text: string) => ({ text, failed: false });
const bad = (text: string) => ({ text, failed: true });
const lines = (...items: [string | null, ...ReturnType<typeof ok>[]][]): SummaryView => ({
  kind: 'lines',
  lines: items.map(([title, ...parts]) => ({ title, parts })),
});

describe('처리 개수', () => {
  it('결제 정리: 일마다 한 줄, 0인 값은 빼고, 손님 결제 실패는 빨간색이 아니다', () => {
    expect(
      summaryView('payments-sweep', {
        orders: { left: 1, failed: 1, checked: 5, abandoned: 1, confirmed: 1, autoCancelled: 1 },
        cancels: { left: 1, checked: 3, cleared: 1, finished: 1 },
        windowHolds: 2,
      }),
    ).toEqual(
      lines(
        [
          '주문',
          ok('확인 5건'),
          ok('예약 확정 1건'),
          ok('자동 취소 1건'),
          ok('결제 실패로 끝남 1건'),
          ok('결제하지 않음 1건'),
          ok('다음에 다시 1건'),
        ],
        [
          '진행 중 취소·무효',
          ok('확인 3건'),
          ok('환불 끝냄 1건'),
          ok('진행 중 표시 지움 1건'),
          ok('다음에 다시 1건'),
        ],
        ['시간대 칸', ok('결제 없이 끝나 닫음 2개')],
      ),
    );
    // 포트원과 맞춰 본 실행(하루 한 번, #1088). 사람이 확인해야 하는 것만 빨간색이다
    expect(
      summaryView('payments-sweep', {
        windowHolds: 0,
        reconcile: {
          checked: 9,
          confirmed: 1,
          autoCancelled: 1,
          cancelRecorded: 1,
          review: 1,
          noOrder: 1,
          unresolved: 1,
          left: 1,
          postponed: 2,
        },
      }),
    ).toEqual(
      lines([
        '포트원과 맞춰 보기',
        ok('확인 9건'),
        ok('놓친 결제로 예약 확정 1건'),
        ok('놓친 결제 돌려줌 1건'),
        ok('놓친 취소 기록 1건'),
        ok('금액 확인 목록에 올림 1건'),
        ok('우리 주문 없음 1건'),
        bad('개발 담당 확인 필요 1건'),
        ok('다음 날 다시 1건'),
        ok('시간이 모자라 10분 뒤 다시 2건'),
      ]),
    );
    // 개발 DB에 남은 실제 기록 모양(모두 0)
    expect(
      summaryView('payments-sweep', {
        orders: { left: 0, failed: 0, checked: 0, abandoned: 0, confirmed: 0, autoCancelled: 0 },
        cancels: { left: 0, checked: 0, cleared: 0, finished: 0 },
        windowHolds: 0,
      }),
    ).toEqual({ kind: 'idle' });
  });

  it.each(CRON_JOBS)('%s: 전체 점검(A-117)이라 쉰 실행은 쉬었다고 보여 준다', (job) => {
    expect(summaryView(job, { paused: true })).toEqual(
      lines([null, ok('서비스 점검 중이라 쉬었어요')]),
    );
  });

  it("결제 정리: '결제만 멈춤'(A-117) 중이면 주문·취소 정리를 쉬었다고 보여 준다", () => {
    expect(summaryView('payments-sweep', { paused: true, windowHolds: 1 })).toEqual(
      lines(
        ['서비스 점검', ok('주문·취소 정리를 쉬었어요')],
        ['시간대 칸', ok('결제 없이 끝나 닫음 1개')],
      ),
    );
    // 모양을 모르는 값이면 기록 그대로
    expect(summaryView('payments-sweep', { paused: 'yes', windowHolds: 0 })).toEqual({
      kind: 'raw',
      text: '{"paused":"yes","windowHolds":0}',
    });
  });

  it('리마인드: 보내기 실패와 만료 알림 실패는 빨간색', () => {
    expect(
      summaryView('reminders', {
        reminders: { due: 3, failed: 1 },
        agreedCancels: { closed: 2, failed: 1, expired: 1 },
      }),
    ).toEqual(
      lines(
        ['리마인드', ok('보낼 차례 3건'), bad('알림함에 넣기 실패 1건')],
        [
          '합의 후 취소 요청',
          ok('만료 1건'),
          ok('예약이 바뀌어 끝냄 2건'),
          bad('만료 알림 실패 1건'),
        ],
      ),
    );
    expect(
      summaryView('reminders', {
        reminders: { due: 0, failed: 0 },
        agreedCancels: { closed: 0, failed: 0, expired: 0 },
      }),
    ).toEqual({ kind: 'idle' });
    // 별점 묻기(C-508, #691)가 더해진 뒤의 기록. 그 전 기록(위 둘)에는 이 칸이 없어도 그대로 보인다
    expect(
      summaryView('reminders', {
        reminders: { due: 1, failed: 0 },
        agreedCancels: { closed: 0, failed: 0, expired: 0 },
        ratingPrompts: { due: 4, failed: 1 },
      }),
    ).toEqual(
      lines(
        ['리마인드', ok('보낼 차례 1건')],
        ['별점 묻기', ok('보낼 차례 4건'), bad('보내기 실패 1건')],
      ),
    );
    // 옵션 환불 신청 넘기기(S-111 ③, #825)가 더해진 뒤의 기록
    expect(
      summaryView('reminders', {
        reminders: { due: 0, failed: 0 },
        agreedCancels: { closed: 0, failed: 0, expired: 0 },
        optionRefunds: { due: 5, escalated: 3, skipped: 1, failed: 1, notifyFailed: 2 },
      }),
    ).toEqual(
      lines([
        '옵션 환불 신청',
        ok('답 기한 지남 5건'),
        ok('운영자 확인으로 넘김 3건'),
        ok('그사이 바뀌어 건너뜀 1건'),
        bad('넘기기 실패 1건'),
        bad('알림 실패 2건'),
      ]),
    );
    // 빠진 예약 알림(#1023 서-13)이 더해진 뒤의 기록
    expect(
      summaryView('reminders', {
        reminders: { due: 0, failed: 0 },
        agreedCancels: { closed: 0, failed: 0, expired: 0 },
        missedAlerts: { due: 3, failed: 1 },
      }),
    ).toEqual(lines(['빠진 예약 알림', ok('찾음 3건'), bad('보내기 실패 1건')]));
    // 파트너 기록(X-210, #1203)이 더해진 뒤의 기록
    expect(
      summaryView('reminders', {
        reminders: { due: 0, failed: 0 },
        agreedCancels: { closed: 0, failed: 0, expired: 0 },
        partners: { granted: 2, failed: 1 },
      }),
    ).toEqual(lines(['수수료 등급', ok('파트너로 기록 2곳'), bad('기록 실패 1곳')]));
    // 여러 사람에게 보내는 푸시 이어서 보내기(#1023 서-18)가 더해진 뒤의 기록
    expect(
      summaryView('reminders', {
        reminders: { due: 0, failed: 0 },
        agreedCancels: { closed: 0, failed: 0, expired: 0 },
        pushQueue: { sent: 12_000, failed: 3, quiet: 20, left: 4_000 },
      }),
    ).toEqual(
      lines([
        '여러 사람에게 보내는 푸시',
        ok('보냄 12,000명'),
        bad('보내지 못함 3명'),
        ok('밤 시간이라 보내지 않음 20명'),
        ok('다음 차례로 넘김 4,000명'),
      ]),
    );
    // 리마인드를 알림함에 넣기와 푸시로 나눈(#1023 서-18) 뒤의 기록
    expect(
      summaryView('reminders', {
        reminders: {
          due: 1_300,
          failed: 500,
          left: 300,
          pushSent: 400,
          pushFailed: 20,
          pushLeft: 80,
        },
      }),
    ).toEqual(
      lines([
        '리마인드',
        ok('보낼 차례 1,300건'),
        bad('알림함에 넣기 실패 500건'),
        ok('다음 차례로 넘김 300건'),
        ok('푸시 보냄 400건'),
        bad('푸시 보내지 못함 20건'),
        ok('푸시는 다음 차례로 넘김 80건'),
      ]),
    );
    // 방문 처리 알림·자동 처리(S-405 ②, #829)가 더해진 뒤의 기록
    expect(
      summaryView('reminders', {
        reminders: { due: 0, failed: 0 },
        agreedCancels: { closed: 0, failed: 0, expired: 0 },
        ratingPrompts: { due: 0, failed: 0 },
        visitPrompts: { due: 2, failed: 1 },
        autoVisits: { due: 4, recorded: 2, skipped: 1, failed: 1 },
      }),
    ).toEqual(
      lines(
        ['방문 처리 알림', ok('보낼 차례 2건'), bad('보내기 실패 1건')],
        [
          '방문 자동 처리',
          ok('처리할 차례 4건'),
          ok('방문 완료로 처리 2건'),
          ok('그사이 바뀌어 건너뜀 1건'),
          bad('처리 실패 1건'),
        ],
      ),
    );
  });

  it('정산 묶기: 지급일이 아님, 결제 수수료율 없음, 묶은 결과', () => {
    expect(summaryView('settlement-batch', { status: 'not_payout_day' })).toEqual(
      lines([null, ok('지급일이 아니에요')]),
    );
    expect(
      summaryView('settlement-batch', {
        status: 'payment_fee_rate_missing',
        payoutDate: '2026-11-26',
      }),
    ).toEqual(
      lines([null, ok('11월 26일 지급일이지만 결제 수수료율이 정해지지 않아 묶지 않았어요')]),
    );
    expect(
      summaryView('settlement-batch', {
        status: 'done',
        payoutDate: '2026-12-03',
        catchUp: true,
        shops: 2,
        items: 5,
        zeroPayouts: 1,
        skipped: 1,
        held: 3,
        failed: 1,
        left: 7,
        // 다음 차례가 이어서 묶으려고 적는 값이라 보여 주지 않는다
        lastShopId: '4d5e6f7a-8b9c-4d0e-8f1a-2b3c4d5e6f7a',
      }),
    ).toEqual(
      lines([
        '12월 3일 지급일(따라잡기)',
        ok('묶은 샵 2곳'),
        ok('거래 5건'),
        ok('0원이라 지급 요청 없음 1곳'),
        ok('이미 묶여 건너뜀 1곳'),
        ok('운영자 보류로 뺀 거래 3건'),
        bad('저장 실패 1곳'),
        ok('다음 차례로 넘김 7곳'),
      ]),
    );
    expect(
      summaryView('settlement-batch', {
        status: 'done',
        payoutDate: '2026-12-03',
        catchUp: false,
        shops: 0,
        items: 0,
        zeroPayouts: 0,
        skipped: 0,
        held: 0,
        failed: 0,
      }),
    ).toEqual(lines(['12월 3일 지급일', ok('묶을 거래 없음')]));
  });

  it('주간 매물 권유: 권유와 푸시가 한 줄씩. 다음 차례로 넘긴 샵 수를 보여 주고, 이어서 할 샵 id는 보여 주지 않는다', () => {
    const suggest = { shops: 12, sent: 9, nothingToSuggest: 2, failed: 1, left: 30 };
    expect(
      summaryView('weekly-suggest', {
        suggest: { ...suggest, lastShopId: '4d5e6f7a-8b9c-4d0e-8f1a-2b3c4d5e6f7a' },
        pushQueue: { sent: 10, failed: 0, quiet: 0, left: 0 },
      }),
    ).toEqual(
      lines(
        [
          '주간 매물 권유',
          ok('받을 수 있는 샵 12곳'),
          ok('알림함에 넣음 9곳'),
          ok('권할 날짜 없음 2곳'),
          bad('넣기 실패 1곳'),
          ok('다음 차례로 넘김 30곳'),
        ],
        ['여러 사람에게 보내는 푸시', ok('보냄 10명')],
      ),
    );
    expect(
      summaryView('weekly-suggest', { suggest: { stepError: 'Error: boom' }, pushQueue: {} }),
    ).toEqual(lines(['주간 매물 권유', bad('하지 못함')]));
  });

  it('주간 매물 권유의 예전 기록(일을 나누기 전): 한 줄, 권할 날짜 없음은 빨간색이 아니고 실패만 빨간색', () => {
    expect(
      summaryView('weekly-suggest', { shops: 12, sent: 9, nothingToSuggest: 2, failed: 1 }),
    ).toEqual(
      lines([
        null,
        ok('받을 수 있는 샵 12곳'),
        ok('알림함에 넣음 9곳'),
        ok('권할 날짜 없음 2곳'),
        bad('넣기 실패 1곳'),
      ]),
    );
    expect(
      summaryView('weekly-suggest', { shops: 0, sent: 0, nothingToSuggest: 0, failed: 0 }),
    ).toEqual({ kind: 'idle' });
    expect(summaryView('weekly-suggest', { shops: 'x' })).toEqual({
      kind: 'raw',
      text: '{"shops":"x"}',
    });
    expect(summaryView('weekly-suggest', 3)).toEqual({ kind: 'raw', text: '3' });
  });

  it('조건 알림: 한 줄, 보내기 실패만 빨간색', () => {
    expect(
      summaryView('condition-alerts', { items: 4, customers: 3, sent: 5, morning: 2, failed: 1 }),
    ).toEqual(
      lines([
        null,
        ok('본 매물 4개'),
        ok('받을 수 있는 손님 3명'),
        ok('바로 보냄 5건'),
        ok('아침 모음 보냄 2건'),
        bad('보내기 실패 1건'),
      ]),
    );
    expect(
      summaryView('condition-alerts', { items: 0, customers: 0, sent: 0, morning: 0, failed: 0 }),
    ).toEqual({ kind: 'idle' });
    expect(summaryView('condition-alerts', { items: 'x' })).toEqual({
      kind: 'raw',
      text: '{"items":"x"}',
    });
  });

  it('등록증 다시 가리기: 한 줄, 다시 받아야 하는 것은 빨간색이 아니고 처리 실패만 빨간색', () => {
    expect(
      summaryView('business-doc-waits', {
        tried: 1,
        finished: 1,
        waiting: 2,
        gaveUp: 3,
        dropped: 4,
        failed: 5,
      }),
    ).toEqual(
      lines([
        null,
        ok('다시 확인 1개'),
        ok('확인 끝 1개'),
        ok('더 기다림 2개'),
        ok('다시 받아야 함 3개'),
        ok('안 쓰는 파일 지움 4개'),
        bad('처리 실패 5건'),
      ]),
    );
    expect(
      summaryView('business-doc-waits', {
        tried: 0,
        finished: 0,
        waiting: 0,
        gaveUp: 0,
        dropped: 0,
        failed: 0,
      }),
    ).toEqual({ kind: 'idle' });
  });

  it('새 매물 알림: 붙은 일마다 한 줄, 밤 시간, 등록증 목록 실패, 탈퇴 지우기 실패, 문의 정리', () => {
    // 개발 DB에 남은 실제 기록 모양
    expect(
      summaryView('slot-digest', {
        digest: { sent: 1, failed: 0, expired: 0, skipped: null, customers: 1 },
        businessDocs: { failed: 0, checked: 6, deleted: 0 },
        consentRecheck: { due: 0, sent: 0, failed: 0 },
        withdrawalErase: { erased: 0, failed: 0, forgotten: 0, filesFailed: 0, forgetFailed: 0 },
      }),
    ).toEqual(
      lines(
        ['새 매물 알림', ok('받을 수 있는 고객 1명'), ok('알림함에 넣음 1명')],
        ['사업자등록증', ok('확인 6개')],
      ),
    );
    expect(
      summaryView('slot-digest', {
        digest: { sent: 0, failed: 0, expired: 4, skipped: 'quiet_hours', customers: 0 },
        businessDocs: { error: 'unavailable' },
        consentRecheck: { due: 2, sent: 1, failed: 1 },
        withdrawalErase: { erased: 2, failed: 1, forgotten: 1, filesFailed: 1, forgetFailed: 1 },
        inquiries: {
          unsentPhotos: 3,
          inquiries: 2,
          unsentPhotosFailed: 1,
          inquiriesFailed: 1,
          unread: 1,
        },
      }),
    ).toEqual(
      lines(
        ['새 매물 알림', ok('밤 시간이라 보내지 않음'), ok('기간 지난 알림 지움 4개')],
        ['사업자등록증', bad('목록을 읽지 못함(다음 날 다시)')],
        ['동의 2년 확인 알림', ok('보낼 차례 2건'), ok('알림함에 넣음 1건'), bad('넣기 실패 1건')],
        [
          '탈퇴 30일 지우기',
          ok('개인정보 지움 2건'),
          ok('로그인 정보 지움 1명'),
          bad('지우기 실패 1건'),
          bad('파일 지우기 실패 1개'),
          bad('로그인 정보 지우기 실패 1명'),
        ],
        [
          '문의 정리',
          ok('보내지 않은 사진 지움 3장'),
          ok('3년 지난 문의 지움 2건'),
          bad('보내지 않은 사진 지우기 실패 1장'),
          bad('문의 지우기 실패 1건'),
          bad('목록을 읽지 못함 1번'),
        ],
      ),
    );
  });

  it('새 매물 알림: 보내기 실패와 등록증 지우기 실패는 빨간색', () => {
    expect(
      summaryView('slot-digest', {
        digest: { sent: 3, failed: 1, expired: 0, skipped: null, customers: 4 },
        businessDocs: { failed: 1, checked: 9, deleted: 2 },
        consentRecheck: { due: 0, sent: 0, failed: 0 },
        withdrawalErase: { erased: 0, failed: 0, forgotten: 0, filesFailed: 0, forgetFailed: 0 },
      }),
    ).toEqual(
      lines(
        [
          '새 매물 알림',
          ok('받을 수 있는 고객 4명'),
          ok('알림함에 넣음 3명'),
          bad('넣기 실패 1명'),
        ],
        ['사업자등록증', ok('확인 9개'), ok('지움 2개'), bad('지우기 실패 1개')],
      ),
    );
  });

  it('새 매물 알림: 수수료 등급 알림(X-210, #1203)은 한 줄로 보여 준다', () => {
    expect(
      summaryView('slot-digest', {
        digest: { customers: 0, sent: 0, failed: 0, left: 0, skipped: null, expired: 0 },
        consentRecheck: { due: 0, sent: 0, failed: 0, left: 0 },
        feeGradeNotices: { due: 9, sent: 5, failed: 1, left: 3 },
      }),
    ).toEqual(
      lines([
        '수수료 등급 알림',
        ok('보낼 차례 9건'),
        ok('알림함에 넣음 5건'),
        bad('넣기 실패 1건'),
        ok('다음 차례로 넘김 3건'),
      ]),
    );
  });

  it('새 매물 알림·동의 확인이 다음 차례로 넘긴 수와 푸시 결과를 보여 준다(NOTI-28)', () => {
    expect(
      summaryView('slot-digest', {
        digest: { customers: 500, sent: 500, failed: 0, left: 701, skipped: null, expired: 0 },
        consentRecheck: { due: 12, sent: 0, failed: 0, left: 12 },
        pushQueue: { sent: 90, failed: 10, quiet: 0, left: 400 },
      }),
    ).toEqual(
      lines(
        [
          '새 매물 알림',
          ok('받을 수 있는 고객 500명'),
          ok('알림함에 넣음 500명'),
          ok('다음 차례로 넘김 701명'),
        ],
        ['동의 2년 확인 알림', ok('보낼 차례 12건'), ok('다음 차례로 넘김 12건')],
        [
          '여러 사람에게 보내는 푸시',
          ok('보냄 90명'),
          bad('보내지 못함 10명'),
          ok('다음 차례로 넘김 400명'),
        ],
      ),
    );
  });

  it('여러 일을 묶은 작업에서 하지 못한 일은 "하지 못함"으로 빨갛게, 나머지 일은 처리 개수 그대로 보인다', () => {
    expect(
      summaryView('reminders', {
        agreedCancels: { stepError: 'PostgresError: timeout' },
        autoVisits: { due: 2, recorded: 2, skipped: 0, failed: 0 },
        reminders: { due: 0, failed: 0 },
      }),
    ).toEqual(
      lines(
        ['합의 후 취소 요청', bad('하지 못함')],
        ['방문 자동 처리', ok('처리할 차례 2건'), ok('방문 완료로 처리 2건')],
      ),
    );
    // '결제만 멈춤' 중에 시간대 칸을 닫지 못한 결제 정리(OPS-53)
    expect(
      summaryView('payments-sweep', { paused: true, windowHolds: { stepError: 'Error: boom' } }),
    ).toEqual(
      lines(['서비스 점검', ok('주문·취소 정리를 쉬었어요')], ['시간대 칸', bad('하지 못함')]),
    );
  });

  it('탈퇴 30일 지우기: 전에 못 지운 파일을 다시 지운 수를 보여 주고, 그 목록을 읽지 못하면 빨갛게 보인다', () => {
    const erase = { erased: 0, failed: 0, forgotten: 0, filesFailed: 0, forgetFailed: 0 };
    expect(summaryView('slot-digest', { withdrawalErase: { ...erase, leftoverFiles: 4 } })).toEqual(
      lines(['탈퇴 30일 지우기', ok('전에 못 지운 파일 지움 4개')]),
    );
    expect(
      summaryView('slot-digest', { withdrawalErase: { ...erase, leftoverUnread: 1 } }),
    ).toEqual(lines(['탈퇴 30일 지우기', bad('전에 못 지운 파일 목록을 읽지 못함 1번')]));
  });

  it('안 쓰는 샵·디자이너 사진: 지운 수를 보여 주고, 지우기 실패와 목록 읽기 실패는 빨갛게 보인다. 지운 것이 없으면 줄이 없다', () => {
    const read = (shopImages: object) => summaryView('slot-digest', { shopImages });
    expect(read({ deleted: 3, failed: 0 })).toEqual(
      lines(['안 쓰는 샵·디자이너 사진', ok('지움 3개')]),
    );
    expect(read({ deleted: 100, failed: 100, postponed: 50 })).toEqual(
      lines([
        '안 쓰는 샵·디자이너 사진',
        ok('지움 100개'),
        bad('지우기 실패 100개'),
        ok('시간이 모자라 다음 날로 미룸 50건'),
      ]),
    );
    expect(read({ error: 'unavailable' })).toEqual(
      lines(['안 쓰는 샵·디자이너 사진', bad('목록을 읽지 못함(다음 날 다시)')]),
    );
    expect(read({ deleted: 0, failed: 0 })).toEqual({ kind: 'idle' });
  });

  it('지우기에서 시간이 모자라 다음 날로 미룬 수를 보여 준다. 실패가 아니다', () => {
    expect(
      summaryView('slot-digest', {
        businessDocs: { checked: 250, deleted: 100, failed: 0, postponed: 150 },
        withdrawalErase: {
          erased: 1,
          failed: 0,
          forgotten: 0,
          filesFailed: 0,
          forgetFailed: 0,
          postponed: 3,
        },
        inquiries: {
          unsentPhotos: 0,
          inquiries: 1,
          unsentPhotosFailed: 0,
          inquiriesFailed: 0,
          unread: 0,
          postponed: 2,
        },
      }),
    ).toEqual(
      lines(
        [
          '사업자등록증',
          ok('확인 250개'),
          ok('지움 100개'),
          ok('시간이 모자라 다음 날로 미룸 150건'),
        ],
        ['탈퇴 30일 지우기', ok('개인정보 지움 1건'), ok('시간이 모자라 다음 날로 미룸 3건')],
        ['문의 정리', ok('3년 지난 문의 지움 1건'), ok('시간이 모자라 다음 날로 미룸 2건')],
      ),
    );
  });

  it('기록 모양이 달라도 화면이 깨지지 않는다', () => {
    // 실패했거나 도는 중이라 결과가 없다
    expect(summaryView('reminders', null)).toEqual({ kind: 'none' });
    expect(summaryView('reminders', undefined)).toEqual({ kind: 'none' });
    // 예전 기록: 나중에 붙은 일(동의 확인·탈퇴 지우기·문의 정리)과 나중에 생긴 값(expired)이 없다 → 없는 것은 0으로
    expect(
      summaryView('slot-digest', {
        digest: { sent: 2, failed: 0, skipped: null, customers: 2 },
        businessDocs: { failed: 0, checked: 0, deleted: 0 },
      }),
    ).toEqual(lines(['새 매물 알림', ok('받을 수 있는 고객 2명'), ok('알림함에 넣음 2명')]));
    // 이름표에 없는 값과 일은 이름 그대로 붙인다(0은 뺀다)
    expect(
      summaryView('reminders', {
        reminders: { due: 1, failed: 0, retried: 2, gone: 0, empty: null },
        agreedCancels: { closed: 0, failed: 0, expired: 0 },
        extra: { sent: 1 },
        zero: 0,
        nothing: null,
      }),
    ).toEqual(
      lines(['리마인드', ok('보낼 차례 1건'), ok('retried 2')], ['extra', ok('{"sent":1}')]),
    );
    // 개수가 아닌 값이 있거나 모양이 다르면 기록 전체를 글자 그대로
    expect(summaryView('reminders', { reminders: { due: 'many' } })).toEqual({
      kind: 'raw',
      text: '{"reminders":{"due":"many"}}',
    });
    expect(summaryView('payments-sweep', { orders: 3 })).toEqual({
      kind: 'raw',
      text: '{"orders":3}',
    });
    expect(summaryView('slot-digest', [1, 2])).toEqual({ kind: 'raw', text: '[1,2]' });
    // 값이 null이면 없는 것으로(개수가 NaN이면 JSON에 null로 남는다)
    expect(summaryView('reminders', { reminders: { due: 2, failed: null } })).toEqual(
      lines(['리마인드', ok('보낼 차례 2건')]),
    );
    // 일 하나가 null이거나 개수가 아니면 기록 전체를 글자 그대로
    expect(summaryView('payments-sweep', { orders: null })).toEqual({
      kind: 'raw',
      text: '{"orders":null}',
    });
    expect(summaryView('payments-sweep', { windowHolds: '2' })).toEqual({
      kind: 'raw',
      text: '{"windowHolds":"2"}',
    });
    expect(summaryView('slot-digest', { digest: { sent: 'x', skipped: 'quiet_hours' } })).toEqual({
      kind: 'raw',
      text: '{"digest":{"sent":"x","skipped":"quiet_hours"}}',
    });
    expect(
      summaryView('settlement-batch', { status: 'done', payoutDate: '2026-12-03', shops: '2' }),
    ).toEqual({
      kind: 'raw',
      text: '{"status":"done","payoutDate":"2026-12-03","shops":"2"}',
    });
    expect(summaryView('settlement-batch', 'done')).toEqual({ kind: 'raw', text: '"done"' });
    expect(summaryView('settlement-batch', { status: 'unknown' })).toEqual({
      kind: 'raw',
      text: '{"status":"unknown"}',
    });
    // 지급일 모양이 다르면 그대로
    expect(
      summaryView('settlement-batch', { status: 'payment_fee_rate_missing', payoutDate: '12/3' }),
    ).toEqual(lines([null, ok('12/3 지급일이지만 결제 수수료율이 정해지지 않아 묶지 않았어요')]));
    for (const payoutDate of ['2026-12-03T00:00', 'x2026-12-03']) {
      expect(
        summaryView('settlement-batch', { status: 'payment_fee_rate_missing', payoutDate }),
      ).toEqual(
        lines([null, ok(`${payoutDate} 지급일이지만 결제 수수료율이 정해지지 않아 묶지 않았어요`)]),
      );
    }
    // 큰 개수는 쉼표
    expect(summaryView('reminders', { reminders: { due: 1234, failed: 0 } })).toEqual(
      lines(['리마인드', ok('보낼 차례 1,234건')]),
    );
  });
});

describe('실패 이유 칸', () => {
  it('일부만 하지 못했으면 일 이름을 붙여 한 줄씩 보여 준다', () => {
    expect(
      failureReasons('reminders', {
        summary: {
          reminders: { stepError: 'TypeError: fetch failed' },
          autoVisits: { due: 0, recorded: 0, skipped: 0, failed: 0 },
          visitPrompts: { stepError: '50초 안에 끝나지 않음' },
        },
        error: 'CronStepsError: reminders TypeError: fetch failed',
      }),
    ).toEqual(['리마인드: TypeError: fetch failed', '방문 처리 알림: 50초 안에 끝나지 않음']);
    expect(
      failureReasons('slot-digest', {
        summary: { digest: { stepError: 'Error: boom' }, gone: { stepError: 'Error: old' } },
        error: 'CronStepsError',
      }),
      // 이름표에 없는 일은 기록된 이름 그대로
    ).toEqual(['새 매물 알림: Error: boom', 'gone: Error: old']);
    expect(
      failureReasons('weekly-suggest', {
        summary: { suggest: { stepError: 'Error: boom' }, pushQueue: {} },
        error: 'CronStepsError',
      }),
    ).toEqual(['주간 매물 권유: Error: boom']);
    expect(
      failureReasons('payments-sweep', {
        summary: { cancels: { stepError: 'Error: boom' }, orders: { checked: 1 }, windowHolds: 0 },
        error: 'CronStepsError',
      }),
    ).toEqual(['진행 중 취소·무효: Error: boom']);
  });

  it('작업 전체가 실패했으면 기록된 이유 그대로, 실패가 아니면 비운다', () => {
    expect(failureReasons('payments-sweep', { summary: null, error: 'Error: boom' })).toEqual([
      'Error: boom',
    ]);
    expect(
      failureReasons('reminders', { summary: { reminders: { due: 1, failed: 0 } }, error: null }),
    ).toEqual([]);
    expect(failureReasons('reminders', { summary: null, error: null })).toEqual([]);
  });
});
