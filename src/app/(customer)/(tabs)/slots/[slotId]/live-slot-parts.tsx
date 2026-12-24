'use client';

// 매물 상세에서 화면을 열어 둔 사이 시간이 지나면 바뀌는 것: '환불 불가' 딱지와 남은 시간(C-203, C-308, 손 점검 30번).
// 서버가 준 값은 화면을 연 순간의 것이라, 6시간 안으로 들어와도 새로 고칠 때까지 환불 불가인 것을 알 수 없었다

import Link from 'next/link';

import { buttonVariants } from '@/components/ui/button';
import { type SlotBadgeKind, SlotBadges } from '@/components/ui/slot-badge';

import { useServerClock } from '../../../server-clock';
import { StartCountdown } from '../../../start-countdown';
import { availabilityAt, nonRefundableAt } from './reserve-rules';
import type { SlotAvailability } from './types';

type LiveSlot = {
  availability: SlotAvailability;
  /** 서비스 시작 시각(ISO) */
  startAt: string;
  /** 서버가 준 "지금"(ISO) */
  serverNow: string;
};

function useNonRefundable({ availability, startAt, serverNow }: LiveSlot): boolean {
  return useServerClock(serverNow, (now) => nonRefundableAt(availability, startAt, now));
}

/** 가격 위 딱지. '환불 불가'만 지금 시각으로 다시 보고, 나머지는 서버가 정한 그대로다 */
export function LiveSlotBadges({ badges, ...slot }: LiveSlot & { badges: SlotBadgeKind[] }) {
  const nonRefundable = useNonRefundable(slot);
  const others = badges.filter((kind) => kind !== 'nonRefundable');
  return <SlotBadges kinds={nonRefundable ? ['nonRefundable', ...others] : others} />;
}

/** 시작 시각 아래 남은 시간 */
export function SlotCountdown(slot: LiveSlot) {
  const nonRefundable = useNonRefundable(slot);
  return (
    <StartCountdown
      startAt={slot.startAt}
      serverNow={slot.serverNow}
      nonRefundable={nonRefundable}
    />
  );
}

/**
 * '이 샵의 다른 매물'이 없을 때. 끝난 매물의 주소를 열었는데 샵에 다른 매물도 없으면 갈 곳이 없어서,
 * 예약할 수 없는 매물에서는 매물 목록으로 가는 길을 둔다(손 점검 31번). 없는 매물 화면(not-found)과 같은 버튼이다
 */
export function NoOtherSlots({ availability, startAt, serverNow }: LiveSlot) {
  const current = useServerClock(serverNow, (now) => availabilityAt(availability, startAt, now));
  const ended = current === 'closed' || current === 'tooSoon';
  return (
    <div className="flex flex-col items-start gap-3">
      <p className="text-sm text-muted-foreground">지금 이 샵에 다른 매물이 없어요.</p>
      {ended ? (
        <Link
          href="/home/list"
          className={buttonVariants({ variant: 'outline', className: 'max-md:h-10' })}
        >
          매물 목록 보기
        </Link>
      ) : null}
    </div>
  );
}
