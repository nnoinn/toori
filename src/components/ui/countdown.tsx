'use client';

import { useEffect, useRef } from 'react';
import { cn } from 'cn';

import { formatClock, formatRemaining } from '@/lib/format';
import { useServerClock } from '@/lib/server-clock';

type CountdownVariant = 'remaining' | 'clock';

type CountdownProps = {
  /** 목표 시각(ISO 문자열). 서비스 시작 시각이나 홀딩 만료 시각 */
  targetAt: string;
  /** 서버가 준 "지금"(ISO 문자열). 폰 시계가 틀려도 서버 시각 기준으로 계산한다(getRequestNow) */
  serverNow: string;
  /** remaining: "2시간 13분 남음"(C-203) / clock: "09:41"(10분 홀딩 타이머, C-404) */
  variant?: CountdownVariant;
  /** 시간이 다 되면 한 번 부른다(홀딩 만료 안내 등) */
  onExpire?: () => void;
  className?: string;
};

/** 남은 시간(ms) 글자 */
function countdownText(ms: number, variant: CountdownVariant): string {
  if (variant === 'clock') return formatClock(ms);
  return ms <= 0 ? '시작 시간이 지났어요' : `${formatRemaining(ms)} 남음`;
}

/**
 * 남은 시간 타이머. 서버 시각으로 가는 시계(useServerClock)를 써서, 이 기기 시계가 틀려도 맞고 다른 화면에 갔다가 돌아와도
 * 떠나 있던 시간만큼 늦어지지 않는다(#1057)
 */
export function Countdown({
  targetAt,
  serverNow,
  variant = 'remaining',
  onExpire,
  className,
}: CountdownProps) {
  const target = Date.parse(targetAt);
  const text = useServerClock(serverNow, (now) => countdownText(target - now.getTime(), variant));
  const expired = useServerClock(serverNow, (now) => now.getTime() >= target);
  const onExpireRef = useRef(onExpire);

  useEffect(() => {
    onExpireRef.current = onExpire;
  });

  useEffect(() => {
    if (expired) onExpireRef.current?.();
  }, [expired]);

  return (
    <span className={cn('tabular-nums', className)} role="timer" aria-live="off">
      {text}
    </span>
  );
}
