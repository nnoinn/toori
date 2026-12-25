import { Suspense } from 'react';
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound, unstable_rethrow } from 'next/navigation';
import { Clock, Info, MapPin, MessageCircleQuestionMark, Navigation, Phone } from 'lucide-react';

import { BackButton } from '@/components/ui/back-button';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { MenuName } from '@/components/ui/menu-name';
import { formatReservationCode } from '@/components/ui/reservation-code';
import { ErrorState, LoadingCards } from '@/components/ui/state';
import { formatWon } from '@/lib/format';
import { getRequestNow } from '@/lib/request-time';
import { formatKst } from '@/lib/time';
import { ensureCustomerPage } from '@/server/auth';
import { getDisputeStatus } from '@/server/disputes/dispute';
import { getPaymentPauseLabel } from '@/server/maintenance';
import { getRatingState, type RatingState } from '@/server/ratings';
import { getAgreedCancelRequest } from '@/server/refunds/agreed-cancel';
import { previewRefund } from '@/server/refunds/cancel';
import { REFUND_ERRORS } from '@/server/refunds/errors';
import { getOptionRefundStatus } from '@/server/refunds/option-refund-request';
import type { OptionRefundStatusView } from '@/server/refunds/option-refund-request-types';

import { newInquiryPath } from '../../me/inquiries/inquiry-paths';
import { BOOKER_INFO_NOTE } from '../../me/profile-rules';
import { formatDuration } from '@/lib/format';
import { kakaoDirectionsLink } from '@/lib/kakao-map';
import { NO_SHOW_DISPUTE_NOTE, noShowRefundNote } from '../no-show-texts';
import { getMyReservationDetail } from '../queries';
import { reservationOptionLines } from '../reservation-options';
import { isVisitPending, showsCancelSection, showsCheckInCard } from '../reservation-tabs';
import { showsNoShow, VOID_BADGE, voidedNote } from '../void-texts';
import { AgreedCancelCard } from './agreed-cancel-card';
import { CancelReservation } from './cancel-reservation';
import { CheckInCard } from './check-in-card';
import { DetailCard } from './detail-card';
import { DisputeSection } from './dispute-section';
import { NO_SHOW_DISPUTE_BELOW } from './dispute-texts';
import { OptionRefundCard } from './option-refund-card';
import { optionRefundCardView } from './option-refund-rules';
import { PaymentOptionLines } from './payment-option-lines';
import { RatingCard } from './rating-card';
import { paidAfterRefunds, refundHistory } from './refund-history';

export const metadata: Metadata = { title: '예약 상세' };

type Params = Promise<{ reservationId: string }>;

const STATUS_LABEL = { confirmed: '예정', completed: '이용 완료', cancelled: '취소' } as const;

// 예약 상세 (J12, C-502). 본인 예약만 열린다. 예정 예약은 위쪽에 예약번호를 크게 보여 주는 '방문 확인' 칸이 있고(C-504),
// 시작 전이면 맨 아래에서 취소할 수 있다(J13, C-503). 시작 뒤(취소된 예약은 취소된 뒤)에는 이의제기 칸이 있다(C-507).
// 원장님이 합의 후 취소를 요청하고 답을 기다리는 동안에는 맨 위에 요청 카드가 있다(C-506).
// 운영자가 무효로 처리한 예약(A-108)은 "무효" 이름표와 안내를 붙이고 노쇼 표시는 숨긴다(#528).
// 서비스가 끝난 뒤 7일 안이면 예약 요약 바로 아래에 별점 칸이 있다(C-508). 별점 알림이 이 화면을 연다.
// 추가 요금 옵션을 고른 예약은 서비스 시작 뒤 받지 않은 옵션의 환불을 신청하고 그 상태를 본다(S-111 ③, #825). 이의제기 칸 바로 위다.
// 맨 아래 회색 작은 글자 '이 예약 문의하기'는 이 예약이 붙은 문의 쓰기 창을 연다(C-109)
export default function ReservationDetailPage({ params }: { params: Params }) {
  return (
    <main className="flex flex-1 flex-col md:mx-auto md:w-full md:max-w-3xl md:px-6 md:py-6">
      <Suspense fallback={<LoadingCards count={2} />}>
        <DetailContent params={params} />
      </Suspense>
    </main>
  );
}

function Row({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="flex justify-between gap-3 text-sm">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="text-right">{value}</dd>
    </div>
  );
}

