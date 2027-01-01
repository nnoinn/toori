// 원장님 예약 상세의 카드들 (O11, S-403). 서버에서 그리는 부품이라 상태가 없다.
// 안내 상자(ViewNotice, DisputeNotice), 예약자(BookerCard), 서비스(ServiceCard), 기록(HistoryCard).
// 예약을 읽고 배치하는 것은 page.tsx가 맡는다.

import {
  CalendarX2,
  ClipboardCheck,
  ExternalLink,
  Lock,
  MessageSquareCheck,
  MessageSquareWarning,
} from 'lucide-react';
import { cn } from 'cn';

import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Price } from '@/components/ui/price';
import { SlotBadges } from '@/components/ui/slot-badge';
import { formatDuration, formatWon } from '@/lib/format';
import { KAKAO_CHANNEL_URL } from '@/lib/site';
import { formatKst } from '@/lib/time';

import { maskPhone } from '@/lib/phone';
import { serviceTypeLabel } from '@/server/policy';

import {
  bookerName,
  CANCEL_ACTOR_LABELS,
  type ChosenOptionLine,
  chosenOptionLines,
  OPTION_TEXTS,
  type ReservationView,
  serviceAmount,
  showsFullPhone,
} from '../reservation-detail';
import type { OwnerReservation } from '../reservation-detail-store';
import { disputeNotice, type OwnerReservationDispute } from '../reservation-dispute';

/** 시작 전에는 다른 채널에서 시간 막기(D16), 시작이 지났으면 방문·노쇼 처리 안내, 처리한 뒤에는 바꿀 수 없다는 안내 */
export function ViewNotice({ view }: { view: Exclude<ReservationView, 'cancelled'> }) {
  if (view === 'visited' || view === 'noShow') {
    // 처리한 뒤 원장님은 바꿀 수 없고 운영자가 고친다(A-104, #130)
    return (
      <NoticeBox icon={Lock} title="처리한 예약은 바꿀 수 없어요">
        잘못 처리했으면 운영자에게 문의해 주세요.
      </NoticeBox>
    );
  }
  if (view === 'upcoming') {
    return (
      <NoticeBox icon={CalendarX2} title="다른 예약 채널에서도 이 시간을 막아 두세요">
        전화나 다른 예약 앱으로 같은 시간에 예약을 받으면 겹칠 수 있어요.
      </NoticeBox>
    );
  }
  return (
    <NoticeBox icon={ClipboardCheck} title="서비스 시작이 지났어요" warning>
      고객이 왔으면 방문 완료, 오지 않았으면 노쇼로 처리해 주세요. 처리해야 정산이 진행돼요.
    </NoticeBox>
  );
}

/**
 * 손님이 이의제기한 예약(S-407). 접수한 때·확인 상태·결론만 보여주고 손님이 쓴 내용은 보여주지 않는다.
 * 원장님이 할 일은 없어서 노란 바탕을 쓰지 않는다. 문의는 투리 카카오톡 채널로 받는다(#20 R9)
 */
export function DisputeNotice({ dispute }: { dispute: OwnerReservationDispute }) {
  const { title, description } = disputeNotice(dispute);
  return (
    <NoticeBox
      icon={dispute.status === 'open' ? MessageSquareWarning : MessageSquareCheck}
      title={title}
      action={
        <Button asChild variant="outline" size="sm">
          <a href={KAKAO_CHANNEL_URL} target="_blank" rel="noopener noreferrer">
            카카오톡 채널 열기
            <ExternalLink aria-hidden />
          </a>
        </Button>
      }
    >
      {description}
    </NoticeBox>
  );
}

