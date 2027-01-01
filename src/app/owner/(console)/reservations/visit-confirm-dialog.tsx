'use client';

// 방문 완료·노쇼 확인 창 (O14, S-405·S-406, #130). 예약 상세의 버튼(visit-actions.tsx)과 대시보드 "처리 필요" 줄(#23 B1)이
// 같이 쓴다. 누르면 바로 처리하지 않고 이 창에서 한 번 더 눌러야 처리된다(처리하면 바꿀 수 없어서).
// 창에는 날짜·서비스·예약번호를 보여줘서 다른 예약을 잘못 처리하지 않게 한다.
// 처리하면 화면이 새로 고쳐진다. 그 사이 다른 곳에서 처리·취소됐으면 창에 그 문구를 보여주고, 확인 버튼을 잠근다.
// 그래서 창은 버튼이 있는 줄 안이 아니라 버튼이 사라져도 남는 자리(화면 전체)에 둔다.
// 손님이 추가 요금 옵션을 골랐으면(S-111 ②) 방문 완료 창에 '옵션' 칸을 둔다. 옵션은 모두 체크된 채로 열리고, 원장님이
// 서비스하지 않은 옵션의 체크를 풀면 그 옵션이 하지 않은 옵션(skippedOptionIds)이 된다(12/11 nnoinn, #827).
// 체크를 푼 옵션 금액은 손님에게 돌려주고 정산에서도 빠진다(강규민 recordVisit). 노쇼 창에는 두지 않는다.
// 결제 점검(A-117) 중에 옵션 체크를 풀면 돌려줄 돈이 생겨 확인 버튼을 잠그고 그 자리에 점검 문구를 보여준다(#920, visitPauseNote).
// 옵션을 그대로 두는 방문 완료와 노쇼는 점검 중에도 처리한다.
// 손님이 받지 않은 옵션 환불을 신청해 답을 기다리면(S-111 ③, #825) 창을 열 때 신청을 읽어, 신청한 옵션을 체크가 풀린 채로 연다.
// 그대로 처리하면 돌려주고, 다시 체크하면 거절이라 거절 사유를 받는다(12/11 nnoinn, recordVisit이 같이 답한다).
// 노쇼 창에는 신청이 투리 확인으로 넘어간다고 알린다. 신청을 읽는 동안과 읽지 못했을 때는 처리 버튼을 잠근다.
// 창을 열어 둔 사이 신청이 올 수 있어서 처리하기 직전에 한 번 더 읽고, 달라졌으면 처리하지 않고 새 신청을 보여 준다(#1034 원-20)

import { useEffect, useState, useTransition } from 'react';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Textarea } from '@/components/ui/textarea';
import { formatWon } from '@/lib/format';
import { maintenanceMessageOf } from '@/lib/maintenance-message';
import { OPTION_REFUND_REJECT_REASON_LIMIT } from '@/server/policy/refund';
import { getOptionRefundRequest } from '@/server/refunds/option-refund-request';
import type { VisitResult } from '@/server/visits/types';

import { recordReservationVisit } from './actions';
import {
  OWNER_OPTION_REFUND_TEXTS,
  pendingRequestOptionIds,
  rejectReasonFilled,
  skippedAfterRecheck,
  visitRejectedOptionIds,
} from './option-refund-answer';
import {
  type ChosenOption,
  OPTION_TEXTS,
  skippedOptionsNotice,
  toggleSkippedOption,
  VISIT_ACTIONS,
  visitPauseNote,
} from './reservation-detail';

const VISIT_UNKNOWN_TEXT =
  '처리됐는지 확인하지 못했어요. 인터넷 연결을 확인하고 다시 눌러 주세요. 이미 처리됐으면 알려 드려요.';

/** 처리하려는 예약과 고른 결과 */
export type VisitTarget = {
  reservationId: string;
  /** 창에 보여줄 예약(visitSummary). 예: "11/1(토) 14:00 커트 · 예약번호 1234-5678-9012" */
  summary: string;
  result: VisitResult;
  /** 손님이 고른 추가 요금 옵션(S-111 ②). 방문 완료 창에서 하지 않은 옵션은 체크를 푼다. 고르지 않았으면 빈 목록 */
  options: ChosenOption[];
};

/** 확인 창 틀. 처리 중(pending)은 창과 안쪽이 같이 써서, 처리하는 동안 바깥을 눌러도 닫히지 않는다 */
export function VisitConfirmDialog({
  target,
  canRecord,
  paymentPause,
  onDone,
}: {
  /** 처리하려는 예약. null이면 창을 닫는다 */
  target: VisitTarget | null;
  /** 아직 처리할 수 있는지(서버 시각 기준). 그 사이 처리·취소돼서 화면이 새로 고쳐지면 false가 된다 */
  canRecord: boolean;
  /** 결제 점검 중이면 그 문구(getPaymentPauseLabel), 아니면 null. 옵션을 빼는 방문 완료만 잠근다 */
  paymentPause: string | null;
  onDone: () => void;
}) {
  const [pending, startTransition] = useTransition();
  return (
    <Dialog open={target !== null} onOpenChange={(open) => !open && !pending && onDone()}>
      {target ? (
        // 다른 예약이나 다른 결과를 열면 지난 문구를 비운다
        <VisitConfirmContent
          key={`${target.reservationId}:${target.result}`}
          target={target}
          canRecord={canRecord}
          paymentPause={paymentPause}
          pending={pending}
          startTransition={startTransition}
          onDone={onDone}
        />
      ) : null}
    </Dialog>
  );
}

