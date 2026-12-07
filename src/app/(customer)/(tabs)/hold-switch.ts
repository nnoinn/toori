// 다른 매물을 결제 중일 때 [예약하기](C-404, 12/6 nnoinn #617): 결제 중인 매물을 적은 고르는 창의 문구와 규칙.
// 창은 hold-switch-dialog.tsx. 한 시술 매물(reserve-button)과 시간대(window-picker)가 같이 쓴다

import type { ActiveHold } from '@/server/payments/types';

/** 고르는 창 문구. 단추 이름은 12/6 nnoinn(#617), 제목·설명과 단추 색(취소 후 예약하기가 주 단추)은 12/8 정찬형 승인 */
export const HOLD_SWITCH_TEXT = {
  title: '결제 중인 매물이 있어요',
  description: '결제 중인 매물을 취소하고 이 매물을 예약할까요?',
  /** 창만 닫는다. 결제 중인 매물은 그대로다 */
  keep: '그만두기',
  /** 결제 중인 매물의 홀딩을 풀고 이 매물을 홀딩해서 예약 확인으로 간다 */
  switch: '취소 후 예약하기',
  switching: '예약하는 중…',
  /** 결제 중인 매물을 풀지 못했다(연결이 끊김 등). 창은 그대로 두고 결제 중인 매물도 그대로다 */
  releaseFailed: '취소하지 못했어요. 잠시 후 다시 시도해 주세요',
} as const;

/**
 * 다른 매물을 결제 중이라 [예약하기]가 막힌 뒤(ALREADY_HOLDING) 지금 결제 중인 매물(getMyActiveHold)을 읽고 할 일.
 * - ask: 결제 중인 매물이 있다. 그 매물을 적은 고르는 창을 연다
 * - retry: 그 사이 끝났다(시간이 다 됨, 다른 창에서 그만둠). 막던 것이 없어졌으니 한 번만 다시 예약한다
 * - message: 다시 해도 막혔는데 읽을 매물이 없다. 되풀이하지 않고 받은 이유를 그대로 보여 준다
 */
export type HoldSwitchStep =
  | { kind: 'ask'; held: ActiveHold }
  | { kind: 'retry' }
  | { kind: 'message' };

export function holdSwitchStep(held: ActiveHold | null, retried: boolean): HoldSwitchStep {
  if (held) return { kind: 'ask', held };
  return retried ? { kind: 'message' } : { kind: 'retry' };
}
