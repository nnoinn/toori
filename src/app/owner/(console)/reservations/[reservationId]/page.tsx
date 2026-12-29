import { Suspense } from 'react';
import type { Metadata } from 'next';
import Link from 'next/link';
import { isUuid } from '@/lib/uuid';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader } from '@/components/ui/card';
import { ReservationCode } from '@/components/ui/reservation-code';
import { EmptyState, LoadingCards } from '@/components/ui/state';
import { getDb } from '@/db';
import { getRequestNow } from '@/lib/request-time';
import { formatEndTime, formatKst } from '@/lib/time';
import { ensureMemberPage } from '@/server/auth';
import { getPaymentPauseLabel } from '@/server/maintenance';
import { getAgreedCancelStatus } from '@/server/refunds/agreed-cancel';
import { getOptionRefundRequest } from '@/server/refunds/option-refund-request';
import { readSameTimeReopen } from '@/server/slots/same-time';
import { canRecordVisit } from '@/server/visits/rules';

import { ownerNewInquiryPath } from '../../inquiries/inquiry-paths';
import { OwnerPage } from '../../owner-page';
import { optionRefundCardMode } from '../option-refund-answer';
import { RESERVATION_VIEW_STYLE } from '../../status-style';
import { TutorialTour } from '../../tutorial/tutorial-tour';
import { RESERVATION_VIEW_LABELS, reservationView, visitSummary } from '../reservation-detail';
import { selectOwnerReservation } from '../reservation-detail-store';
import { ReservationCancelCard } from './cancel-card';
import { OptionRefundCard } from './option-refund-card';
import { SameTimeReopenCard } from './same-time-reopen';
import {
  BookerCard,
  DisputeNotice,
  HistoryCard,
  ServiceCard,
  ViewNotice,
} from './reservation-cards';
import { VisitActions } from './visit-actions';

export const metadata: Metadata = { title: '예약 상세' };

type Params = Promise<{ reservationId: string }>;

// 원장님 예약 상세 (O11, S-403). 주소: /owner/reservations/[reservationId]
// 예약번호·예약자(이름·휴대폰, 닉네임은 샵에 주지 않는다 #375)·서비스·시간·결제 금액(판매가). 그 샵 사람만 본다(디자이너는 자기 예약만). PC 기준
// 시작이 지났고 처리하지 않은 예약은 [방문 완료]·[노쇼](O14, S-405).
// 예정 예약(시작 뒤 포함, 방문·노쇼 처리 전)은 [예약 취소] 카드(cancel-card.tsx). 그 창에서 원장님 사정으로 취소(S-409, 서비스 시작 전까지)와
// 손님과 합의 후 취소(S-410)를 고른다.
// 손님이 이의제기한 예약은 맨 위 카드에 접수한 때·확인 상태·결론과 카카오톡 채널 안내(S-407).
// 이 파일은 예약을 읽고 배치하고, 카드와 안내 상자는 reservation-cards.tsx가 그린다.
// 맨 아래 [이 예약 문의하기]는 이 예약이 붙은 문의 쓰기 창을 연다(S-413, 고객 내 예약 상세와 같은 이름).
// 결제 점검(A-117) 중이면 원장님 사정으로 취소와 옵션을 빼는 방문 완료를 미리 잠그고 그 자리에 점검 문구를 보여준다(#920).
// 손님이 받지 않은 옵션 환불을 신청했으면 머리 카드 아래에 신청 카드(option-refund-card.tsx, S-111 ③ #825)를 둔다.
// 방문 처리 뒤면 그 카드에서 답하고, 처리 전이면 방문 완료 창에서 같이 답한다.
export default function OwnerReservationPage({ params }: { params: Params }) {
  return (
    <OwnerPage title="예약 상세" width="wide" backHref="/owner">
      <Suspense fallback={<LoadingCards count={2} />}>
        <ReservationContent params={params} />
      </Suspense>
    </OwnerPage>
  );
}