/**
 * 별점 칸(C-508) 상태. 별점 때문에 예약 상세(방문 확인 번호 등)가 깨지면 안 되어서, 읽지 못하면 칸을 그리지 않는다.
 * 기록에는 오류 종류만 남긴다
 */
async function readRatingState(reservationId: string): Promise<RatingState> {
  try {
    return await getRatingState(reservationId);
  } catch (error) {
    unstable_rethrow(error);
    console.error(
      '[reservations] 별점 상태 조회 실패:',
      error instanceof Error ? error.name : 'unknown',
    );
    return { status: 'none' };
  }
}

/**
 * 받지 않은 옵션 환불 신청 상태(S-111 ③). 별점처럼 이 칸 때문에 예약 상세가 깨지면 안 되어서, 읽지 못하면 칸을 그리지 않는다.
 * 기록에는 오류 종류만 남긴다
 */
async function readOptionRefundStatus(
  reservationId: string,
): Promise<OptionRefundStatusView | null> {
  try {
    const result = await getOptionRefundStatus(reservationId);
    return result.ok ? result.data : null;
  } catch (error) {
    unstable_rethrow(error);
    console.error(
      '[reservations] 옵션 환불 신청 상태 조회 실패:',
      error instanceof Error ? error.name : 'unknown',
    );
    return null;
  }
}

