'use client';

import { useLayoutEffect, useState, useTransition } from 'react';
import Link from 'next/link';
import { unstable_rethrow, useRouter } from 'next/navigation';

import { Button, buttonVariants } from '@/components/ui/button';
import { useRefresh } from '@/components/ui/use-refresh';
import { useServerClock } from '@/lib/server-clock';
import { customerJoinPath, loginPath } from '@/server/auth/paths';
import { holdSlot } from '@/server/payments/checkout';

import { checkoutPath } from '../../../checkout-path';
import { HoldSwitchDialog, useHoldSwitch } from '../../hold-switch-dialog';
import { availabilityAt, reserveAction } from './reserve-rules';
import type { SlotAvailability } from './types';
import { maintenanceMessageOf } from '@/app/(customer)/maintenance-message';

// 시간대 상세(window-picker)가 이 파일에서 가져다 쓴다
export { checkoutPath };

const HOLD_FAILED_MESSAGE = '예약을 시작하지 못했어요. 잠시 후 다시 시도해 주세요';

/**
 * 예약하기 (C-404, J10). 누르는 순간 10분 홀딩(holdSlot, #121)을 걸고 예약 확인 화면으로 간다.
 * 로그인 안 함·원장님 모드면 로그인 화면으로, 고객 계정이 없으면 약관 동의로 보내고 이 매물로 돌아온다(D1).
 * 이미 내가 홀딩한 매물이면 남은 시간 그대로 예약 확인 화면으로 간다.
 * 다른 매물을 결제 중이면 그 매물을 적은 고르는 창을 띄운다([그만두기]·[취소 후 예약하기], 12/6 nnoinn).
 * 서비스 점검으로 새 홀딩을 막는 동안은 누를 수 없고 그 자리에 점검 문구를 보여 준다(A-117, #919).
 * 화면을 열어 둔 사이 시작 20분 전이 지나면 바로 막고 그 이유를 보여 준다(HOLD-15)
 */
export function ReserveButton({
  slotId,
  availability,
  startAt,
  serverNow,
  holdPauseLabel,
}: {
  slotId: string;
  availability: SlotAvailability;
  /** 서비스 시작 시각(ISO) */
  startAt: string;
  /** 서버가 준 "지금"(ISO) */
  serverNow: string;
  /** 점검으로 새 홀딩을 막는 동안의 문구(getHoldPauseLabel). 막지 않으면 null */
  holdPauseLabel: string | null;
}) {
  const router = useRouter();
  const refresh = useRefresh();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  // 새로 읽은 매물 상태가 바뀌었으면 지난 실패 문구를 지운다(그리는 중에 이전 값과 비교, 기술 가이드 2장 ②).
  // "다른 고객이 결제 중이에요"를 본 뒤 매물이 풀려 다시 [예약하기]가 되면 그 문구가 그대로 남아 있었다
  const [received, setReceived] = useState(availability);
  if (received !== availability) {
    setReceived(availability);
    setError(null);
  }
  const holdSwitch = useHoldSwitch();
  // 상세를 떠나면 Next.js가 이 화면을 숨겨 두었다가 그대로 다시 보여준다(Activity). 지난 실패 문구는 떠날 때 지운다
  useLayoutEffect(() => () => setError(null), []);
  const className = 'h-12 w-full text-base';
  const current = useServerClock(serverNow, (now) => availabilityAt(availability, startAt, now));
  const action = reserveAction(current, holdPauseLabel);

  if (action.kind === 'continue') {
    return (
      <Link href={checkoutPath(slotId)} className={buttonVariants({ size: 'lg', className })}>
        {action.label}
      </Link>
    );
  }
  if (action.kind === 'blocked') {
    return (
      <Button type="button" size="lg" className={className} disabled>
        {action.label}
      </Button>
    );
  }

  /**
   * 홀딩해서 예약 확인으로 간다. 고르는 창의 [취소 후 예약하기]도 결제 중인 매물을 푼 뒤 이것을 다시 부른다.
   * retried: 결제 중인 매물이 그 사이 끝나서 한 번 다시 하는 중(holdSwitchStep)
   */
  async function hold(retried = false): Promise<void> {
    try {
      const result = await holdSlot(slotId);
      if (result.ok) {
        router.push(checkoutPath(slotId));
        return;
      }
      const here = `/slots/${slotId}`;
      switch (result.error.code) {
        case 'UNAUTHENTICATED':
        case 'WRONG_MODE':
          router.push(loginPath('customer', here));
          return;
        case 'NO_CUSTOMER_ACCOUNT':
          router.push(customerJoinPath(here));
          return;
        case 'ALREADY_HOLDING': {
          // 다른 매물을 결제 중이다. 그 매물을 적은 고르는 창을 띄운다(C-404, 12/6 nnoinn)
          const next = await holdSwitch.check(retried, () => hold());
          if (next === 'ask') return;
          if (next === 'retry') return hold(true);
          break;
        }
        case 'HELD_BY_OTHER':
        case 'SLOT_NOT_AVAILABLE':
          // 매물 상태가 바뀌었으니 화면을 다시 그린다(버튼이 "결제 중"·"예약할 수 없는"으로 바뀐다)
          void refresh();
          break;
      }
      showError(result.error.message);
    } catch (caught) {
      unstable_rethrow(caught);
      showError(maintenanceMessageOf(caught) ?? HOLD_FAILED_MESSAGE);
    }
  }

  /** 실패 이유는 [예약하기] 아래에 보여 준다. 고르는 창에서 다시 했다가 실패했으면 창을 닫는다 */
  function showError(message: string) {
    holdSwitch.close();
    setError(message);
  }

  function reserve(event: React.MouseEvent<HTMLButtonElement>) {
    holdSwitch.rememberButton(event.currentTarget);
    setError(null);
    startTransition(() => hold());
  }

  return (
    <div className="flex flex-col gap-2">
      <Button type="button" size="lg" className={className} disabled={pending} onClick={reserve}>
        {pending ? '예약하는 중…' : action.label}
      </Button>
      {error ? (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      ) : null}
      <HoldSwitchDialog state={holdSwitch} />
    </div>
  );
}
