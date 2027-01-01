'use client';

import { useState, useTransition } from 'react';

import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Skeleton } from '@/components/ui/skeleton';
import { formatWon } from '@/lib/format';
import { previewOwnerFaultChange } from '@/server/refunds/dispute-owner-fault';
import { OWNER_FAULT_CHANGE_ERRORS } from '@/server/refunds/dispute-owner-fault-errors';
import type { OwnerFaultChangePreview } from '@/server/refunds/types';

import { RESULT_UNKNOWN_MESSAGE } from '../../result-unknown';
import { changeToOwnerFaultAction } from '../actions';

// 결론 [원장님 사정 취소로 바꿈](A-104)의 버튼과 확인 창. 다른 결론과 달리 손님에게 돈이 돌아가서 창이 따로 있다.
// 창을 열 때마다 서버가 계산한 금액을 새로 읽는다(상세를 열어 둔 사이 옵션 환불이 끝났을 수 있다). 화면은 금액을 계산하지 않는다.
// 끝나면 서버 함수가 화면을 새로 읽게 해서 결론이 보이고 이 버튼은 사라진다
export function OwnerFaultChange({
  disputeId,
  memo,
}: {
  disputeId: string;
  /** 결론 메모(필수). 이미 시작해서 환불 결과를 기다리고 있으면 null: 처음 저장한 메모와 금액으로 이어서 한다 */
  memo: string | null;
}) {
  const [open, setOpen] = useState(false);
  const [preview, setPreview] = useState<OwnerFaultChangePreview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, startLoading] = useTransition();
  const [pending, startSubmit] = useTransition();

  function openDialog() {
    setOpen(true);
    setPreview(null);
    setError(null);
    startLoading(async () => {
      try {
        const result = await previewOwnerFaultChange(disputeId);
        if (result.ok) setPreview(result.data);
        else setError(result.error.message);
      } catch {
        setError('금액을 불러오지 못했어요. 잠시 후 다시 시도해 주세요.');
      }
    });
  }

  function submit() {
    setError(null);
    startSubmit(async () => {
      try {
        const result = await changeToOwnerFaultAction({ disputeId, memo: memo ?? '' });
        if (result.ok) setOpen(false);
        else setError(result.error.message);
      } catch {
        setError(RESULT_UNKNOWN_MESSAGE);
      }
    });
  }

  function close() {
    if (!pending) setOpen(false);
  }

  return (
    <>
      <Button disabled={memo?.trim() === ''} onClick={openDialog}>
        {memo === null ? '이어서 하기' : '결론 기록'}
      </Button>
      <Dialog open={open} onOpenChange={(next) => (next ? null : close())}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>원장님 사정 취소로 바꿀까요?</DialogTitle>
            <DialogDescription>
              예약이 취소되고 손님과 원장님에게 알림이 가요. 되돌릴 수 없어요.
            </DialogDescription>
          </DialogHeader>
          {loading ? (
            <div className="flex flex-col gap-2" aria-busy="true" aria-label="불러오는 중">
              <Skeleton className="h-4 w-48" />
              <Skeleton className="h-4 w-40" />
              <Skeleton className="h-4 w-44" />
            </div>
          ) : null}
          {preview?.changeable ? <Amounts preview={preview} /> : null}
          {preview?.blockReason ? (
            <p role="alert" className="text-sm text-destructive">
              {OWNER_FAULT_CHANGE_ERRORS[preview.blockReason]}
            </p>
          ) : null}
          {error ? (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          ) : null}
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={close} disabled={pending}>
              {preview?.changeable ? '취소' : '닫기'}
            </Button>
            {preview?.changeable ? (
              <Button variant="destructive" onClick={submit} disabled={pending}>
                원장님 사정 취소로 바꾸기
              </Button>
            ) : null}
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}

/** 손님이 돌려받는 것과 원장님이 내는 것 */
function Amounts({ preview }: { preview: OwnerFaultChangePreview }) {
  return (
    <dl className="grid grid-cols-[8rem_1fr] gap-x-3 gap-y-2 text-sm">
      <dt className="text-muted-foreground">결제액</dt>
      <dd>{formatWon(preview.paidAmount)}</dd>
      {preview.refundedAmount > 0 ? (
        <>
          <dt className="text-muted-foreground">이미 돌려준 금액</dt>
          <dd>{formatWon(preview.refundedAmount)}</dd>
        </>
      ) : null}
      <dt className="text-muted-foreground">이번에 돌려줄 금액</dt>
      <dd className="font-semibold">{formatWon(preview.refundAmount)}</dd>
      <dt className="text-muted-foreground">돌려줄 쿠폰</dt>
      <dd>{preview.usedCouponAmount > 0 ? formatWon(preview.usedCouponAmount) : '없음'}</dd>
      <dt className="text-muted-foreground">손님 보상 쿠폰</dt>
      <dd>{formatWon(preview.compensationCouponAmount)}</dd>
      <dt className="text-muted-foreground">원장님 정산</dt>
      <dd>{formatWon(0)}</dd>
      <dt className="text-muted-foreground">원장님 패널티</dt>
      <dd>{formatWon(preview.penaltyAmount)}(정산에서 빼요)</dd>
    </dl>
  );
}
