'use client';

// 원장님 사정 취소 뒤 같이 마감된 매물 [다시 열기] (S-110, SAME-05·07, #787 12/8 nnoinn).
// - 예약 상세 카드(SameTimeReopenCard): 시작 전이고 다시 열 것이 있을 때 예약 상세가 보여 준다. 열면 결과를 그 자리에 보여 준다
// - 취소를 마친 창(SameTimeReopenPanel): 취소 결과 아래에서 다시 열지 묻는다. [나중에]는 창만 닫고, 열면 예약 상세를 다시 받는다
// 다시 열기는 reopenOwnerFaultSameTime(강규민 reopenSameTimeAfterOwnerFault)이 한 번만 한다.
// 그사이 이미 열었거나 시작이 지나 더 열 수 없으면 버튼 대신 까닭만 남긴다(SAME-10)

import { useState, useTransition } from 'react';
import { unstable_rethrow } from 'next/navigation';

import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { useRefresh } from '@/components/ui/use-refresh';

import { reopenOwnerFaultSameTime } from '../actions';
import {
  REOPEN_FAILED,
  REOPEN_LATER,
  REOPEN_LATER_NOTE,
  REOPEN_SUBMIT,
  REOPEN_TITLE,
  type ReopenCounts,
  reopenOutcome,
  reopenDoneText,
  reopenQuestion,
} from '../same-time-reopen';

/**
 * [다시 열기]를 누르고 결과를 담는다. 끝났으면 그 글(finished: 연 개수나 더 열 수 없는 까닭)이 있고 버튼을 없앤다.
 * 다시 눌러 볼 수 있으면 안내(message)만 있다
 */
function useReopen(reservationId: string, onReopened?: () => void) {
  const [pending, startTransition] = useTransition();
  const [finished, setFinished] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  function reopen() {
    setMessage(null);
    startTransition(async () => {
      try {
        const result = await reopenOwnerFaultSameTime(reservationId);
        if (!result.ok) {
          setMessage(result.error.message);
          return;
        }
        const outcome = reopenOutcome(result.data);
        if (outcome.kind === 'done') {
          setFinished(reopenDoneText(outcome.counts));
          onReopened?.();
        } else if (outcome.kind === 'blocked') {
          setFinished(outcome.reason);
        } else {
          setMessage(outcome.message);
        }
      } catch (caught) {
        unstable_rethrow(caught);
        setMessage(REOPEN_FAILED);
      }
    });
  }

  return { pending, finished, message, reopen };
}

/** 예약 상세: 원장님 사정으로 취소한 예약이고 시작 전이며 다시 열 것이 있을 때 */
export function SameTimeReopenCard({
  reservationId,
  counts,
}: {
  reservationId: string;
  counts: ReopenCounts;
}) {
  const { pending, finished, message, reopen } = useReopen(reservationId);

  return (
    <Card>
      <CardHeader className="flex flex-row items-start justify-between gap-4">
        <div className="flex flex-col gap-1">
          <CardTitle>{REOPEN_TITLE}</CardTitle>
          {finished ? (
            <p role="status" className="text-sm">
              {finished}
            </p>
          ) : (
            reopenQuestion(counts).map((line) => (
              <p key={line} className="text-sm text-muted-foreground">
                {line}
              </p>
            ))
          )}
        </div>
        {finished ? null : (
          <Button type="button" size="lg" disabled={pending} onClick={reopen}>
            {REOPEN_SUBMIT}
          </Button>
        )}
      </CardHeader>
      {message ? (
        <CardContent>
          <p role="alert" className="text-sm text-destructive">
            {message}
          </p>
        </CardContent>
      ) : null}
    </Card>
  );
}

/** 취소를 마친 창 아래: 다시 열지 묻는다. [나중에]는 창을 닫고, 열면 결과와 [확인]을 보여 준다 */
export function SameTimeReopenPanel({
  reservationId,
  counts,
  onClose,
}: {
  reservationId: string;
  counts: ReopenCounts;
  onClose: () => void;
}) {
  const refresh = useRefresh();
  // 열었으면 예약 상세의 [다시 열기] 카드가 사라지게 다시 받는다
  const { pending, finished, message, reopen } = useReopen(reservationId, () => void refresh());

  return (
    <section aria-label={REOPEN_TITLE} className="flex flex-col gap-3 rounded-md border p-4">
      <h3 className="font-semibold">{REOPEN_TITLE}</h3>
      {finished ? (
        <p role="status">{finished}</p>
      ) : (
        <>
          {reopenQuestion(counts).map((line) => (
            <p key={line} className="text-sm">
              {line}
            </p>
          ))}
          <p className="text-sm text-muted-foreground">{REOPEN_LATER_NOTE}</p>
        </>
      )}
      {message ? (
        <p role="alert" className="text-sm text-destructive">
          {message}
        </p>
      ) : null}
      <div className="flex justify-end gap-2">
        {finished ? (
          <Button type="button" size="lg" onClick={onClose}>
            확인
          </Button>
        ) : (
          <>
            <Button type="button" variant="outline" size="lg" disabled={pending} onClick={onClose}>
              {REOPEN_LATER}
            </Button>
            <Button type="button" size="lg" disabled={pending} onClick={reopen}>
              {REOPEN_SUBMIT}
            </Button>
          </>
        )}
      </div>
    </section>
  );
}
