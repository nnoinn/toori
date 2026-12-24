'use client';

// 매물 상세에서 화면을 열어 둔 사이 시간이 지나면 바뀌는 것: '환불 불가' 딱지와 남은 시간(C-203, C-308, 손 점검 30번).
// 서버가 준 값은 화면을 연 순간의 것이라, 6시간 안으로 들어와도 새로 고칠 때까지 환불 불가인 것을 알 수 없었다

import { type SlotBadgeKind, SlotBadges } from '@/components/ui/slot-badge';

import { useServerClock } from '../../../server-clock';
import { StartCountdown } from '../../../start-countdown';
import { nonRefundableAt } from './reserve-rules';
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
