import { cn } from 'cn';

import { Countdown } from '@/components/ui/countdown';

/** 매물 상세·시간대 상세의 남은 시간 줄(C-203). 환불 불가 구간이면 빨간 굵은 글씨다(C-308) */
export function StartCountdown({
  startAt,
  serverNow,
  nonRefundable,
}: {
  startAt: string;
  serverNow: string;
  nonRefundable: boolean;
}) {
  return (
    <Countdown
      targetAt={startAt}
      serverNow={serverNow}
      className={cn(
        'pl-6',
        nonRefundable ? 'font-semibold text-destructive' : 'text-muted-foreground',
      )}
    />
  );
}
