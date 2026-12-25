'use client';

import { useId, useState, useTransition } from 'react';

import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { useRefresh } from '@/components/ui/use-refresh';
import { formatWon } from '@/lib/format';
import { ADMIN_REASON_LIMIT } from '@/server/policy/admin';
import { OPTION_REFUND_REJECT_REASON_LIMIT } from '@/server/policy/refund';
import { answerOptionRefundAsAdmin } from '@/server/refunds/admin-option-refund';

import { RESULT_UNKNOWN_MESSAGE } from '../../result-unknown';
import type { OptionRefundLine } from './option-refund-panel';

type Answer = 'refund' | 'reject';

// 운영자 예약 상세의 [답하기](S-111 ③ 4번, #825). 넘어온 신청의 옵션마다 돌려주기·거절을 고른다(미리 골라 두지 않는다).
// 거절 사유는 손님과 원장님에게 보이고, 처리 사유는 운영자 처리 기록에만 남는다. 돌려줄 금액은 서버가 정한다.
// 이미 돌려준 옵션은 고르지 않는다. 노쇼로 처리된 예약은 거절만 할 수 있다(🟡 돌려주려면 먼저 방문으로 바꾼다)
export function OptionRefundAction({
  reservationId,
  requestId,
  lines,
  canRefund,
}: {
  reservationId: string;
  requestId: string;
  lines: readonly OptionRefundLine[];
  /** 돌려줄 수 있는 예약인지. 노쇼로 처리됐으면 false */
  canRefund: boolean;
}) {
  const refresh = useRefresh();
  const fieldId = useId();
  const [open, setOpen] = useState(false);
  const [answers, setAnswers] = useState<Record<string, Answer>>({});
  const [rejectReason, setRejectReason] = useState('');
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const choosable = lines.filter((line) => !line.alreadyRefunded);
  const refunding = choosable.filter((line) => answers[line.id] === 'refund');
  const rejecting = choosable.some((line) => answers[line.id] === 'reject');
  const ready =
    choosable.every((line) => answers[line.id]) &&
    (!rejecting || rejectReason.trim() !== '') &&
    reason.trim() !== '';

  function submit() {
    setError(null);
    startTransition(async () => {
      try {
        const result = await answerOptionRefundAsAdmin({
          reservationId,
          requestId,
          refundOptionIds: refunding.map((line) => line.id),
          rejectReason: rejecting ? rejectReason : undefined,
          reason,
        });
        if (!result.ok) {
          setError(result.error.message);
          return;
        }
        setOpen(false);
        await refresh();
      } catch {
        setError(RESULT_UNKNOWN_MESSAGE);
      }
    });
  }

  function close() {
    if (pending) return;
    setOpen(false);
    setError(null);
  }

  return (
    <>
      <Button className="self-start" onClick={() => setOpen(true)}>
        답하기
      </Button>
      <Dialog open={open} onOpenChange={(next) => (next ? setOpen(true) : close())}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>옵션 환불 신청에 답할까요?</DialogTitle>
            <DialogDescription>
              원장님이 답한 것과 같아요. 돌려주는 옵션은 바로 환불되고 정산에서 빠져요. 손님과
              원장님에게 알림이 가고, 되돌릴 수 없어요.
            </DialogDescription>
          </DialogHeader>
          <div className="flex flex-col gap-3">
            {lines.map((line) => (
              <fieldset
                key={line.id}
                className="flex flex-wrap items-center justify-between gap-2 text-sm"
              >
                <legend className="float-left">
                  {line.name} {formatWon(line.amount)}
                </legend>
                {line.alreadyRefunded ? (
                  <span className="text-muted-foreground">이미 돌려줌</span>
                ) : (
                  <span className="flex gap-4">
                    {(['refund', 'reject'] as const).map((value) => (
                      <label key={value} className="flex items-center gap-1.5">
                        <input
                          type="radio"
                          className="accent-primary"
                          name={`${fieldId}-${line.id}`}
                          checked={answers[line.id] === value}
                          disabled={value === 'refund' && !canRefund}
                          onChange={() =>
                            setAnswers((current) => ({ ...current, [line.id]: value }))
                          }
                        />
                        {value === 'refund' ? '돌려주기' : '거절'}
                      </label>
                    ))}
                  </span>
                )}
              </fieldset>
            ))}
            {canRefund ? null : (
              <p className="text-xs text-muted-foreground">
                노쇼로 처리된 예약은 옵션을 돌려줄 수 없어요. 손님이 왔다면 먼저 [방문으로 바꾸기]를
                눌러 주세요.
              </p>
            )}
            {refunding.length > 0 ? (
              <p className="text-xs text-muted-foreground">
                돌려줄 옵션 금액 {formatWon(refunding.reduce((sum, line) => sum + line.amount, 0))}.
                쿠폰을 써서 손님이 낸 돈이 더 적으면 낸 돈까지만 돌려줘요.
              </p>
            ) : null}
          </div>
          {rejecting ? (
            <div className="flex flex-col gap-2">
              <Label htmlFor={`${fieldId}-reject`}>거절 사유</Label>
              <Textarea
                id={`${fieldId}-reject`}
                value={rejectReason}
                onChange={(event) => setRejectReason(event.target.value)}
                maxLength={OPTION_REFUND_REJECT_REASON_LIMIT}
                rows={3}
                placeholder="예: 샵에서 기장 추가 시술을 한 것을 사진으로 확인했어요"
              />
              <p className="text-xs text-muted-foreground">손님과 원장님에게 보여요.</p>
            </div>
          ) : null}
          <div className="flex flex-col gap-2">
            <Label htmlFor={`${fieldId}-reason`}>처리 사유</Label>
            <Textarea
              id={`${fieldId}-reason`}
              value={reason}
              onChange={(event) => setReason(event.target.value)}
              maxLength={ADMIN_REASON_LIMIT}
              rows={3}
              placeholder="예: 원장님과 통화해 시술하지 않은 것을 확인함"
            />
            <p className="text-xs text-muted-foreground">
              운영자 처리 기록에 남아요. 손님·원장님에게는 보이지 않아요.
            </p>
          </div>
          {error ? (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          ) : null}
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={close} disabled={pending}>
              취소
            </Button>
            <Button onClick={submit} disabled={pending || !ready}>
              답하기
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
