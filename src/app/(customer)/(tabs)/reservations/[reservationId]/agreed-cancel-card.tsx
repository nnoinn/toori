'use client';

import { useLayoutEffect, useState } from 'react';
import Link from 'next/link';
import { unstable_rethrow } from 'next/navigation';
import { ExternalLink, MessageCircle } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { Countdown } from '@/components/ui/countdown';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { useLeavableTask } from '@/components/ui/use-leavable-task';
import { useRefresh } from '@/components/ui/use-refresh';
import { pausableButton } from '@/app/(customer)/pause-button';
import { maintenanceMessageOf } from '@/lib/maintenance-message';
import { KAKAO_CHANNEL_URL } from '@/lib/site';
import { respondAgreedCancel } from '@/server/refunds/agreed-cancel';
import type { AgreedCancelErrorCode } from '@/server/refunds/agreed-cancel-errors';
import type { PendingAgreedCancel } from '@/server/refunds/agreed-cancel-types';

import { tabHref } from '../reservation-tabs';
import {
  AGREED_CANCEL_CHANNEL_LABEL,
  AGREED_CANCEL_CONFIRM_TITLE,
  AGREED_CANCEL_DECLINED,
  AGREED_CANCEL_EXPIRED,
  AGREED_CANCEL_GUIDE,
  AGREED_CANCEL_TITLE,
  agreedCancelConfirmText,
  agreedCancelDeadlineText,
  agreedCancelReasonText,
  agreedCancelRefundText,
} from './agreed-cancel-texts';
import { cancelDoneText } from './cancel-texts';
import { DetailCard } from './detail-card';

const RESPOND_FAILED_MESSAGE = '처리하지 못했어요. 잠시 후 다시 시도해 주세요';

// 다시 눌러도 결과가 같은 실패. 버튼을 막는다(환불 실패·마무리 중은 다시 누를 수 있다)
const FINAL_FAILURES: readonly string[] = [
  'REQUEST_NOT_FOUND',
  'REQUEST_EXPIRED',
  'ALREADY_RESPONDED',
  'RESERVATION_CHANGED',
] satisfies AgreedCancelErrorCode[];

/**
 * 합의 후 취소 요청 카드 (C-506, 연결 #19, #301). 원장님이 요청했고 손님 답을 기다리는 동안 내 예약 상세 맨 위에 보여준다.
 * [동의하지 않아요]는 바로 답하고(예약 그대로), [동의하고 취소할게요]는 확인 창에서 한 번 더 묻는다(11/10 Q1).
 * 환불액은 서버가 준 refundAmount(실제 결제액 × 50%)를 그대로 쓴다. 남은 시간은 서버 시각 기준이다.
 * 답을 기다리는 동안에도 고객 직접 취소(C-503)는 그대로 둔다(Q2).
 * 서비스 점검 중에는 환불이 따라서 [동의하고 취소할게요]만 누를 수 없고 그 자리에 점검 문구를 보여 준다. [동의하지 않아요]는 막지 않는다(A-117, #919)
 */