/** 아이콘 + 굵은 제목 + 흐린 설명 상자. warning이면 처리할 일이 있다는 뜻으로 노란 바탕. action은 설명 아래 버튼 */
function NoticeBox({
  icon: Icon,
  title,
  warning = false,
  action = null,
  children,
}: {
  icon: React.ComponentType<{ className?: string; 'aria-hidden'?: boolean }>;
  title: string;
  warning?: boolean;
  action?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <div
      className={cn('flex gap-2 rounded-lg p-3 text-sm', warning ? 'bg-warning/15' : 'bg-muted')}
    >
      <Icon
        className={cn('mt-0.5 size-4 shrink-0', warning && 'text-warning-foreground')}
        aria-hidden
      />
      <div className="flex flex-col gap-0.5">
        <p className="font-semibold">{title}</p>
        <p className="text-muted-foreground">{children}</p>
        {action ? <div className="mt-2">{action}</div> : null}
      </div>
    </div>
  );
}

/**
 * 예약자 이름·휴대폰. 샵에는 닉네임을 주지 않는다(#375). 이름이 공백뿐이면 "없음".
 * 휴대폰은 이용이 끝날 때까지만 다 보여주고(동의 문구 3-1),
 * 방문·노쇼를 처리했거나 취소된 예약은 가운데를 가린다(#21 Q11). 번호를 받기 전에 만든 시드 예약처럼 번호가 없으면 "없음"
 */
export function BookerCard({ reservation }: { reservation: OwnerReservation }) {
  const full = showsFullPhone(reservation);
  const name = bookerName(reservation.customerName);
  const phone = reservation.customerPhone;
  return (
    <Card data-tour="reservation-booker">
      <CardHeader>
        <CardTitle>예약자</CardTitle>
      </CardHeader>
      <CardContent>
        {/* minmax(0,1fr): 띄어쓰기 없는 긴 이름이 들어도 칸 안에서 줄이 바뀐다(SHOW-59, 원-32) */}
        <dl className="grid grid-cols-[6rem_minmax(0,1fr)] gap-y-2 text-sm">
          <dt className="text-muted-foreground">이름</dt>
          <dd className="font-medium">
            {name ?? <span className="text-muted-foreground">없음</span>}
          </dd>
          <dt className="text-muted-foreground">휴대폰</dt>
          <dd className="font-medium tabular-nums">
            {phone === null ? (
              <span className="text-muted-foreground">없음</span>
            ) : full ? (
              <a href={`tel:${phone}`} className="underline-offset-4 hover:underline">
                {phone}
              </a>
            ) : (
              maskPhone(phone)
            )}
          </dd>
        </dl>
        {phone !== null && !full ? (
          <p className="mt-3 text-xs text-muted-foreground">
            {reservation.status === 'cancelled'
              ? '취소된 예약이라 연락처를 가렸어요.'
              : '방문·노쇼를 처리한 예약이라 연락처를 가렸어요.'}
          </p>
        ) : null}
      </CardContent>
    </Card>
  );
}

/**
 * 서비스와 결제 금액. 정산은 판매가 기준이라 고객이 쿠폰을 써도 판매가를 결제 금액으로 보여준다.
 * 손님이 추가 요금 옵션을 골랐으면(S-111 ②) 옵션 줄과 예약 금액(판매가 + 옵션 − 방문 처리 때 뺀 옵션)을 보여준다
 */
