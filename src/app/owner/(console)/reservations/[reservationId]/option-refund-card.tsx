'use client';

// 손님의 받지 않은 옵션 환불 신청 카드 (S-111 ③, #825 정민석). 예약 상세가 신청이 있을 때만 보여 준다.
// - 방문 처리 전: 신청한 옵션과 답 기한, "방문 완료 처리 창에서 같이 답해 주세요"(12/11 nnoinn)
// - 방문 처리 뒤 답을 기다리면: 옵션마다 [돌려주기]·[거절]을 고르고 [답하기](respondOptionRefund). 🟡 처음에는 아무것도 골라져
//   있지 않아 모두 골라야 답할 수 있다(실수로 모두 돌려주지 않게, 12/23 정민석). 거절이 있으면 사유가 필요하다
// - 결제 점검(A-117) 중이면 돌려주는 옵션이 있는 답만 잠그고 그 자리에 점검 문구(#920). 모두 거절은 받는다
// - 운영자 확인·답함·닫힘은 읽기만. 운영자가 대신 답했으면 그렇게 알린다
// 답하면 예약 상세를 다시 받아 답한 결과를 보여 준다.

import { useState, useTransition } from 'react';
import { unstable_rethrow } from 'next/navigation';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Textarea } from '@/components/ui/textarea';
import { formatWon } from '@/lib/format';
import { maintenanceMessageOf } from '@/lib/maintenance-message';
import { OPTION_REFUND_REJECT_REASON_LIMIT } from '@/server/policy/refund';
import type { OwnerOptionRefundRequestView } from '@/server/refunds/option-refund-request-types';

import { ChoiceChips } from '../../choice-chips';
import { respondReservationOptionRefund } from '../actions';
import {
  OWNER_OPTION_REFUND_BADGES,
  OWNER_OPTION_REFUND_RESULT_LABELS,
  OWNER_OPTION_REFUND_TEXTS,
  type OptionRefundCardMode,
  type OptionRefundChoice,
  optionRefundAnswer,
  optionRefundAnswerSummary,
  optionRefundPauseNote,
  ownerOptionRefundDueText,
  ownerOptionRefundRejectReasonText,
  ownerOptionRefundRequestedText,
  rejectReasonFilled,
} from '../option-refund-answer';

const ANSWER_FAILED = '답하지 못했어요. 잠시 뒤 다시 해 주세요.';

export function OptionRefundCard({
  reservationId,
  request,
  mode,
  paymentPause,
}: {
  reservationId: string;
  /** getOptionRefundRequest가 준 가장 최근 신청 */
  request: OwnerOptionRefundRequestView;
  /** optionRefundCardMode(신청 상태와 예약 상태) */
  mode: OptionRefundCardMode;
  /** 결제 점검 중이면 그 문구(getPaymentPauseLabel), 아니면 null */
  paymentPause: string | null;
}) {
  return (
    <Card role="region" aria-label={OWNER_OPTION_REFUND_TEXTS.title}>
      <CardHeader className="flex flex-row items-start justify-between gap-4">
        <div className="flex flex-col gap-1">
          <CardTitle>{OWNER_OPTION_REFUND_TEXTS.title}</CardTitle>
          <p className="text-sm text-muted-foreground">
            {ownerOptionRefundRequestedText(request.requestedAt)}
          </p>
        </div>
        <Badge variant={request.status === 'pending' ? 'warning' : 'muted'}>
          {OWNER_OPTION_REFUND_BADGES[request.status]}
        </Badge>
      </CardHeader>
      <CardContent className="flex flex-col gap-3 text-sm">
        {mode === 'answer' ? (
          <AnswerForm reservationId={reservationId} request={request} paymentPause={paymentPause} />
        ) : (
          <ReadOnly request={request} mode={mode} />
        )}
      </CardContent>
    </Card>
  );
}