export function AgreedCancelCard({
  request,
  paymentPauseLabel,
}: {
  request: PendingAgreedCancel;
  /** 서비스 점검 중 [동의하고 취소할게요] 자리에 보일 문구(getPaymentPauseLabel). 막지 않으면 null */
  paymentPauseLabel: string | null;
}) {
  const refresh = useRefresh();
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [blocked, setBlocked] = useState(false);
  const [expired, setExpired] = useState(false);
  const [declined, setDeclined] = useState(false);
  const [done, setDone] = useState<{ refundAmount: number } | null>(null);
  const { pending, run } = useLeavableTask({ keepWaiting: true });

  // 떠났다 돌아오면 Next.js가 이 화면을 상태 그대로 다시 보여준다(Activity). 열려 있던 창은 닫아 둔다
  useLayoutEffect(() => () => setConfirmOpen(false), []);

  function respond(agree: boolean) {
    setMessage(null);
    run(async (signal) => {
      try {
        const result = await respondAgreedCancel({ requestId: request.requestId, agree });
        // 답을 기다리다 떠났으면 창은 이미 닫혔다. 닫을 때 하던 새로 읽기를 지금 한다(보고 있는 내 예약 목록과 돌아올 이 화면)
        if (signal.aborted) void refresh();
        if (result.ok) {
          if (result.data.agreed) setDone({ refundAmount: result.data.refundAmount });
          else setDeclined(true);
          return;
        }
        if (FINAL_FAILURES.includes(result.error.code)) setBlocked(true);
        setMessage(result.error.message);
      } catch (caught) {
        unstable_rethrow(caught);
        setMessage(maintenanceMessageOf(caught) ?? RESPOND_FAILED_MESSAGE);
      }
    });
  }

  function closeConfirm() {
    if (pending) return;
    setConfirmOpen(false);
    // 취소했으면 상세를 새로 읽어 취소 표시와 환불 내역을 보여준다. 다시 눌러도 같은 실패(그사이 원장님이 취소하거나
    // 방문 처리함, 답할 시간이 지남 등)도 새로 읽어 지금 상태를 보여준다(예약 취소 창과 같다, manual-check 44번)
    if (done || blocked) void refresh();
  }

  if (declined) {
    return (
      <DetailCard className="text-sm" aria-label="합의 후 취소">
        <p role="status">{AGREED_CANCEL_DECLINED}</p>
      </DetailCard>
    );
  }

  const locked = blocked || expired || pending;
  const agreeButton = pausableButton('동의하고 취소할게요', paymentPauseLabel);

  return (
    // 답해야 하는 요청이라 다른 카드보다 테두리를 투리 색으로 강조한다
    <DetailCard className="gap-3 ring-primary/40" aria-label="합의 후 취소">
      <div className="flex flex-col gap-1">
        <h2 className="font-semibold">{AGREED_CANCEL_TITLE}</h2>
        <p className="text-sm">{agreedCancelReasonText(request.reason, request.reasonText)}</p>
      </div>
      <p className="text-sm">
        {agreedCancelRefundText(request.refundAmount, request.couponAmount)}
      </p>
      <p className="text-sm text-muted-foreground">{AGREED_CANCEL_GUIDE}</p>
      <a
        href={KAKAO_CHANNEL_URL}
        target="_blank"
        rel="noopener noreferrer"
        className="flex items-center gap-2 self-start text-sm font-medium max-md:min-h-10"
      >
        <MessageCircle className="size-4 text-muted-foreground" aria-hidden />
        {AGREED_CANCEL_CHANNEL_LABEL}
        <ExternalLink className="size-3.5 text-muted-foreground" aria-hidden />
      </a>
      {expired ? (
        <p role="status" className="text-sm text-muted-foreground">
          {AGREED_CANCEL_EXPIRED}
        </p>
      ) : (
        <p className="text-sm text-muted-foreground">
          {agreedCancelDeadlineText(request.expiresAt)}{' '}
          <Countdown
            targetAt={request.expiresAt}
            serverNow={request.serverNow}
            className="font-medium text-foreground"
            onExpire={() => setExpired(true)}
          />
        </p>
      )}
      {message && !confirmOpen ? (
        // 다시 눌러도 같은 실패(그사이 예약이 바뀜 등)면 안내 옆에 [새로 보기]를 둔다. [동의하지 않아요]는 창이 없어서
        // 닫을 때 새로 읽을 수 없으니 손님이 눌러 지금 상태를 본다(#1012 12/25 사용자 결정)
        <div className="flex flex-wrap items-center gap-2">
          <p role="alert" className="text-sm text-destructive">
            {message}
          </p>
          {blocked ? (
            <Button type="button" variant="outline" size="sm" onClick={() => void refresh()}>
              새로 보기
            </Button>
          ) : null}
        </div>
      ) : null}
      <div className="flex flex-wrap justify-end gap-2 max-md:*:h-10">
        <Button variant="outline" disabled={locked} onClick={() => respond(false)}>
          동의하지 않아요
        </Button>
        <Button
          disabled={locked || agreeButton.paused}
          onClick={() => {
            setMessage(null);
            setConfirmOpen(true);
          }}
        >
          {agreeButton.label}
        </Button>
      </div>

      <Dialog open={confirmOpen} onOpenChange={(open) => (open ? null : closeConfirm())}>
        <DialogContent showCloseButton={!pending}>
          {done ? (
            <>
              <DialogHeader>
                <DialogTitle>예약을 취소했어요</DialogTitle>
                <DialogDescription>{cancelDoneText(done.refundAmount)}</DialogDescription>
              </DialogHeader>
              <div className="flex justify-end gap-2 max-md:*:h-10">
                <Button variant="outline" onClick={closeConfirm}>
                  닫기
                </Button>
                <Button asChild>
                  <Link href={tabHref('cancelled')}>취소한 예약 보기</Link>
                </Button>
              </div>
            </>
          ) : (
            <>
              <DialogHeader>
                <DialogTitle>{AGREED_CANCEL_CONFIRM_TITLE}</DialogTitle>
                <DialogDescription>
                  {agreedCancelConfirmText(request.refundAmount)}
                </DialogDescription>
              </DialogHeader>
              {message ? (
                <p role="alert" className="text-sm text-destructive">
                  {message}
                </p>
              ) : null}
              <div className="flex justify-end gap-2 max-md:*:h-10">
                <Button variant="outline" onClick={closeConfirm} disabled={pending}>
                  닫기
                </Button>
                <Button
                  variant="destructive"
                  onClick={() => respond(true)}
                  disabled={pending || blocked}
                >
                  {pending ? '취소하는 중…' : '동의하고 취소하기'}
                </Button>
              </div>
            </>
          )}
        </DialogContent>
      </Dialog>
    </DetailCard>
  );
}
