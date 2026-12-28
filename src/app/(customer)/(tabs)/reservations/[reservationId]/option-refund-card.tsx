'use client';

import { useId, useLayoutEffect, useState } from 'react';
import { cn } from 'cn';
import { unstable_rethrow } from 'next/navigation';

import { extraOptionAmountText } from '@/app/(customer)/(tabs)/slots/[slotId]/extra-options';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { useLeavableTask } from '@/components/ui/use-leavable-task';
import { useRefresh } from '@/components/ui/use-refresh';
import { maintenanceMessageOf } from '@/lib/maintenance-message';
import { requestOptionRefund } from '@/server/refunds/option-refund-request';
import type { OptionRefundRequestErrorCode } from '@/server/refunds/option-refund-request-errors';
import type { OptionRefundOption } from '@/server/refunds/option-refund-request-types';

import { DetailCard } from './detail-card';
import { type OptionRefundCardView, toggleRequestOption } from './option-refund-rules';
import {
  OPTION_REFUND_ASK_TITLE,
  OPTION_REFUND_DIALOG_DESCRIPTION,
  OPTION_REFUND_DONE_TITLE,
  OPTION_REFUND_PICK_LEGEND,
  OPTION_REFUND_SUBMIT,
  OPTION_REFUND_SUBMIT_FAILED,
  OPTION_REFUND_SUBMITTING,
  OPTION_REFUND_TITLE,
  optionRefundDoneText,
} from './option-refund-texts';

// 다시 눌러도 결과가 같은 실패. [신청하기]를 막고, 창을 닫으면 상세를 새로 읽어 바뀐 상태(답 기다림·기한 지남·남은 옵션)를 보여 준다
const FINAL_FAILURES: readonly string[] = [
  'RESERVATION_NOT_FOUND',
  'NOT_ALLOWED',
  'NOT_STARTED',
  'DEADLINE_PASSED',
  'REQUEST_PENDING',
  'NO_OPTIONS',
  'INVALID_OPTIONS',
] satisfies OptionRefundRequestErrorCode[];

/**
 * 받지 않은 옵션 환불 신청 칸 (S-111 ③, #825). 내 예약 상세의 결제·환불 내역 아래, 이의제기 칸 바로 위에 둔다.
 * 무엇을 보일지는 optionRefundCardView가 서버 값으로 정하고, 이 칸은 그대로 그린다.
 * - 가장 최근 신청: 상태 배지, 신청한 옵션(답을 받았으면 옵션마다 돌려줌·거절), 안내, 거절 사유
 * - 지금 신청할 수 있으면 기한 안내와 [옵션 환불 신청] → 받지 않은 옵션 고르기 → 신청
 */
export function OptionRefundCard({
  reservationId,
  view,
}: {
  reservationId: string;
  view: OptionRefundCardView;
}) {
  const { latest, request } = view;
  return (
    <DetailCard aria-label={OPTION_REFUND_TITLE}>
      {latest ? (
        <>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="font-semibold">{OPTION_REFUND_TITLE}</h3>
            {latest.badge ? (
              <Badge variant={latest.badge.closed ? 'muted' : 'secondary'}>
                {latest.badge.label}
              </Badge>
            ) : null}
          </div>
          <p className="text-sm text-muted-foreground">{latest.requestedText}</p>
          <ul aria-label="신청한 옵션" className="flex flex-col gap-1">
            {latest.lines.map((line) => (
              <li key={line.id} className="flex justify-between gap-3 pl-3 text-sm">
                <span className="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-0.5">
                  <span className="break-words">{line.name}</span>
                  {line.result ? (
                    <Badge variant={line.result.kind === 'refunded' ? 'soft' : 'destructive'}>
                      {line.result.label}
                    </Badge>
                  ) : null}
                </span>
                <span className="shrink-0 tabular-nums">{extraOptionAmountText(line.amount)}</span>
              </li>
            ))}
          </ul>
          {latest.statusText ? <p className="text-sm">{latest.statusText}</p> : null}
          {latest.refundedNote ? (
            <p className="text-sm text-muted-foreground">{latest.refundedNote}</p>
          ) : null}
          {latest.rejectReasonText ? (
            <p className="rounded-lg bg-muted p-3 text-sm break-words whitespace-pre-line">
              {latest.rejectReasonText}
            </p>
          ) : null}
          {latest.rejectedNote ? <p className="text-sm">{latest.rejectedNote}</p> : null}
        </>
      ) : (
        <h3 className="font-semibold">{OPTION_REFUND_ASK_TITLE}</h3>
      )}
      {request ? (
        <div className={cn('flex flex-col gap-2', latest && 'mt-1 border-t pt-3')}>
          <p className="text-sm text-muted-foreground">{request.text}</p>
          <RequestButton reservationId={reservationId} options={request.options} />
        </div>
      ) : null}
    </DetailCard>
  );
}

