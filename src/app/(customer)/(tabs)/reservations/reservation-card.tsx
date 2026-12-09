import Link from 'next/link';
import { ChevronRight } from 'lucide-react';

import { Badge } from '@/components/ui/badge';
import { Card } from '@/components/ui/card';
import { MenuName } from '@/components/ui/menu-name';
import { formatReservationCode } from '@/components/ui/reservation-code';
import { formatWon } from '@/lib/format';
import { formatEndTime, formatKst } from '@/lib/time';

import type { MyReservationListItem } from './queries';
import { optionSummaryText } from './reservation-options';
import { showsNoShow, VOID_BADGE } from './void-texts';

/**
 * [내 예약] 목록의 예약 하나 = 흰 카드 하나(#359 2번). 카드 어디를 눌러도 예약 상세로 간다.
 * PC: 원장님 대시보드의 매물 줄처럼 세 칸(왼쪽 시간, 가운데 샵·서비스·뱃지, 오른쪽 금액·예약번호).
 * 폰: 샵 → 서비스 → 시간 → 예약번호·금액을 한 칸에 위에서 아래로.
 * 고른 추가 요금 옵션이 있으면 서비스 아래에 이름만 한 줄(S-111 ②). 금액은 결제 금액에 들어 있다
 */
export function ReservationCard({
  item,
  visitPending,
}: {
  item: MyReservationListItem;
  /** 시작 시각이 지났는데 원장님이 아직 방문·노쇼를 처리하지 않음 */
  visitPending: boolean;
}) {
  const start = formatKst(new Date(item.startAt));
  const end = formatEndTime(item.startAt, item.endAt);
  const code = formatReservationCode(item.code);
  const options = optionSummaryText(item.extraOptions);

  return (
    <Card
      size="sm"
      className="py-0 transition-shadow hover:ring-foreground/20 has-focus-visible:ring-2 has-focus-visible:ring-ring"
    >
      <Link
        href={`/reservations/${item.reservationId}`}
        className="flex items-center gap-3 p-4 outline-none md:gap-5"
      >
        <div className="hidden w-32 shrink-0 md:block">
          <p className="font-semibold">{start}</p>
          <p className="text-muted-foreground">~ {end}</p>
        </div>
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <span className="truncate">{item.shopName}</span>
            {/* 운영자가 무효로 처리한 예약(A-108, #528). 노쇼였어도 무효면 노쇼 배지는 숨긴다 */}
            {item.voided ? <Badge variant="outline">{VOID_BADGE}</Badge> : null}
            {showsNoShow(item) ? <Badge variant="destructive">노쇼</Badge> : null}
            {visitPending ? <Badge variant="secondary">방문 확인 중</Badge> : null}
            {/* 원장님 요청에 답할 곳은 예약 상세 맨 위의 요청 카드(#359 3번) */}
            {item.agreedCancelPending ? (
              <Badge className="bg-warning/25 text-warning-foreground">합의 후 취소 요청</Badge>
            ) : null}
          </p>
          {/* 디자이너 이름(S-110)은 매물 카드처럼 메뉴 이름 옆에 적은 그대로(12/6 nnoinn). 적었을 때만 보인다 */}
          <MenuName
            name={item.menuName}
            designerName={item.designerName}
            className="text-base font-semibold"
          />
          {options ? <p className="truncate text-xs text-muted-foreground">{options}</p> : null}
          <p className="md:hidden">
            {start} ~ {end}
          </p>
          <p className="text-xs text-muted-foreground md:hidden">
            예약번호 {code} · {formatWon(item.amount)}
          </p>
        </div>
        <div className="hidden shrink-0 flex-col items-end gap-0.5 md:flex">
          <p className="text-base font-semibold">{formatWon(item.amount)}</p>
          <p className="text-xs text-muted-foreground tabular-nums">예약번호 {code}</p>
        </div>
        <ChevronRight className="size-5 shrink-0 text-muted-foreground" aria-hidden />
      </Link>
    </Card>
  );
}
