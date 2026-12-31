// 매물 등록·수정 화면을 열어 둔 사이 고른 시각이 시작 20분 안으로 들어왔을 때 다시 고르게 한다 (SLOT-27, #1034 101번).
// 막는 것은 서버(slot-draft-store.ts)가 하고, 여기서는 이미 지난 시각을 고른 채로 두지 않게 한다
import { BOOKING_CLOSE_MINUTES, bookingCutoff } from '@/server/policy';

import type { StartProblem } from './slot-time';

export const CHOSEN_START_PASSED_MESSAGE = `시작 ${BOOKING_CLOSE_MINUTES}분 전이 지나서 고른 시각을 비웠어요. 다시 골라 주세요`;

const PASSED_CODES: readonly string[] = ['PAST', 'TOO_SOON'] satisfies StartProblem[];

/** 서버가 고른 시각이 지났거나 시작까지 20분이 안 남았다고 답했는지 */
export function isStartPassedCode(code: string): boolean {
  return PASSED_CODES.includes(code);
}

/**
 * 고른 시각을 비우고 다시 고르게 할지. 딱 20분 남은 순간부터다(checkStart와 같다).
 * 수정 화면이면 originalIso에 그 매물의 원래 시각을 넘긴다. 원래 시각이 지났으면 매물이 마감돼서(STATUS-05) 다시 골라도
 * 저장할 수 없으므로 비우지 않는다. [저장하기]를 누르면 서버가 그 이유를 알려 준다
 */
export function mustRechooseStart(
  startIso: string | null,
  now: Date,
  originalIso?: string,
): boolean {
  if (startIso === null) return false;
  const passed = (iso: string) => Date.parse(iso) <= bookingCutoff(now).getTime();
  return passed(startIso) && !(originalIso !== undefined && passed(originalIso));
}