/** [옵션 환불 신청]과 받지 않은 옵션을 고르는 창. 신청하면 창에 답 기한을 보여 주고, 닫으면 상세를 새로 읽는다 */
function RequestButton({
  reservationId,
  options,
}: {
  reservationId: string;
  options: OptionRefundOption[];
}) {
  const refresh = useRefresh();
  const legendId = useId();
  const [open, setOpen] = useState(false);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [message, setMessage] = useState<string | null>(null);
  const [blocked, setBlocked] = useState(false);
  const [done, setDone] = useState<{ answerDueAt: string } | null>(null);
  const { pending, run } = useLeavableTask({ keepWaiting: true });

  // 떠났다 돌아오면 Next.js가 이 화면을 상태 그대로 다시 보여준다(Activity). 열려 있던 창은 닫아 둔다
  useLayoutEffect(() => () => setOpen(false), []);

  function handleOpenChange(next: boolean) {
    if (next) {
      if (!blocked) setMessage(null);
      setOpen(true);
      return;
    }
    if (pending) return;
    setOpen(false);
    // 신청했거나 상태가 바뀐 예약이면 상세를 새로 읽어 신청 상태·남은 옵션으로 바꾼다
    if (done || blocked) void refresh();
  }

  function handleSubmit() {
    if (selectedIds.length === 0 || blocked) return;
    setMessage(null);
    run(async (signal) => {
      try {
        const result = await requestOptionRefund({ reservationId, optionIds: selectedIds });
        // 답을 기다리다 떠났으면 창은 이미 닫혔다. 닫을 때 하던 새로 읽기를 지금 해 둔다
        if (signal.aborted) void refresh();
        if (result.ok) {
          setDone({ answerDueAt: result.data.answerDueAt });
          return;
        }
        if (FINAL_FAILURES.includes(result.error.code)) setBlocked(true);
        setMessage(result.error.message);
      } catch (caught) {
        unstable_rethrow(caught);
        setMessage(maintenanceMessageOf(caught) ?? OPTION_REFUND_SUBMIT_FAILED);
      }
    });
  }

  return (
    <>
      <Button
        variant="outline"
        className="self-start max-md:h-10"
        onClick={() => handleOpenChange(true)}
      >
        {OPTION_REFUND_TITLE}
      </Button>
      <Dialog open={open} onOpenChange={handleOpenChange}>
        <DialogContent showCloseButton={!pending}>
          {done ? (
            <>
              <DialogHeader>
                <DialogTitle>{OPTION_REFUND_DONE_TITLE}</DialogTitle>
                <DialogDescription>{optionRefundDoneText(done.answerDueAt)}</DialogDescription>
              </DialogHeader>
              <div className="flex justify-end max-md:*:h-10">
                <Button variant="outline" onClick={() => handleOpenChange(false)}>
                  닫기
                </Button>
              </div>
            </>
          ) : (
            <>
              <DialogHeader>
                <DialogTitle>{OPTION_REFUND_TITLE}</DialogTitle>
                <DialogDescription>{OPTION_REFUND_DIALOG_DESCRIPTION}</DialogDescription>
              </DialogHeader>
              <fieldset
                className="flex min-w-0 flex-col gap-2.5 rounded-xl border p-4"
                disabled={pending || blocked}
                aria-labelledby={legendId}
              >
                <legend id={legendId} className="px-1 text-sm font-semibold">
                  {OPTION_REFUND_PICK_LEGEND}
                </legend>
                {options.map((option) => (
                  <label
                    key={option.id}
                    className="flex items-center gap-3 text-sm max-md:min-h-10"
                  >
                    <input
                      type="checkbox"
                      className="size-4 shrink-0 accent-primary"
                      checked={selectedIds.includes(option.id)}
                      onChange={(e) =>
                        setSelectedIds(
                          toggleRequestOption(options, selectedIds, option.id, e.target.checked),
                        )
                      }
                    />
                    <span className="flex min-w-0 flex-1 items-baseline justify-between gap-3">
                      <span className="min-w-0 break-words">{option.name}</span>
                      <span className="shrink-0 tabular-nums">
                        {extraOptionAmountText(option.amount)}
                      </span>
                    </span>
                  </label>
                ))}
              </fieldset>
              {message ? (
                <p role="alert" className="text-sm text-destructive">
                  {message}
                </p>
              ) : null}
              <div className="flex justify-end gap-2 max-md:*:h-10">
                <Button
                  variant="outline"
                  onClick={() => handleOpenChange(false)}
                  disabled={pending}
                >
                  닫기
                </Button>
                <Button
                  onClick={handleSubmit}
                  disabled={selectedIds.length === 0 || blocked || pending}
                >
                  {pending ? OPTION_REFUND_SUBMITTING : OPTION_REFUND_SUBMIT}
                </Button>
              </div>
            </>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}
