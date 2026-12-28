import { describe, expect, it } from 'vitest';

import { SITE_NAME } from '@/lib/site';
import { OPTION_REFUND_REJECT_REASON_LIMIT } from '@/server/policy/refund';

import {
  OWNER_OPTION_REFUND_TEXTS,
  ownerOptionRefundDueText,
  optionRefundAnswer,
  optionRefundAnswerSummary,
  optionRefundCardMode,
  optionRefundFailShowsNewState,
  optionRefundPauseNote,
  pendingRequestOptionIds,
  rejectReasonFilled,
  skippedAfterRecheck,
  visitRejectedOptionIds,
} from './option-refund-answer';

// 받지 않은 옵션 환불 신청에 원장님이 답하기(S-111 ③, #825). 기댓값은 명세 S-111 ③ 2·4번과 VISIT-07:
// 방문 처리 전이면 방문 완료 창에서 신청한 옵션을 체크가 풀린 채로 열고 다시 체크하면 거절(사유 필수), 처리 뒤면 예약 상세에서 옵션마다 답한다

const options = [
  { id: 'long', name: '어깨 아래 기장', amount: 5000 },
  { id: 'clinic', name: '클리닉', amount: 10000 },
  { id: 'scalp', name: '두피 케어', amount: 7000 },
];

describe('방문 완료 창에서 손님 신청에 같이 답하기 (S-111 ③)', () => {
  it('답을 기다리는 신청의 옵션만 손님이 고른 옵션 순서대로 체크를 풀어 둔다', () => {
    const request = {
      status: 'pending' as const,
      options: [
        { id: 'scalp', name: '두피 케어', amount: 7000, result: null },
        { id: 'long', name: '어깨 아래 기장', amount: 5000, result: null },
      ],
    };
    expect(pendingRequestOptionIds(request, options)).toEqual(['long', 'scalp']);
  });

  it('신청한 옵션 중 이미 답이 있는 것은 다시 풀지 않는다', () => {
    const request = {
      status: 'pending' as const,
      options: [
        { id: 'long', name: '어깨 아래 기장', amount: 5000, result: 'rejected' as const },
        { id: 'scalp', name: '두피 케어', amount: 7000, result: null },
      ],
    };
    expect(pendingRequestOptionIds(request, options)).toEqual(['scalp']);
  });

  it('언제까지 답해야 하는지와, 답이 없으면 어떻게 되는지 알려 준다', () => {
    expect(ownerOptionRefundDueText('2026-12-28T06:00:00.000Z')).toBe(
      `12/28(월) 15:00까지 답해 주세요. 답이 없으면 ${SITE_NAME}가 확인해요.`,
    );
  });

  it('신청이 없거나 이미 답했거나 운영자 확인·닫힘이면 아무것도 풀지 않는다', () => {
    const answered = { id: 'clinic', name: '클리닉', amount: 10000, result: 'refunded' as const };
    // 운영자 확인·닫힘은 옵션에 아직 결과가 없어도 원장님이 답하지 않는다
    const unanswered = { ...answered, result: null };
    expect(pendingRequestOptionIds(null, options)).toEqual([]);
    expect(pendingRequestOptionIds({ status: 'answered', options: [answered] }, options)).toEqual(
      [],
    );
    for (const status of ['admin_review', 'closed'] as const) {
      expect(pendingRequestOptionIds({ status, options: [unanswered] }, options)).toEqual([]);
    }
  });

  it('신청한 옵션을 다시 체크하면 그 옵션이 거절이고, 그대로 두면 거절이 없다', () => {
    expect(visitRejectedOptionIds(['long', 'scalp'], ['long', 'scalp'])).toEqual([]);
    expect(visitRejectedOptionIds(['long', 'scalp'], ['scalp'])).toEqual(['long']);
    // 신청하지 않은 옵션을 더 빼도 거절은 아니다
    expect(visitRejectedOptionIds(['long'], ['long', 'clinic'])).toEqual([]);
  });

  it('창을 연 뒤 신청이 새로 왔으면 새로 신청한 옵션의 체크를 풀고, 원장님이 푼 체크는 그대로 둔다(#1034 원-20)', () => {
    // 창에 보이던 신청 → 처리하기 직전에 다시 읽은 신청
    expect(skippedAfterRecheck(options, [], [], ['clinic'])).toEqual(['clinic']);
    expect(skippedAfterRecheck(options, ['scalp'], [], ['long'])).toEqual(['long', 'scalp']);
    // 전에 신청해서 다시 체크한(거절하려던) 옵션은 새 신청이 아니라서 다시 풀지 않는다
    expect(skippedAfterRecheck(options, [], ['long'], ['long', 'clinic'])).toEqual(['clinic']);
  });

  it('다시 읽은 신청이 창에 보이던 것과 같으면 그대로 처리한다(null)', () => {
    expect(skippedAfterRecheck(options, ['scalp'], [], [])).toBeNull();
    expect(skippedAfterRecheck(options, [], ['long', 'clinic'], ['long', 'clinic'])).toBeNull();
  });

  it('보이던 신청이 그사이 답을 기다리지 않게 됐으면 바로 처리하지 않고, 체크는 그대로 둔다', () => {
    expect(skippedAfterRecheck(options, ['clinic'], ['clinic'], [])).toEqual(['clinic']);
  });

  it('거절이 있으면 사유를 적어야 하고, 1,000자를 넘으면 받지 않는다', () => {
    expect(rejectReasonFilled(true, '')).toBe(false);
    expect(rejectReasonFilled(true, '   ')).toBe(false);
    expect(rejectReasonFilled(true, '시술했어요')).toBe(true);
    expect(rejectReasonFilled(false, '')).toBe(true);
    expect(rejectReasonFilled(true, 'a'.repeat(OPTION_REFUND_REJECT_REASON_LIMIT))).toBe(true);
    expect(rejectReasonFilled(true, 'a'.repeat(OPTION_REFUND_REJECT_REASON_LIMIT + 1))).toBe(false);
  });
});

