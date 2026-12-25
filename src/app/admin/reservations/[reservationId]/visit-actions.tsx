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
import type { ExtraOption } from '@/db/schema/shops';
import { formatWon } from '@/lib/format';
import { ADMIN_REASON_LIMIT } from '@/server/policy/admin';
import { NO_SHOW_PENALTY_RATE, OPTION_REFUND_REJECT_REASON_LIMIT } from '@/server/policy/refund';
import { recordVisitAsAdmin, reverseNoShowAsAdmin } from '@/server/visits/admin-visit';

import { RESULT_UNKNOWN_MESSAGE } from '../../result-unknown';

type VisitActionKind = 'visited' | 'no_show' | 'reverse';

const TEXT: Record<
  VisitActionKind,
  { button: string; title: string; description: string; submit: string }
> = {
  visited: {
    button: '방문 완료',
    title: '원장님 대신 방문 완료로 처리할까요?',
    description:
      '원장님이 처리한 것과 같아요. 처리하면 원장님은 바꿀 수 없어요. 원장님에게 운영자가 처리했다는 알림이 가요.',
    submit: '방문 완료로 처리',
  },
  no_show: {
    button: '노쇼',
    title: '원장님 대신 노쇼로 처리할까요?',
    description: `원장님이 처리한 것과 같아요(위약금 ${NO_SHOW_PENALTY_RATE}%, 판매가 그대로 정산). 손님에게 노쇼 알림이, 원장님에게 운영자가 처리했다는 알림이 가요.`,
    submit: '노쇼로 처리',
  },
  reverse: {
    button: '방문으로 바꾸기',
    title: '노쇼를 방문으로 바꿀까요?',
    description:
      '원장님이 잘못 누른 노쇼를 바로잡아요. 정산은 판매가 그대로예요. 손님에게 노쇼가 취소됐다는 알림이, 원장님에게 운영자가 바꿨다는 알림이 가요.',
    submit: '방문으로 바꾸기',
  },
};

