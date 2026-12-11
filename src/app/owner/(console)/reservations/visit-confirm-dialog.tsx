'use client';

// 방문 완료·노쇼 확인 창 (O14, S-405·S-406, #130). 예약 상세의 버튼(visit-actions.tsx)과 대시보드 "처리 필요" 줄(#23 B1)이
// 같이 쓴다. 누르면 바로 처리하지 않고 이 창에서 한 번 더 눌러야 처리된다(처리하면 바꿀 수 없어서).
// 창에는 날짜·서비스·예약번호를 보여줘서 다른 예약을 잘못 처리하지 않게 한다.
// 처리하면 화면이 새로 고쳐진다. 그 사이 다른 곳에서 처리·취소됐으면 창에 그 문구를 보여주고, 확인 버튼을 잠근다.
// 그래서 창은 버튼이 있는 줄 안이 아니라 버튼이 사라져도 남는 자리(화면 전체)에 둔다.
// 손님이 추가 요금 옵션을 골랐으면(S-111 ②) 방문 완료 창에 '옵션' 칸을 둔다. 옵션은 모두 체크된 채로 열리고, 원장님이
// 서비스하지 않은 옵션의 체크를 풀면 그 옵션이 하지 않은 옵션(skippedOptionIds)이 된다(12/11 nnoinn, #827).
// 체크를 푼 옵션 금액은 손님에게 돌려주고 정산에서도 빠진다(강규민 recordVisit). 노쇼 창에는 두지 않는다.

import { useState, useTransition } from 'react';

import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { formatWon } from '@/lib/format';
import type { VisitResult } from '@/server/visits/types';

import { recordReservationVisit } from './actions';
import {
  type ChosenOption,
  OPTION_TEXTS,
  skippedOptionsNotice,
  toggleSkippedOption,
  VISIT_ACTIONS,
} from './reservation-detail';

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
  onDone,
}: {
  /** 처리하려는 예약. null이면 창을 닫는다 */
  target: VisitTarget | null;
  /** 아직 처리할 수 있는지(서버 시각 기준). 그 사이 처리·취소돼서 화면이 새로 고쳐지면 false가 된다 */
  canRecord: boolean;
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
  pending,
  startTransition,
  onDone,
}: {
  target: VisitTarget;
  canRecord: boolean;
  pending: boolean;
  startTransition: React.TransitionStartFunction;
  onDone: () => void;
}) {
  const [message, setMessage] = useState<string | null>(null);
  // 체크를 푼(하지 않은) 옵션 id(옵션 순서대로). 처음에는 모두 체크돼 있어서 비어 있다
  const [skipped, setSkipped] = useState<string[]>([]);
  const action = VISIT_ACTIONS[target.result];
  // 🟡 노쇼에는 옵션을 뺄 수 없다(S-111 돈 규칙 4번)
  const choosesOptions = target.result === 'visited' && target.options.length > 0;
  const notice = choosesOptions ? skippedOptionsNotice(target.options, skipped) : null;

  function submit() {
    setMessage(null);
    startTransition(async () => {
      const recorded = await recordReservationVisit(
        target.reservationId,
        target.result,
        choosesOptions ? skipped : [],
      );
      if (!recorded.ok) {
        setMessage(recorded.error.message);
        return;
      }
      onDone();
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
          <p className="text-sm text-muted-foreground">{OPTION_TEXTS.visitHint}</p>
          {target.options.map((option) => (
            <label key={option.id} className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={!skipped.includes(option.id)}
                disabled={pending || !canRecord}
                onChange={(event) =>
                  setSkipped((current) =>
                    toggleSkippedOption(target.options, current, option.id, !event.target.checked),
                  )
                }
                className="size-4 shrink-0 accent-primary"
              />
              <span className="flex-1">{option.name}</span>
              <span className="tabular-nums">+{formatWon(option.amount)}</span>
            </label>
          ))}
          {notice ? <p className="text-sm font-medium">{notice}</p> : null}
        </fieldset>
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
      <div className="flex justify-end gap-2">
        <Button type="button" variant="outline" size="lg" disabled={pending} onClick={onDone}>
          {canRecord ? '취소' : '닫기'}
        </Button>
        {/* 그 사이 처리·취소돼서 더는 처리할 수 없으면 확인 버튼을 잠근다 */}
        <Button
          type="button"
          size="lg"
          variant={target.result === 'no_show' ? 'destructive' : 'default'}
          disabled={pending || !canRecord}
          onClick={submit}
        >
          {pending ? '처리하는 중…' : action.confirm}
        </Button>
      </div>
    </DialogContent>
  );
}