/** 그 샵 예약을 읽어 상태(예정·방문 처리 필요·방문 완료·노쇼·취소)를 서버 시각으로 정하고 카드를 놓는다 */
async function ReservationContent({ params }: { params: Params }) {
  const { reservationId } = await params;
  const validId = isUuid(reservationId);
  // 로그인하지 않았으면 로그인 화면, 원장님 가입 전이면 /owner/join 으로 보낸다.
  // 디자이너는 자기 디자이너의 예약만 연다. 원장님 사정 취소·합의 후 취소와 [다시 열기]는 원장님과 매니저에게만 보인다(S-415, MEMBER-23)
  const auth = await ensureMemberPage(validId ? `/owner/reservations/${reservationId}` : '/owner');
  const reservation = await selectOwnerReservation(getDb(), auth, reservationId);
  if (!reservation) return <NotFound />;

  // 취소 카드와 [다시 열기]를 보여 줄지는 여기서만 정한다. 서버 함수도 따로 막는다(requireManager)
  const mayCancel = auth.role !== 'designer';
  const now = await getRequestNow();
  const view = reservationView(reservation, now);
  // 합의 후 취소 요청 상태(가장 최근 요청)와 요청할 수 있는지. 읽지 못하면 카드에 안내를 보여준다.
  // 결제 점검 문구는 돈이 움직이는 버튼(원장님 사정 취소·옵션을 빼는 방문 완료) 자리에 보여준다
  // 손님이 옵션을 고른 예약만 옵션 환불 신청이 있을 수 있다(S-111 ③). 읽지 못하면 카드를 두지 않는다(방문 완료 창이 다시 읽는다)
  const [agreedCancel, paymentPause, optionRefund] = await Promise.all([
    mayCancel ? getAgreedCancelStatus(reservation.id) : null,
    getPaymentPauseLabel(),
    reservation.chosenOptions.length > 0 ? getOptionRefundRequest(reservation.id) : null,
  ]);
  const optionRefundRequest = optionRefund?.ok ? optionRefund.data : null;
  const summary = visitSummary(reservation);
  // 원장님 사정으로 취소한 예약이면 시작 전까지 같이 마감된 매물을 다시 열 수 있다(S-110 [다시 열기], #787)
  const reopen =
    mayCancel && view === 'cancelled'
      ? await readSameTimeReopen(getDb(), {
          reservationId: reservation.id,
          shopId: auth.shopId,
          now,
        })
      : null;

  return (
    <div className="flex flex-col gap-4">
      <Card data-tour="reservation-header">
        <CardHeader className="flex flex-row items-start justify-between gap-4">
          <div className="flex flex-col gap-1">
            <p className="text-sm text-muted-foreground">예약번호</p>
            {/* 끝 4자리를 굵게: 손님이 보여 주는 번호를 끝 4자리로 맞춰 본다(#262). 예전 8자리 번호는 그대로 */}
            <ReservationCode
              code={reservation.code}
              emphasizeTail
              className="text-2xl font-bold tracking-wider"
            />
            <p className="text-sm">
              {formatKst(reservation.startAt)} ~{' '}
              {formatEndTime(reservation.startAt, reservation.endAt)}
            </p>
          </div>
          <Badge className={RESERVATION_VIEW_STYLE[view]}>{RESERVATION_VIEW_LABELS[view]}</Badge>
        </CardHeader>
        {/* 이의제기(S-407)는 취소된 예약에도 올 수 있어서(취소 금액) 취소여도 보여준다 */}
        {view === 'cancelled' && !reservation.dispute ? null : (
          <CardContent className="flex flex-col gap-3">
            {reservation.dispute ? <DisputeNotice dispute={reservation.dispute} /> : null}
            {view === 'cancelled' ? null : <ViewNotice view={view} />}
          </CardContent>
        )}
        <VisitActions
          reservationId={reservation.id}
          canRecord={canRecordVisit(reservation, now)}
          summary={summary}
          options={reservation.chosenOptions}
          paymentPause={paymentPause}
        />
      </Card>

      {optionRefundRequest ? (
        <OptionRefundCard
          reservationId={reservation.id}
          request={optionRefundRequest}
          mode={optionRefundCardMode(optionRefundRequest.status, view)}
          paymentPause={paymentPause}
        />
      ) : null}

      {reopen?.status === 'available' ? (
        <SameTimeReopenCard
          reservationId={reservation.id}
          counts={{ slotCount: reopen.slotCount, windowCount: reopen.windowCount }}
        />
      ) : null}

      {mayCancel ? (
        <ReservationCancelCard
          reservationId={reservation.id}
          summary={summary}
          canCancel={view === 'upcoming' || view === 'needsVisit'}
          ownerFaultAllowed={view === 'upcoming'}
          agreedCancel={agreedCancel?.ok ? agreedCancel.data : null}
          paymentPause={paymentPause}
        />
      ) : null}

      <div className="grid gap-4 md:grid-cols-2">
        <BookerCard reservation={reservation} />
        <ServiceCard reservation={reservation} />
      </div>

      <HistoryCard reservation={reservation} />

      {/* 처음 들어오면 예약번호·방문 처리·취소·예약자 칸을 말풍선으로 안내한다(S-412) */}
      <TutorialTour shopId={auth.shopId} tour="reservation_detail" />

      <div className="flex flex-wrap gap-2">
        <Button asChild variant="outline">
          <Link href="/owner">대시보드로</Link>
        </Button>
        <Button asChild variant="outline">
          <Link href={ownerNewInquiryPath(reservation.id)}>이 예약 문의하기</Link>
        </Button>
      </div>
    </div>
  );
}

/** 없는 예약, 다른 샵 예약, 모양이 틀린 주소는 모두 이 안내다. 그래서 다른 샵에 그 예약이 있는지 드러나지 않는다 */
function NotFound() {
  return (
    <Card>
      <EmptyState
        title="예약을 찾을 수 없어요"
        description="주소를 다시 확인하거나 대시보드에서 예약을 골라 주세요"
        action={
          <Button asChild variant="outline">
            <Link href="/owner">대시보드로</Link>
          </Button>
        }
      />
    </Card>
  );
}
