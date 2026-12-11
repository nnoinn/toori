import { extraOptionAmountText } from '@/app/(customer)/(tabs)/slots/[slotId]/extra-options';
import { cn } from '@/lib/utils';

import {
  RESERVATION_OPTIONS_NO_DISCOUNT,
  RESERVATION_OPTIONS_TITLE,
  type ReservationOptionLine,
} from '../reservation-options';

/**
 * 예약 상세 결제 내역의 고른 추가 요금 옵션 줄(S-111 ②, 12/6 시안). 결제 내역 dl 안 할인가 아래에 둔다.
 * 옵션마다 이름과 정가이고, 원장님이 방문 때 뺀 옵션은 옆에 말을 붙이고 금액에 줄을 긋는다. 고른 옵션이 없으면 그리지 않는다
 */
export function PaymentOptionLines({ lines }: { lines: ReservationOptionLine[] }) {
  if (lines.length === 0) return null;
  return (
    <div className="flex flex-col gap-1">
      <dt className="flex flex-wrap items-baseline gap-x-1.5 text-sm text-muted-foreground">
        {RESERVATION_OPTIONS_TITLE}
        <span className="text-xs">{RESERVATION_OPTIONS_NO_DISCOUNT}</span>
      </dt>
      {lines.map((line) => (
        <dd key={line.id} className="flex justify-between gap-3 pl-3 text-sm">
          <span className="min-w-0 break-words">
            {line.name}
            {line.skippedNote ? (
              <span className="ml-1.5 text-xs text-muted-foreground">{line.skippedNote}</span>
            ) : null}
          </span>
          <span
            className={cn(
              'shrink-0 tabular-nums',
              line.skippedNote && 'text-muted-foreground line-through',
            )}
          >
            {extraOptionAmountText(line.amount)}
          </span>
        </dd>
      ))}
    </div>
  );
}