export function ServiceCard({ reservation }: { reservation: OwnerReservation }) {
  const amount = serviceAmount(reservation);
  return (
    <Card>
      <CardHeader>
        <CardTitle>서비스</CardTitle>
      </CardHeader>
      <CardContent className="flex flex-col gap-3 text-sm">
        <div className="flex flex-col gap-1">
          <span className="text-muted-foreground">
            {serviceTypeLabel(reservation.serviceType)} ·{' '}
            {formatDuration(reservation.durationMinutes)}
          </span>
          <span className="font-medium">{reservation.menuName}</span>
          {/* 디자이너가 여럿인 샵이 누가 맡을 예약인지 바로 알게(12/6 nnoinn #618). 이름은 적은 그대로, 빈 매물은 줄이 없다 */}
          {reservation.designerName ? (
            <span>
              <span className="text-muted-foreground">디자이너</span> {reservation.designerName}
            </span>
          ) : null}
          <SlotBadges kinds={reservation.newCustomerOnly ? ['newCustomerOnly'] : []} />
        </div>
        <Price
          listPrice={reservation.listPrice}
          salePrice={reservation.salePrice}
          discountRate={reservation.discountRate}
          size="sm"
        />
        {reservation.chosenOptions.length > 0 ? (
          <ChosenOptions
            lines={chosenOptionLines(reservation.chosenOptions, reservation.skippedOptionIds)}
          />
        ) : null}
        <div className="flex items-baseline justify-between rounded-lg bg-muted p-3">
          <span>{amount.label}</span>
          <span className="text-base font-bold tabular-nums">{formatWon(amount.amount)}</span>
        </div>
        <p className="text-xs text-muted-foreground">{amount.note}</p>
      </CardContent>
    </Card>
  );
}

/** 손님이 고른 옵션 줄(S-111 ②). 할인 없이 정가라 "+금액"으로 적고, 방문 처리 때 뺀 옵션은 줄을 긋고 "하지 않음"을 붙인다 */
function ChosenOptions({ lines }: { lines: ChosenOptionLine[] }) {
  return (
    <div className="flex flex-col gap-1">
      <span className="text-muted-foreground">
        {OPTION_TEXTS.heading} · {OPTION_TEXTS.noDiscount}
      </span>
      <ul className="flex flex-col gap-1" aria-label={OPTION_TEXTS.heading}>
        {lines.map((line) => (
          <li key={line.id} className="flex items-baseline justify-between gap-3">
            <span className={cn('min-w-0', line.skipped && 'text-muted-foreground line-through')}>
              {line.name}
            </span>
            <span className="flex shrink-0 items-baseline gap-2 tabular-nums">
              {line.skipped ? (
                <span className="text-xs text-muted-foreground">{OPTION_TEXTS.skipped}</span>
              ) : null}
              <span className={cn(line.skipped && 'text-muted-foreground line-through')}>
                +{formatWon(line.amount)}
              </span>
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** 예약 확정·방문 처리·취소·이의제기 접수와 확인 끝 시각. 있는 기록만 보여준다 */
export function HistoryCard({ reservation }: { reservation: OwnerReservation }) {
  const { dispute } = reservation;
  return (
    <Card>
      <CardHeader>
        <CardTitle>기록</CardTitle>
      </CardHeader>
      <CardContent>
        <dl className="grid grid-cols-[8rem_minmax(0,1fr)] gap-y-2 text-sm">
          <dt className="text-muted-foreground">예약 확정</dt>
          <dd>{formatKst(reservation.createdAt)}</dd>
          {reservation.visitRecordedAt ? (
            <>
              <dt className="text-muted-foreground">
                {reservation.visitResult === 'no_show' ? '노쇼 처리' : '방문 완료 처리'}
              </dt>
              <dd>{formatKst(reservation.visitRecordedAt)}</dd>
            </>
          ) : null}
          {reservation.cancelledAt ? (
            <>
              <dt className="text-muted-foreground">취소</dt>
              <dd>
                {formatKst(reservation.cancelledAt)}
                {reservation.cancelActor
                  ? ` · ${CANCEL_ACTOR_LABELS[reservation.cancelActor]}`
                  : null}
              </dd>
            </>
          ) : null}
          {dispute ? (
            <>
              <dt className="text-muted-foreground">이의제기 접수</dt>
              <dd>{formatKst(dispute.receivedAt)}</dd>
            </>
          ) : null}
          {dispute?.status === 'resolved' && dispute.handledAt ? (
            <>
              <dt className="text-muted-foreground">이의제기 확인 끝</dt>
              <dd>{formatKst(dispute.handledAt)}</dd>
            </>
          ) : null}
        </dl>
      </CardContent>
    </Card>
  );
}
