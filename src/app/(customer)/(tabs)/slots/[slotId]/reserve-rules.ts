// 매물 상세 [예약하기] 자리(J7, C-404). 매물 상태와 서비스 점검(A-117, #919)으로 버튼 모양과 문구를 정한다

import { pausableButton } from '@/app/(customer)/pause-button';

import type { SlotAvailability } from './types';

const ACTION_LABEL: Record<SlotAvailability, string> = {
  available: '예약하기',
  onHold: '다른 고객이 결제 중이에요',
  mine: '결제 이어서 하기',
  closed: '예약할 수 없는 매물이에요',
};

/**
 * [예약하기] 자리에 둘 것.
 * - continue: 내가 결제 중인 매물. 예약 확인으로 가는 [결제 이어서 하기]이고 점검 중에도 막지 않는다(#919)
 * - reserve: 누르면 10분 홀딩을 건다
 * - blocked: 누를 수 없다. 문구가 그 이유다(다른 고객이 결제 중, 예약할 수 없는 매물, 점검으로 새 홀딩을 막는 동안)
 */
export type ReserveAction = { kind: 'continue' | 'reserve' | 'blocked'; label: string };

/**
 * 매물 상태와 점검 문구(getHoldPauseLabel)로 [예약하기] 자리를 정한다.
 * 점검 문구는 예약할 수 있는 매물에만 보여 준다. 다른 고객이 결제 중이거나 예약할 수 없는 매물은 점검과 상관없이 막혀 있어서 그 이유를 그대로 둔다
 */
export function reserveAction(
  availability: SlotAvailability,
  holdPauseLabel: string | null,
): ReserveAction {
  if (availability === 'mine') return { kind: 'continue', label: ACTION_LABEL.mine };
  if (availability !== 'available') return { kind: 'blocked', label: ACTION_LABEL[availability] };
  const button = pausableButton(ACTION_LABEL.available, holdPauseLabel);
  return { kind: button.paused ? 'blocked' : 'reserve', label: button.label };
}