/** 답할 수 없는 상태: 신청한 옵션(답했으면 결과)과 지금 상태 안내 */
function ReadOnly({
  request,
  mode,
}: {
  request: OwnerOptionRefundRequestView;
  mode: Exclude<OptionRefundCardMode, 'answer'>;
}) {
  return (
    <>
      <ul className="flex flex-col gap-1">
        {request.options.map((option) => (
          <li key={option.id} className="flex items-center gap-2">
            <span className="flex-1">{option.name}</span>
            <span className="tabular-nums">{formatWon(option.amount)}</span>
            {option.result ? (
              <Badge variant={option.result === 'refunded' ? 'soft' : 'muted'}>
                {OWNER_OPTION_REFUND_RESULT_LABELS[option.result]}
              </Badge>
            ) : null}
          </li>
        ))}
      </ul>
      {request.rejectReason ? (
        <p className="text-muted-foreground">
          {ownerOptionRefundRejectReasonText(request.rejectReason)}
        </p>
      ) : null}
      {mode === 'answerInVisit' ? (
        <>
          <p className="font-medium">{OWNER_OPTION_REFUND_TEXTS.answerInVisit}</p>
          <p className="text-muted-foreground">{ownerOptionRefundDueText(request.answerDueAt)}</p>
        </>
      ) : null}
      {mode === 'adminReview' ? <p>{OWNER_OPTION_REFUND_TEXTS.adminReview}</p> : null}
      {mode === 'closed' ? <p>{OWNER_OPTION_REFUND_TEXTS.closed}</p> : null}
      {mode === 'answered' && request.answeredByAdmin ? (
        <p className="text-muted-foreground">{OWNER_OPTION_REFUND_TEXTS.answeredByAdmin}</p>
      ) : null}
    </>
  );
}

/** 방문 처리 뒤 답하기: 옵션마다 고르고, 거절이 있으면 사유를 적고 [답하기] */
function AnswerForm({
  reservationId,
  request,
  paymentPause,
}: {
  reservationId: string;
  request: OwnerOptionRefundRequestView;
  paymentPause: string | null;
}) {
  const [choices, setChoices] = useState<Record<string, OptionRefundChoice>>({});
  const [reason, setReason] = useState('');
  const [message, setMessage] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const answer = optionRefundAnswer(request.options, choices);
  const summary = optionRefundAnswerSummary(answer);
  const needsReason = answer.rejectedCount > 0;
  const pauseNote = optionRefundPauseNote({
    refundCount: answer.refundOptionIds.length,
    paymentPause,
  });
  const canSubmit =
    answer.complete && rejectReasonFilled(needsReason, reason) && pauseNote === null && !pending;

  function submit() {
    if (!canSubmit) return;
    setMessage(null);
    startTransition(async () => {
      try {
        const answered = await respondReservationOptionRefund({
          reservationId,
          requestId: request.id,
          refundOptionIds: answer.refundOptionIds,
          ...(needsReason ? { rejectReason: reason.trim() } : {}),
        });
        // 답했으면 서버 액션이 예약 상세를 다시 받아 답한 결과 카드로 바뀐다
        if (!answered.ok) setMessage(answered.error.message);
      } catch (caught) {
        unstable_rethrow(caught);
        setMessage(maintenanceMessageOf(caught) ?? ANSWER_FAILED);
      }
    });
  }

  return (
    <>
      <p className="text-muted-foreground">{ownerOptionRefundDueText(request.answerDueAt)}</p>
      <div className="flex flex-col gap-3">
        {request.options.map((option) => (
          <div key={option.id} className="flex flex-wrap items-end justify-between gap-2">
            <ChoiceChips<OptionRefundChoice>
              legend={`${option.name} · ${formatWon(option.amount)}`}
              name={`option-refund-${option.id}`}
              options={[
                { key: 'refund', label: OWNER_OPTION_REFUND_TEXTS.refund },
                { key: 'reject', label: OWNER_OPTION_REFUND_TEXTS.reject },
              ]}
              value={choices[option.id] ?? null}
              onChange={(key) => setChoices((current) => ({ ...current, [option.id]: key }))}
            />
          </div>
        ))}
      </div>
      {needsReason ? (
        <div className="flex flex-col gap-1">
          <label htmlFor="option-refund-reason" className="font-semibold">
            {OWNER_OPTION_REFUND_TEXTS.rejectReasonLabel}
          </label>
          <Textarea
            id="option-refund-reason"
            value={reason}
            maxLength={OPTION_REFUND_REJECT_REASON_LIMIT}
            disabled={pending}
            onChange={(event) => setReason(event.target.value)}
          />
          <p className="text-muted-foreground">{OWNER_OPTION_REFUND_TEXTS.rejectReasonHint}</p>
        </div>
      ) : null}
      {summary ? <p className="font-medium">{summary}</p> : null}
      <p className="text-muted-foreground">{OWNER_OPTION_REFUND_TEXTS.answerNote}</p>
      {message ? (
        <p role="alert" className="text-destructive">
          {message}
        </p>
      ) : null}
      <div className="flex items-center justify-end gap-2">
        {pauseNote ? (
          <p role="status" className="mr-auto font-medium text-destructive">
            {pauseNote}
          </p>
        ) : null}
        <Button type="button" size="lg" disabled={!canSubmit} onClick={submit}>
          {pending ? OWNER_OPTION_REFUND_TEXTS.submitting : OWNER_OPTION_REFUND_TEXTS.submit}
        </Button>
      </div>
    </>
  );
}