async function DetailContent({ params }: { params: Params }) {
  const { reservationId } = await params;
  await ensureCustomerPage(`/reservations/${reservationId}`);
  const [result, now] = await Promise.all([getMyReservationDetail(reservationId), getRequestNow()]);
  if (!result.ok) {
    if (result.error.code === 'NOT_FOUND') notFound();
    return <ErrorState description={result.error.message} />;
  }
  const r = result.data;
  const visitPending = isVisitPending(r.status, r.startAt, now);
  const checkIn = showsCheckInCard(r.status);
  const noShow = showsNoShow(r);
  const refunds = refundHistory(r.refunds);
  const afterRefunds = paidAfterRefunds(r.payment.amount, r.refunds);
  // 고른 추가 요금 옵션(S-111 ②). 방문 때 뺀 옵션은 하지 않은 옵션 환불이 끝났으면 '돌려받음'까지 붙인다
  const optionLines = reservationOptionLines(
    r.payment.extraOptions,
    r.payment.skippedOptionIds,
    r.refunds.some((refund) => refund.reason === 'option_skipped'),
  );
  const tel = r.shop.phone.replace(/[^\d+]/g, '');
  const [refundPreview, dispute, agreedCancel, rating, optionRefund, paymentPauseLabel] =
    await Promise.all([
      showsCancelSection(r.status, r.startAt, now) ? previewRefund(r.reservationId) : null,
      getDisputeStatus(r.reservationId),
      // 답을 기다리는 합의 후 취소 요청(예정 예약만). 없거나 못 읽으면 카드를 그리지 않는다
      r.status === 'confirmed' ? getAgreedCancelRequest(r.reservationId) : null,
      readRatingState(r.reservationId),
      // 받지 않은 옵션 환불 신청(S-111 ③)은 옵션을 고른 예약만 묻는다
      r.payment.extraOptions.length > 0 ? readOptionRefundStatus(r.reservationId) : null,
      // 서비스 점검 중 '예약 취소'·[동의하고 취소할게요] 자리에 보일 문구(A-117, #919). 두 버튼은 예정 예약에만 있다
      r.status === 'confirmed' ? getPaymentPauseLabel() : null,
    ]);
  const disputeShown = dispute.ok && dispute.data.state !== 'not_open';
  const pendingAgreedCancel = agreedCancel?.ok ? agreedCancel.data : null;
  // 거절된 옵션은 이의제기를 받을 수 있을 때만 아래 이의제기 칸으로 이어 준다
  const optionRefundView = optionRefund
    ? optionRefundCardView(optionRefund, dispute.ok ? dispute.data.state : null)
    : null;

  return (
    <article className="flex flex-col gap-3 pb-6">
      <header className="flex items-center gap-1 px-2 pt-2">
        <BackButton fallbackHref="/reservations" className="max-md:size-10" />
        <h1 className="text-lg font-bold">예약 상세</h1>
      </header>

      {/* 다시 읽을 때마다(서버 시각이 바뀌면) 새로 시작한다. 시각은 아래 칸들과 같을 수 있어서 key 앞에 칸 이름을 붙인다(ERR-08) */}
      {pendingAgreedCancel ? (
        <AgreedCancelCard
          key={`agreed-cancel-${pendingAgreedCancel.serverNow}`}
          request={pendingAgreedCancel}
          paymentPauseLabel={paymentPauseLabel}
        />
      ) : null}

      <DetailCard>
        <p className="flex items-center gap-1.5 text-sm text-muted-foreground">
          <Badge variant={r.status === 'cancelled' ? 'outline' : 'secondary'}>
            {STATUS_LABEL[r.status]}
          </Badge>
          {r.voided ? <Badge variant="outline">{VOID_BADGE}</Badge> : null}
          {noShow ? <Badge variant="destructive">노쇼</Badge> : null}
          {visitPending ? <Badge variant="secondary">방문 확인 중</Badge> : null}
          {/* 예정 예약은 아래 '방문 확인' 칸에 크게 나와서 여기서는 뺀다 */}
          {checkIn ? null : <span>예약번호 {formatReservationCode(r.code)}</span>}
        </p>
        {/* 디자이너 이름(S-110)은 매물 상세처럼 메뉴 이름 옆에 적은 그대로(12/6 nnoinn). 적었을 때만 보인다 */}
        <h2 className="text-xl font-bold">
          <MenuName name={r.menuName} designerName={r.designerName} wrap />
        </h2>
        <p className="flex items-center gap-2 text-sm">
          <Clock className="size-4 text-muted-foreground" aria-hidden />
          {formatKst(new Date(r.startAt))} · {formatDuration(r.durationMinutes)}
        </p>
        {/* 무효 예약: 결제액(과 쓴 쿠폰)을 모두 돌려줬다는 안내. 이유는 적지 않는다(#528) */}
        {r.voided ? (
          <p className="flex items-start gap-2 rounded-lg bg-muted p-3 text-sm">
            <Info className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
            {voidedNote(r.payment)}
          </p>
        ) : null}
        {/* 노쇼로 처리된 예약: 환불 안내와 잘못 처리됐을 때 알리는 곳(C-105). 무효면 숨긴다 */}
        {noShow ? (
          <div className="flex items-start gap-2 rounded-lg bg-muted p-3 text-sm">
            <Info className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
            <div className="flex flex-col gap-1">
              <p>원장님이 노쇼로 처리한 예약이에요. {noShowRefundNote()}.</p>
              <p className="text-muted-foreground">
                {disputeShown ? NO_SHOW_DISPUTE_BELOW : NO_SHOW_DISPUTE_NOTE}.
              </p>
            </div>
          </div>
        ) : null}
        {/* 시작이 지났는데 원장님이 방문·노쇼 처리 전인 예약. 무슨 상태인지 한 줄로 알려 준다 */}
        {visitPending ? (
          <p className="text-sm text-muted-foreground">
            원장님이 방문을 확인하면 &lsquo;{STATUS_LABEL.completed}&rsquo;로 바뀌어요.
          </p>
        ) : null}
      </DetailCard>

      <RatingCard reservationId={r.reservationId} state={rating} />

      {checkIn ? <CheckInCard code={r.code} /> : null}

      <DetailCard aria-label="샵 정보">
        <h3 className="font-semibold">{r.shop.name}</h3>
        <p className="flex items-start gap-2 text-sm">
          <MapPin className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
          {r.shop.roadAddress}
          {r.shop.addressDetail ? ` ${r.shop.addressDetail}` : ''}
        </p>
        {/* 샵까지 길찾기(C-307). 카카오맵이 새 창으로 열린다 */}
        <a
          href={kakaoDirectionsLink(r.shop.name, r.shop.lat, r.shop.lng)}
          target="_blank"
          rel="noopener noreferrer"
          className="flex items-center gap-2 text-sm max-md:min-h-10"
        >
          <Navigation className="size-4 text-muted-foreground" aria-hidden />
          카카오맵으로 길찾기
        </a>
        {tel.length >= 8 ? (
          <a href={`tel:${tel}`} className="flex items-center gap-2 text-sm max-md:min-h-10">
            <Phone className="size-4 text-muted-foreground" aria-hidden />
            {r.shop.phone}
          </a>
        ) : null}
      </DetailCard>

      {/* 예약한 샵이 받는 예약자 정보(#375, 11/13): 이름과 휴대폰 번호만. 지금 내 정보 값이다 */}
      <DetailCard aria-label="예약자 정보">
        <h3 className="font-semibold">예약자 정보</h3>
        <dl className="flex flex-col gap-1">
          <Row label="이름" value={<span className="break-words">{r.booker.name}</span>} />
          <Row label="휴대폰 번호" value={r.booker.phone ?? '없음'} />
        </dl>
        <p className="text-xs text-muted-foreground">{BOOKER_INFO_NOTE}</p>
      </DetailCard>

      <DetailCard aria-label="결제 내역">
        <h3 className="font-semibold">결제 내역</h3>
        <dl className="flex flex-col gap-1">
          <Row label="할인가" value={formatWon(r.payment.salePrice)} />
          <PaymentOptionLines lines={optionLines} />
          {r.payment.couponAmount > 0 ? (
            <Row label="쿠폰" value={`−${formatWon(r.payment.couponAmount)}`} />
          ) : null}
          <Row label="결제 금액" value={<strong>{formatWon(r.payment.amount)}</strong>} />
          {/* 환불이 있으면 실제로 낸 금액(#877 리뷰): 결제 금액 − 환불 내역의 금액 합계 */}
          {afterRefunds !== null ? (
            <Row label="환불 뒤 결제 금액" value={formatWon(afterRefunds)} />
          ) : null}
          {r.payment.paidAt ? (
            <Row label="결제 시각" value={formatKst(new Date(r.payment.paidAt))} />
          ) : null}
        </dl>
      </DetailCard>

      {/* 환불이 한 번이면 지금처럼, 고객 취소 뒤 무효처럼 두 번 이상이면 줄마다 이름과 돌려받은 금액 합계(#528) */}
      {refunds ? (
        <DetailCard aria-label="환불 내역">
          <h3 className="font-semibold">환불 내역</h3>
          <div className="flex flex-col divide-y">
            {refunds.rows.map((row, i) => (
              <div key={i} className="flex flex-col gap-1 py-2 first:pt-0 last:pb-0">
                {row.label ? (
                  <p className="text-xs font-medium text-muted-foreground">{row.label}</p>
                ) : null}
                <dl className="flex flex-col gap-1">
                  <Row label="환불 금액" value={<strong>{formatWon(row.refundAmount)}</strong>} />
                  {row.penalty ? (
                    <Row
                      label="위약금"
                      value={`${formatWon(row.penalty.amount)} (${row.penalty.rate}%)`}
                    />
                  ) : null}
                  <Row label="환불 처리" value={formatKst(new Date(row.processedAt))} />
                </dl>
              </div>
            ))}
            {refunds.total !== null ? (
              <dl className="pt-2">
                <Row
                  label="돌려받은 금액 합계"
                  value={<strong>{formatWon(refunds.total)}</strong>}
                />
              </dl>
            ) : null}
          </div>
        </DetailCard>
      ) : null}

      {/* 다시 읽을 때마다(서버 시각이 바뀌면) 새로 시작한다. 신청 뒤 새로 읽으면 신청 상태로 바뀐다 */}
      {optionRefund && optionRefundView ? (
        <OptionRefundCard
          key={`option-refund-${optionRefund.serverNow}`}
          reservationId={r.reservationId}
          view={optionRefundView}
        />
      ) : null}

      {/* 다시 읽을 때마다(서버 시각이 바뀌면) 새로 시작한다. 접수 뒤 새로 읽으면 접수함으로 바뀐다 */}
      {dispute.ok ? (
        <DisputeSection key={`dispute-${dispute.data.serverNow}`} view={dispute.data} />
      ) : null}

      {refundPreview ? (
        <DetailCard aria-label="예약 취소">
          {!refundPreview.ok ? (
            <p className="text-sm text-muted-foreground">{refundPreview.error.message}</p>
          ) : refundPreview.data.refundable ? (
            // 다시 읽을 때마다(서버 시각이 바뀌면) 새로 시작한다. 창을 닫은 뒤 새 금액·상태로 맞추려고
            <CancelReservation
              key={refundPreview.data.serverNow}
              preview={refundPreview.data}
              paymentPauseLabel={paymentPauseLabel}
            />
          ) : (
            // 시작까지 6시간 미만이면 취소 버튼 대신 안내만(10/29 결정, #128)
            <p className="flex items-center gap-2 rounded-lg bg-muted p-3 text-sm">
              <Info className="size-4 shrink-0 text-muted-foreground" aria-hidden />
              {REFUND_ERRORS.NOT_REFUNDABLE}
            </p>
          )}
        </DetailCard>
      ) : null}

      <Button
        asChild
        variant="ghost"
        size="sm"
        className="mx-2 gap-1.5 self-start text-muted-foreground max-md:h-10 md:mx-0"
      >
        <Link href={newInquiryPath(r.reservationId)}>
          <MessageCircleQuestionMark aria-hidden />이 예약 문의하기
        </Link>
      </Button>
    </article>
  );
}
