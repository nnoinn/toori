// 운영자 예약 상세의 '옵션 환불 신청' 칸(S-111 ③ 4번, #825): 상태·옵션마다 결과·이미 돌려준 옵션, [답하기]를 보여 줄지를 본다.

import { describe, expect, it } from 'vitest';

import type {
  OptionRefundRequestRow,
  OptionRefundRequestTargetRow,
} from '@/server/refunds/option-refund-request-store';

import { openRequestOptionIds, optionRefundPanels } from './option-refund-panel';

const DUE = new Date('2026-12-15T12:30:00+09:00');
const NOW = new Date('2026-12-15T15:00:00+09:00');

function target(values: Partial<OptionRefundRequestTargetRow> = {}): OptionRefundRequestTargetRow {
  return {
    reservationId: 'r-1',
    customerId: 'customer-1',
    shopId: 'shop-1',
    designerId: null,
    status: 'completed',
    visitResult: 'visited',
    startAt: new Date('2026-12-14T10:00:00+09:00'),
    visitRecordedAt: new Date('2026-12-14T12:00:00+09:00'),
    cancelledAt: null,
    voidedAt: null,
    orderOptions: [
      { id: 'opt-long', name: '기장 추가', amount: 5_000 },
      { id: 'opt-clinic', name: '클리닉', amount: 10_000 },
    ],
    refundedOptionIds: [],
    ...values,
  };
}

function request(values: Partial<OptionRefundRequestRow> = {}): OptionRefundRequestRow {
  return {
    id: 'q-1',
    status: 'admin_review',
    requestedAt: new Date('2026-12-14T12:30:00+09:00'),
    answerDueAt: DUE,
    escalatedAt: DUE,
    answeredAt: null,
    answeredByAdmin: false,
    rejectReason: null,
    items: [
      { optionId: 'opt-clinic', result: null },
      { optionId: 'opt-long', result: null },
    ],
    ...values,
  };
}

const panel = (
  requestValues: Partial<OptionRefundRequestRow> = {},
  targetValues: Partial<OptionRefundRequestTargetRow> = {},
) => optionRefundPanels([request(requestValues)], target(targetValues), NOW)[0];

describe('optionRefundPanels', () => {
  it('신청한 적이 없으면 비어 있다', () => {
    expect(optionRefundPanels([], target(), NOW)).toEqual([]);
  });

  it('넘어온 신청: 넘어온 이유와 옵션(주문 순서), 이미 돌려준 옵션을 보여 주고 답할 수 있다', () => {
    expect(panel({}, { refundedOptionIds: ['opt-clinic'] })).toEqual({
      requestId: 'q-1',
      status: 'admin_review',
      badge: { label: '운영자 확인', variant: 'warning' },
      requestedAt: new Date('2026-12-14T12:30:00+09:00'),
      answerDueAt: DUE,
      escalation: '24시간 안에 답하지 않음',
      lines: [
        {
          id: 'opt-long',
          name: '기장 추가',
          amount: 5_000,
          alreadyRefunded: false,
          resultLabel: null,
        },
        {
          id: 'opt-clinic',
          name: '클리닉',
          amount: 10_000,
          alreadyRefunded: true,
          resultLabel: null,
        },
      ],
      rejectReason: null,
      answeredAt: null,
      answeredByAdmin: false,
      action: { kind: 'answerable', canRefund: true },
    });
  });

  it('넘기는 작업 전이라도 답 기한이 지났으면 운영자 확인이고 답할 수 있다', () => {
    expect(panel({ status: 'pending', escalatedAt: null })).toMatchObject({
      status: 'admin_review',
      escalation: '24시간 안에 답하지 않음',
      action: { kind: 'answerable' },
    });
  });

  it('원장님 답을 기다리는 동안에는 답하기가 없다', () => {
    expect(
      panel({
        status: 'pending',
        escalatedAt: null,
        answerDueAt: new Date(NOW.getTime() + 1),
      }),
    ).toMatchObject({ badge: { label: '원장님 답 기다림' }, escalation: null, action: null });
  });

  it('노쇼면 거절만 할 수 있고, 방문·노쇼 처리 전이면 처리를 먼저 하라고 한다', () => {
    expect(
      panel({ escalatedAt: new Date(DUE.getTime() - 1) }, { visitResult: 'no_show' }),
    ).toMatchObject({
      escalation: '노쇼로 처리됨',
      action: { kind: 'answerable', canRefund: false },
    });
    expect(
      panel({}, { status: 'confirmed', visitResult: null, visitRecordedAt: null }).action,
    ).toEqual({ kind: 'visit_first' });
  });

  it('답한 신청: 옵션마다 결과와 거절 사유, 누가 답했는지를 보여 주고 이미 돌려줌 표시는 겹쳐 쓰지 않는다', () => {
    expect(
      panel(
        {
          status: 'answered',
          answeredAt: NOW,
          answeredByAdmin: true,
          rejectReason: '사진으로 확인했어요',
          items: [
            { optionId: 'opt-long', result: 'rejected' },
            { optionId: 'opt-clinic', result: 'refunded' },
          ],
        },
        { refundedOptionIds: ['opt-clinic'] },
      ),
    ).toMatchObject({
      badge: { label: '답함', variant: 'muted' },
      escalation: '24시간 안에 답하지 않음',
      lines: [
        { id: 'opt-long', resultLabel: '거절', alreadyRefunded: false },
        { id: 'opt-clinic', resultLabel: '돌려줌', alreadyRefunded: false },
      ],
      rejectReason: '사진으로 확인했어요',
      answeredByAdmin: true,
      action: null,
    });
  });
});

describe('openRequestOptionIds (방문 완료 창에서 체크를 풀어 둘 옵션)', () => {
  const ids = (...requests: OptionRefundRequestRow[]) =>
    openRequestOptionIds(optionRefundPanels(requests, target({ visitResult: null }), NOW));

  it('답을 기다리는 신청(원장님 답 기다림·운영자 확인)의 옵션만, 답했거나 닫힌 신청의 옵션은 넣지 않는다', () => {
    const waiting = { escalatedAt: null, answerDueAt: new Date(NOW.getTime() + 1) };
    const longOnly = [{ optionId: 'opt-long', result: null }];
    const answered = request({
      id: 'q-0',
      status: 'answered',
      escalatedAt: null,
      answeredAt: NOW,
      items: [{ optionId: 'opt-clinic', result: 'rejected' }],
    });
    expect(ids(request({ ...waiting, status: 'pending', items: longOnly }), answered)).toEqual([
      'opt-long',
    ]);
    expect(ids(request())).toEqual(['opt-long', 'opt-clinic']);
    expect(ids(answered, request({ status: 'closed' }))).toEqual([]);
    expect(ids()).toEqual([]);
  });
});