/** 창 안쪽. [방문 완료로 처리]·[노쇼로 처리]를 누르면 성공하면 닫고, 실패하면 이유를 보여준다 */
function VisitConfirmContent({
  target,
  canRecord,
  paymentPause,
  pending,
  startTransition,
  onDone,
}: {
  target: VisitTarget;
  canRecord: boolean;
  paymentPause: string | null;
  pending: boolean;
  startTransition: React.TransitionStartFunction;
  onDone: () => void;
}) {
  const [message, setMessage] = useState<string | null>(null);
  // 체크를 푼(하지 않은) 옵션 id(옵션 순서대로). 처음에는 모두 체크돼 있고, 손님 신청을 읽으면 신청한 옵션만 풀어 둔다
  const [skipped, setSkipped] = useState<string[]>([]);
  // 손님이 옵션을 고른 예약이면 답을 기다리는 옵션 환불 신청이 있을 수 있어서 창을 열 때 읽는다
  const hasOptions = target.options.length > 0;
  const [request, setRequest] = useState<
    | { state: 'loading' }
    /** maintenance: 전체 점검이라 읽지 못했으면 그 문구 */
    | { state: 'failed'; maintenance: string | null }
    | { state: 'ready'; requestedIds: string[] }
  >(hasOptions ? { state: 'loading' } : { state: 'ready', requestedIds: [] });
  const [rejectReason, setRejectReason] = useState('');
  const action = VISIT_ACTIONS[target.result];
  // 🟡 노쇼에는 옵션을 뺄 수 없다(S-111 돈 규칙 4번)
  const choosesOptions = target.result === 'visited' && hasOptions;
  const requestedIds = request.state === 'ready' ? request.requestedIds : [];
  // 손님이 신청한 옵션 중 다시 체크한(서비스했다고 한) 것. 있으면 거절 사유를 받는다
  const needsReason = choosesOptions && visitRejectedOptionIds(requestedIds, skipped).length > 0;
  const notice = choosesOptions ? skippedOptionsNotice(target.options, skipped) : null;
  const pauseNote = visitPauseNote({
    result: target.result,
    skippedOptionIds: choosesOptions ? skipped : [],
    paymentPause,
  });
  const blocked =
    request.state !== 'ready' ||
    !rejectReasonFilled(needsReason, rejectReason) ||
    pauseNote !== null;

  useEffect(() => {
    if (!hasOptions) return;
    let current = true;
    getOptionRefundRequest(target.reservationId)
      .then((read) => {
        if (!current) return;
        if (!read.ok) {
          setRequest({ state: 'failed', maintenance: null });
          return;
        }
        const ids = pendingRequestOptionIds(read.data, target.options);
        if (target.result === 'visited') setSkipped(ids);
        setRequest({ state: 'ready', requestedIds: ids });
      })
      .catch((caught) => {
        if (current) setRequest({ state: 'failed', maintenance: maintenanceMessageOf(caught) });
      });
    return () => {
      current = false;
    };
  }, [hasOptions, target.reservationId, target.options, target.result]);

  /** 신청을 다시 읽어 창에 보이는 것과 다르면 새 신청을 보여 주고 true(처리를 멈춘다). 읽지 못해도 처리하지 않는다 */
  async function stoppedByNewRequest(): Promise<boolean> {
    if (!hasOptions) return false;
    try {
      const read = await getOptionRefundRequest(target.reservationId);
      if (!read.ok) {
        setMessage(OWNER_OPTION_REFUND_TEXTS.recheckFailed);
        return true;
      }
      const latestIds = pendingRequestOptionIds(read.data, target.options);
      const nextSkipped = skippedAfterRecheck(target.options, skipped, requestedIds, latestIds);
      if (nextSkipped === null) return false;
      if (choosesOptions) setSkipped(nextSkipped);
      setRequest({ state: 'ready', requestedIds: latestIds });
      setMessage(
        latestIds.some((id) => !requestedIds.includes(id))
          ? OWNER_OPTION_REFUND_TEXTS.newRequest
          : OWNER_OPTION_REFUND_TEXTS.requestChanged,
      );
      return true;
    } catch (caught) {
      setMessage(maintenanceMessageOf(caught) ?? OWNER_OPTION_REFUND_TEXTS.recheckFailed);
      return true;
    }
  }

  function submit() {
    if (blocked) return;
    setMessage(null);
    startTransition(async () => {
      try {
        if (await stoppedByNewRequest()) return;
        const recorded = await recordReservationVisit(
          target.reservationId,
          target.result,
          choosesOptions ? skipped : [],
          needsReason ? rejectReason.trim() : undefined,
        );
        if (recorded.ok) {
          onDone();
          return;
        }
        // 다시 읽은 바로 뒤에 신청이 오면 서버가 거절 사유를 달라고 한다. 적을 칸이 보이게 새 신청을 읽는다
        if (recorded.error.code === 'REASON_REQUIRED' && (await stoppedByNewRequest())) return;
        setMessage(recorded.error.message);
      } catch (caught) {
        // 연결이 끊겨 처리됐는지 모른다. 이미 처리됐으면 다시 누를 때 서버가 두 번 처리하지 않고 알려 준다
        setMessage(maintenanceMessageOf(caught) ?? VISIT_UNKNOWN_TEXT);
      }
    });
  }

  return (
    <DialogContent>
      <DialogHeader>
        <DialogTitle>{action.title}</DialogTitle>
        <DialogDescription>{target.summary}</DialogDescription>
      </DialogHeader>
      {choosesOptions ? (
        <fieldset className="flex flex-col gap-2">
          <legend className="mb-1 text-sm font-semibold">{OPTION_TEXTS.visitLegend}</legend>
          <p className="text-sm text-muted-foreground">
            {requestedIds.length > 0 ? OWNER_OPTION_REFUND_TEXTS.visitHint : OPTION_TEXTS.visitHint}
          </p>
          {target.options.map((option) => (
            <label key={option.id} className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={!skipped.includes(option.id)}
                disabled={pending || !canRecord || request.state !== 'ready'}
                onChange={(event) =>
                  setSkipped((current) =>
                    toggleSkippedOption(target.options, current, option.id, !event.target.checked),
                  )
                }
                className="size-4 shrink-0 accent-primary"
              />
              <span className="flex flex-1 items-center gap-2">
                {option.name}
                {requestedIds.includes(option.id) ? (
                  <Badge variant="warning">{OWNER_OPTION_REFUND_TEXTS.requestedMark}</Badge>
                ) : null}
              </span>
              <span className="tabular-nums">+{formatWon(option.amount)}</span>
            </label>
          ))}
          {notice ? <p className="text-sm font-medium">{notice}</p> : null}
        </fieldset>
      ) : null}
      {needsReason ? (
        <div className="flex flex-col gap-1">
          <label htmlFor="visit-option-refund-reason" className="text-sm font-semibold">
            {OWNER_OPTION_REFUND_TEXTS.rejectReasonLabel}
          </label>
          <Textarea
            id="visit-option-refund-reason"
            value={rejectReason}
            maxLength={OPTION_REFUND_REJECT_REASON_LIMIT}
            disabled={pending || !canRecord}
            onChange={(event) => setRejectReason(event.target.value)}
          />
          <p className="text-sm text-muted-foreground">
            {OWNER_OPTION_REFUND_TEXTS.rejectReasonHint}
          </p>
        </div>
      ) : null}
      {target.result === 'no_show' && requestedIds.length > 0 ? (
        <p className="text-sm font-medium">{OWNER_OPTION_REFUND_TEXTS.noShowNote}</p>
      ) : null}
      {request.state === 'loading' ? (
        <p role="status" className="text-sm text-muted-foreground">
          {OWNER_OPTION_REFUND_TEXTS.loading}
        </p>
      ) : null}
      {request.state === 'failed' ? (
        <p role="alert" className="text-sm text-destructive">
          {request.maintenance ?? OWNER_OPTION_REFUND_TEXTS.loadFailed}
        </p>
      ) : null}
      <p>
        {action.consequence ? `${action.consequence} ` : null}
        <span className="font-semibold">처리하면 바꿀 수 없어요.</span>
      </p>
      {message ? (
        <p role="alert" className="text-sm text-destructive">
          {message}
        </p>
      ) : null}
      <div className="flex items-center justify-end gap-2">
        {pauseNote ? (
          <p role="status" className="mr-auto text-sm font-medium text-destructive">
            {pauseNote}
          </p>
        ) : null}
        <Button type="button" variant="outline" size="lg" disabled={pending} onClick={onDone}>
          {canRecord ? '취소' : '닫기'}
        </Button>
        {/* 그 사이 처리·취소돼서 더는 처리할 수 없으면 확인 버튼을 잠근다 */}
        <Button
          type="button"
          size="lg"
          variant={target.result === 'no_show' ? 'destructive' : 'default'}
          disabled={pending || !canRecord || blocked}
          onClick={submit}
        >
          {pending ? '처리하는 중…' : action.confirm}
        </Button>
      </div>
    </DialogContent>
  );
}
