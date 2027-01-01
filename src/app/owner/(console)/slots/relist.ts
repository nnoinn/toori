// 취소 시간대 재등록 규칙 (O13, S-408·S-208, 연결 #14·#132). 화면('use client')과 서버가 같이 쓴다.
// 취소된 매물을 같은 조건(메뉴·시간·할인율·신규 고객 전용)의 새 매물로 바로 게시한다. 원래 매물은 '취소'로 남긴다.
// 서비스 시작 시각이 지났거나 이미 재등록한 매물은 재등록할 수 없다(#132 제안대로 두 번 막기).
// 등록과 같이 시작까지 20분이 안 남았어도 재등록할 수 없다(12/19 회의·12/22 nnoinn, #931).
// 누가 취소했는지(고객·자동·운영자)와는 상관없다. 원장님이 원할 때만 누르는 버튼이라서다.

import type { SlotStatus } from '@/db/schema/slots';
import { bookingCutoff } from '@/server/policy';

import { MENU_CHANGED } from './seen-menu';
import { HOURS_PROBLEM_MESSAGES, START_PROBLEM_MESSAGES } from './slot-time';

/** 재등록할 수 있는지 볼 매물 값 */
export type RelistTarget = {
  status: SlotStatus;
  /** 서비스 시작 시각 */
  startAt: Date;
  /** 이 매물로 재등록한 새 매물. 없으면 null */
  relistedSlotId: string | null;
};

export type RelistProblem =
  'SLOT_NOT_FOUND' | 'NOT_CANCELLED' | 'ALREADY_RELISTED' | 'START_PASSED' | 'TOO_SOON';

export const RELIST_MESSAGES: Record<RelistProblem, string> = {
  SLOT_NOT_FOUND: '매물을 찾을 수 없어요',
  NOT_CANCELLED: '예약이 취소된 매물만 재등록할 수 있어요',
  // 재등록 안내를 받은 다른 사람이 먼저 [예]를 눌렀을 때도 보인다(S-415, MEMBER-17)
  ALREADY_RELISTED: '이미 다시 올렸어요',
  START_PASSED: '서비스 시작 시각이 지나서 재등록할 수 없어요',
  TOO_SOON: START_PROBLEM_MESSAGES.TOO_SOON,
};

/** 지금 재등록할 수 없는 이유. 할 수 있으면 null. now는 서버 시각(getRequestNow) */
export function relistProblem(target: RelistTarget, now: Date): RelistProblem | null {
  if (target.status !== 'cancelled') return 'NOT_CANCELLED';
  if (target.relistedSlotId !== null) return 'ALREADY_RELISTED';
  // 등록과 같은 기준(slot-time.ts checkStart): 시작 시각과 같거나 지났으면, 시작까지 20분 이하로 남았으면 올릴 수 없다
  if (target.startAt.getTime() <= now.getTime()) return 'START_PASSED';
  if (target.startAt.getTime() <= bookingCutoff(now).getTime()) return 'TOO_SOON';
  return null;
}

/** 대시보드 '취소' 매물 줄에 [재등록]을 보여줄지 */
export function canRelist(target: RelistTarget, now: Date): boolean {
  return relistProblem(target, now) === null;
}

/**
 * 등록 확인(validateSlotDraft)이 막았을 때 재등록 화면에 보여줄 문구.
 * 메뉴를 숨겼거나 업종을 바꿨으면 등록 화면의 "메뉴를 다시 골라 주세요" 대신 새로 올리라고 안내한다
 */
export function relistDraftMessage(code: string, message: string): string {
  if (code === 'MENU_NOT_FOUND') {
    return '이 매물의 메뉴를 숨겼거나 업종을 바꿔서 재등록할 수 없어요. 매물 등록에서 새로 올려 주세요';
  }
  return message;
}

/** 재등록 화면을 다시 읽으면 까닭이나 지금 값이 보이는 것. 매물·시각·영업시간 문제는 문구 목록에서 본다 */
const READ_AGAIN: readonly string[] = [
  MENU_CHANGED,
  'MENU_NOT_FOUND',
  'SLOT_OVERLAP',
  'PUBLISH_PAUSED',
  'SHOP_NOT_APPROVED',
];

/**
 * [예, 다시 올리기]가 막혔을 때 화면을 새로 읽을지(SLOT-29, #1034 109번). 읽으면 더 올릴 수 없는 매물은 버튼 대신 까닭과
 * [대시보드로]가 보이고, 메뉴 값만 바뀌었으면 지금 값으로 다시 누를 수 있다.
 * 로그인이나 계정 문제는 읽지 않는다. 다른 화면으로 넘어가서 왜 안 됐는지 볼 수 없다
 */
export function mustReadRelistAgain(code: string): boolean {
  return (
    code in RELIST_MESSAGES ||
    code in START_PROBLEM_MESSAGES ||
    code in HOURS_PROBLEM_MESSAGES ||
    READ_AGAIN.includes(code)
  );
}