describe('예약 상세의 옵션 환불 신청 카드 (S-111 ③)', () => {
  it('답을 기다리면 방문 처리 뒤에만 카드에서 답하고, 처리 전이면 방문 완료 창으로 안내한다', () => {
    expect(optionRefundCardMode('pending', 'visited')).toBe('answer');
    expect(optionRefundCardMode('pending', 'needsVisit')).toBe('answerInVisit');
    // 노쇼로 처리하면 운영자 확인으로 넘어가고, 취소되면 닫힌다(화면이 늦어도 답하기를 열지 않는다)
    expect(optionRefundCardMode('pending', 'noShow')).toBe('adminReview');
    expect(optionRefundCardMode('pending', 'cancelled')).toBe('closed');
  });

  it('운영자 확인·답함·닫힘은 예약 상태와 상관없이 읽기만 한다', () => {
    expect(optionRefundCardMode('admin_review', 'visited')).toBe('adminReview');
    expect(optionRefundCardMode('answered', 'visited')).toBe('answered');
    expect(optionRefundCardMode('closed', 'visited')).toBe('closed');
  });

  it('처음에는 아무것도 골라져 있지 않아 모든 옵션을 골라야 답할 수 있다', () => {
    const answer = optionRefundAnswer(options, { long: 'refund' });
    expect(answer.complete).toBe(false);
    expect(optionRefundAnswerSummary(answer)).toBeNull();
    expect(optionRefundAnswer(options, {}).complete).toBe(false);
  });

  it('옵션마다 나눠 답한다: 돌려줄 옵션은 신청 순서대로 넘기고 금액을 더한다', () => {
    const answer = optionRefundAnswer(options, {
      long: 'refund',
      clinic: 'reject',
      scalp: 'refund',
    });
    expect(answer).toEqual({
      complete: true,
      refundOptionIds: ['long', 'scalp'],
      rejectedCount: 1,
      refundAmount: 12000,
    });
    expect(optionRefundAnswerSummary(answer)).toBe('옵션 2개(12,000원)를 돌려주고 1개는 거절해요.');
  });

  it('모두 돌려주거나 모두 거절하는 답도 한 줄로 알린다', () => {
    const all = optionRefundAnswer(options.slice(0, 1), { long: 'refund' });
    expect(optionRefundAnswerSummary(all)).toBe(
      '옵션 1개(5,000원)를 돌려주고 거절하는 옵션은 없어요.',
    );
    const none = optionRefundAnswer(options.slice(0, 2), { long: 'reject', clinic: 'reject' });
    expect(none.refundOptionIds).toEqual([]);
    expect(optionRefundAnswerSummary(none)).toBe('옵션 2개를 모두 거절해요.');
  });

  it('결제 점검 중이면 돌려주는 옵션이 있는 답만 잠그고 점검 문구를 그대로 보여 준다(A-117, #920)', () => {
    const PAUSE = '결제 점검 중이에요 · 04:00까지';
    expect(optionRefundPauseNote({ refundCount: 1, paymentPause: PAUSE })).toBe(PAUSE);
    expect(optionRefundPauseNote({ refundCount: 0, paymentPause: PAUSE })).toBeNull();
    expect(optionRefundPauseNote({ refundCount: 2, paymentPause: null })).toBeNull();
  });

  it('그 사이 답했거나 넘어갔으면 화면을 새로 받아 지금 상태를 보여 준다', () => {
    expect(optionRefundFailShowsNewState('NOT_PENDING')).toBe(true);
    expect(optionRefundFailShowsNewState('VISIT_NOT_RECORDED')).toBe(true);
    expect(optionRefundFailShowsNewState('REASON_REQUIRED')).toBe(false);
    expect(optionRefundFailShowsNewState('MAINTENANCE')).toBe(false);
  });

  it('운영자 확인 안내에는 서비스 이름을 쓴다', () => {
    expect(OWNER_OPTION_REFUND_TEXTS.adminReview).toContain(SITE_NAME);
  });
});
