'use client';

import { cn } from 'cn';

import { formatRemaining } from '@/lib/format';

import { useServerClock } from './server-clock';

/** 시작까지 남은 시간. 공통 타이머(Countdown)와 같은 글자다 */
export function startCountdownText(startAt: string, now: Date): string {
  const left = Date.parse(startAt) - now.getTime();
  return left <= 0 ? '시작 시간이 지났어요' : `${formatRemaining(left)} 남음`;
}

/**
 * 매물 상세·시간대 상세의 남은 시간 줄(C-203). 환불 불가 구간이면 빨간 굵은 글씨다(C-308).
 * 공통 타이머(Countdown)는 다른 화면에 갔다가 돌아오면 떠나 있던 시간만큼 늦게 간다. 바로 옆 '환불 불가' 딱지와 말이 어긋나지 않게
 * 딱지와 같은 시계(useServerClock)로 그린다
 */
export function StartCountdown({
  startAt,
  serverNow,
  nonRefundable,
}: {
  startAt: string;
  serverNow: string;
  nonRefundable: boolean;
}) {
  const text = useServerClock(serverNow, (now) => startCountdownText(startAt, now));
  return (
    <span
      role="timer"
      aria-live="off"
      className={cn(
        'pl-6 tabular-nums',
        nonRefundable ? 'font-semibold text-destructive' : 'text-muted-foreground',
      )}
    >
      {text}
    </span>
  );
}
