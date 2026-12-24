'use client';

import { useServerClock } from '@/app/(customer)/server-clock';
import { SlotBadge } from '@/components/ui/slot-badge';
import { getSlotTimeFlags } from '@/server/policy';

/**
 * 예약 확인의 '환불 규정' 칸 제목(C-402). 지금이 환불되지 않는 구간(시작까지 6시간 미만, C-308)이면 '환불 불가'를 붙인다.
 * 규정은 세 구간을 다 보여 주기만 해서 지금이 어느 구간인지 손님이 세어 봐야 했다. 상세를 본 뒤나 결제를 준비하는 10분 사이에
 * 6시간 안으로 들어올 수도 있어서, 바로 아래 동의 칸을 켜기 전에 보이는 이 자리에 둔다
 */
export function RefundPolicyTitle({
  startAt,
  serverNow,
}: {
  /** 서비스 시작 시각(ISO) */
  startAt: string;
  /** 서버가 준 "지금"(ISO) */
  serverNow: string;
}) {
  const nonRefundable = useServerClock(
    serverNow,
    (now) => getSlotTimeFlags(new Date(startAt), now).nonRefundable,
  );
  return (
    <div className="flex items-center gap-2">
      <h2 className="font-semibold">환불 규정</h2>
      {nonRefundable ? <SlotBadge kind="nonRefundable" /> : null}
    </div>
  );
}
