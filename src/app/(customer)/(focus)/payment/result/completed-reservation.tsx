'use client';

import { Clock, ExternalLink, MapPin } from 'lucide-react';

import {
  refundPolicyLines,
  refundPolicyNotes,
} from '@/app/(customer)/(tabs)/slots/[slotId]/detail-format';
import { formatDuration } from '@/lib/format';
import { kakaoMapLink } from '@/lib/kakao-map';
import { MenuName } from '@/components/ui/menu-name';
import { ShopLocationMap } from '@/features/map/shop-location-map';
import { formatWon } from '@/lib/format';
import { formatKst } from '@/lib/time';
import {
  AGREED_CANCEL_REFUND_RATE,
  NO_SHOW_PENALTY_RATE,
  OWNER_FAULT_COUPON_AMOUNT,
  REFUND_BANDS,
} from '@/server/policy';

import type { CompletedReservation } from './actions';

const LOAD_FAILED = '예약 내용을 불러오지 못했어요. 예약 상세에서 확인해 주세요';

/**
 * 예약 완료 화면의 예약 내용 (J11, C-405): 예약 시간, 샵 위치(작은 지도), 환불 규정 요약.
 * 결과 화면이 예약을 확정한 뒤 불러와서 넘긴다(지금 상태를 보고 예약 상세로 보낼지도 거기서 정한다, #1012 40번).
 * 못 불러왔으면(null) 안내 한 줄만 보이고 위의 예약번호와 '예약 상세 보기'는 그대로 남는다.
 */
export function CompletedReservationDetails({
  reservation,
}: {
  reservation: CompletedReservation | null;
}) {
  if (!reservation) {
    return <p className="text-center text-sm text-muted-foreground">{LOAD_FAILED}</p>;
  }

  const { menuName, designerName, startAt, durationMinutes, amount, shop } = reservation;
  // 결제 동의(C-402)·매물 상세(C-305)와 같은 문구. 원장님 귀책 쿠폰 줄은 요약에서 뺀다
  const refundNotes = refundPolicyNotes(OWNER_FAULT_COUPON_AMOUNT, AGREED_CANCEL_REFUND_RATE);

  return (
    <div className="flex w-full flex-col gap-3 text-left">
      <section className="flex flex-col gap-2 rounded-xl border bg-card p-4" aria-label="예약 내용">
        {/* 디자이너 이름(S-110)은 예약 확인·내 예약처럼 메뉴 이름 옆에 적은 그대로. 적었을 때만 보인다 */}
        <h2 className="font-semibold">
          <MenuName name={menuName} designerName={designerName} wrap />
        </h2>
        <p className="flex items-center gap-2 text-sm">
          <Clock className="size-4 shrink-0 text-muted-foreground" aria-hidden />
          {formatKst(new Date(startAt))} · {formatDuration(durationMinutes)}
        </p>
        <dl className="flex justify-between gap-3 text-sm">
          <dt className="text-muted-foreground">결제 금액</dt>
          <dd className="font-semibold">{formatWon(amount)}</dd>
        </dl>
      </section>

      <section className="flex flex-col gap-2 rounded-xl border bg-card p-4" aria-label="샵 위치">
        <h2 className="font-semibold">{shop.name}</h2>
        <p className="flex items-start gap-2 text-sm">
          <MapPin className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
          {/* min-w-0: 띄어쓰기 없는 긴 주소도 칸 안에서 줄이 바뀌게 한다(#1012 가22) */}
          <span className="min-w-0">
            {shop.roadAddress}
            {shop.addressDetail ? ` ${shop.addressDetail}` : ''}
          </span>
        </p>
        <ShopLocationMap shopId={shop.shopId} name={shop.name} lat={shop.lat} lng={shop.lng} />
        <a
          href={kakaoMapLink(shop.name, shop.lat, shop.lng)}
          target="_blank"
          rel="noopener noreferrer"
          className="flex items-center gap-1 self-start text-sm text-muted-foreground max-md:min-h-10"
        >
          카카오맵에서 크게 보기
          <ExternalLink className="size-3.5" aria-hidden />
        </a>
      </section>

      <section
        className="flex flex-col gap-1 rounded-xl border bg-card p-4 text-sm"
        aria-label="환불 규정"
      >
        <h2 className="pb-1 text-base font-semibold">환불 규정</h2>
        <div className="flex flex-col gap-1 text-muted-foreground">
          {refundNotes.before.map((line) => (
            <p key={line}>{line}</p>
          ))}
          <ul className="flex flex-col gap-0.5">
            {refundPolicyLines(REFUND_BANDS, NO_SHOW_PENALTY_RATE).map((line) => (
              <li key={line}>- {line}</li>
            ))}
          </ul>
        </div>
        <p className="pt-1">취소는 예약 상세에서 할 수 있어요.</p>
      </section>
    </div>
  );
}