// 운영자 예약 상세의 방문·노쇼 버튼(#373 ③). 사유(필수)를 받고 확인 창에서 한 번 더 확인한다.
// 방문 완료 창에는 손님이 고른 옵션이 있으면 '옵션' 칸을 둔다(S-111 ②). 원장님 창처럼 모두 체크된 채로 열리고, 하지 않은 옵션의 체크를 푼다
// (12/11 nnoinn, #827). 체크를 푼 옵션 금액은 손님에게 돌려주고 정산에서 빠진다.
// 손님이 환불을 신청해 답을 기다리는 옵션(S-111 ③)은 체크가 풀린 채로 열린다. 그대로 처리하면 돌려주고, 다시 체크하면 거절이라 손님에게 보일
// 사유를 받는다. 노쇼로 처리하면 신청은 운영자 확인으로 남아 '옵션 환불 신청' 칸에서 답한다.
// 성공하면 창을 닫고 화면을 새로 읽어 바뀐 상태를 보여 준다
export function VisitAction({
  reservationId,
  kind,
  variant = 'outline',
  options = [],
  requestedOptionIds = [],
}: {
  reservationId: string;
  kind: VisitActionKind;
  variant?: 'outline' | 'destructive';
  /** 손님이 고른 옵션(방문 완료 창에서만 쓴다) */
  options?: readonly ExtraOption[];
  /** 답을 기다리는 옵션 환불 신청(S-111 ③)의 옵션 id. 이 값이 바뀌면 부르는 쪽이 key로 창을 새로 만든다 */
  requestedOptionIds?: readonly string[];
}) {
  const refresh = useRefresh();
  const fieldId = useId();
  const reasonId = `${fieldId}-reason`;
  const text = TEXT[kind];
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState('');
  // 체크를 푼(하지 않은) 옵션 id
  const [skipped, setSkipped] = useState<readonly string[]>(requestedOptionIds);
  const [rejectReason, setRejectReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  // 창을 연 뒤 손님이 새로 신청했다. 닫을 때 화면을 새로 읽는다
  const [outdated, setOutdated] = useState(false);
  const [pending, startTransition] = useTransition();

  const choosesOptions = kind === 'visited' && options.length > 0;
  const skippedAmount = options
    .filter((option) => skipped.includes(option.id))
    .reduce((sum, option) => sum + option.amount, 0);
  const rejecting = choosesOptions && requestedOptionIds.some((id) => !skipped.includes(id));

  function submit() {
    setError(null);
    startTransition(async () => {
      try {
        const result =
          kind === 'reverse'
            ? await reverseNoShowAsAdmin({ reservationId, reason })
            : await recordVisitAsAdmin({
                reservationId,
                result: kind,
                reason,
                skippedOptionIds: choosesOptions ? [...skipped] : [],
                optionRefundRejectReason: rejecting ? rejectReason : undefined,
              });
        if (!result.ok) {
          const requestedMeanwhile = result.error.code === 'REJECT_REASON_REQUIRED' && !rejecting;
          setOutdated(requestedMeanwhile);
          setError(
            requestedMeanwhile
              ? '그 사이 손님이 옵션 환불을 신청했어요. 창을 닫고 신청을 확인한 뒤 다시 처리해 주세요.'
              : result.error.message,
          );
          return;
        }
        setOpen(false);
        setReason('');
        setRejectReason('');
        setSkipped(requestedOptionIds);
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
    if (outdated) {
      setOutdated(false);
      void refresh();
    }
  }

  return (
    <>
      <Button variant={variant} onClick={() => setOpen(true)}>
        {text.button}
      </Button>
      <Dialog open={open} onOpenChange={(next) => (next ? setOpen(true) : close())}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{text.title}</DialogTitle>
            <DialogDescription>{text.description}</DialogDescription>
          </DialogHeader>
          {choosesOptions ? (
            <fieldset className="flex flex-col gap-2">
              <legend className="mb-1 text-sm font-medium">옵션</legend>
              <p className="text-xs text-muted-foreground">
                서비스하지 않은 옵션이 있으면 체크를 풀어 주세요
              </p>
              {options.map((option) => (
                <label key={option.id} className="flex items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    className="size-4 shrink-0 accent-primary"
                    checked={!skipped.includes(option.id)}
                    onChange={(event) =>
                      setSkipped((current) =>
                        event.target.checked
                          ? current.filter((id) => id !== option.id)
                          : [...current, option.id],
                      )
                    }
                  />
                  {option.name} {formatWon(option.amount)}
                  {requestedOptionIds.includes(option.id) ? (
                    <span className="text-xs text-muted-foreground">손님이 환불을 신청함</span>
                  ) : null}
                </label>
              ))}
              {skipped.length > 0 ? (
                <p className="text-xs text-muted-foreground">
                  체크를 푼 옵션 {formatWon(skippedAmount)}은 손님에게 돌려주고 정산에서 빠져요.
                  처리하면 바꿀 수 없어요.
                </p>
              ) : null}
            </fieldset>
          ) : null}
          {rejecting ? (
            <div className="flex flex-col gap-2">
              <Label htmlFor={`${fieldId}-reject`}>환불 신청 거절 사유</Label>
              <Textarea
                id={`${fieldId}-reject`}
                value={rejectReason}
                onChange={(event) => setRejectReason(event.target.value)}
                maxLength={OPTION_REFUND_REJECT_REASON_LIMIT}
                rows={3}
                placeholder="예: 샵에서 기장 추가 시술을 한 것을 사진으로 확인했어요"
              />
              <p className="text-xs text-muted-foreground">
                손님이 신청한 옵션을 체크하면 환불 신청을 거절해요. 사유는 손님과 원장님에게 보여요.
              </p>
            </div>
          ) : null}
          {kind === 'no_show' && requestedOptionIds.length > 0 ? (
            <p className="text-sm text-muted-foreground">
              손님의 옵션 환불 신청은 운영자 확인으로 남아요. 처리한 뒤 &apos;옵션 환불 신청&apos;
              칸에서 답해 주세요. 노쇼로 처리된 예약은 옵션을 돌려줄 수 없어요.
            </p>
          ) : null}
          <div className="flex flex-col gap-2">
            <Label htmlFor={reasonId}>{rejecting ? '처리 사유' : '사유'}</Label>
            <Textarea
              id={reasonId}
              value={reason}
              onChange={(event) => setReason(event.target.value)}
              maxLength={ADMIN_REASON_LIMIT}
              rows={3}
              placeholder="예: 원장님이 전화로 요청함, 손님이 방문한 것을 원장님과 확인함"
            />
            <p className="text-xs text-muted-foreground">
              사유는 운영자 처리 기록에 남아요. 손님·원장님에게는 보이지 않아요.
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
            <Button
              onClick={submit}
              disabled={
                pending ||
                outdated ||
                reason.trim() === '' ||
                (rejecting && rejectReason.trim() === '')
              }
            >
              {text.submit}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
