// 시간대 매물의 실패 코드와 화면 문구 (#308). 화면은 error.message를 그대로 보여주고, 코드로 다음 행동을 고른다.
// 시작 시각·영업시간 문제는 매물 등록과 같은 코드·문구다(정민석 slot-time.ts). 화면과 서버 어디서나 가져올 수 있다.

import {
  HOURS_PROBLEM_MESSAGES,
  START_PROBLEM_MESSAGES,
} from '@/app/owner/(console)/slots/slot-time';
import type { ResultError } from '@/lib/result';
import { formatEndTime, formatKst } from '@/lib/time';
import { PUBLISH_PAUSED_MESSAGE } from '@/server/shops/publish-pause-message';

export const SLOT_WINDOW_ERRORS = {
  /** 묶음·서비스가 없거나 모양이 틀림, 할인율이 선택지에 없음, 같은 메뉴를 두 번, 묶음끼리 겹침 */
  INVALID_INPUT: '입력한 내용을 다시 확인해 주세요',
  /** 내 샵 메뉴가 아니거나 숨긴 메뉴 */
  MENU_NOT_FOUND: '서비스를 다시 골라 주세요',
  /** 그 메뉴가 들어가는 묶음이 없음(소요 시간이 가장 긴 묶음보다 김) */
  MENU_TOO_LONG:
    '고른 시간보다 소요 시간이 긴 서비스가 있어요. 시간을 늘리거나 그 서비스를 빼 주세요',
  /** 같은 디자이너(이름이 빈 서비스 포함)가 든 시간대와 겹침(S-110). 무엇과 겹쳤는지 알면 windowOverlapMessage */
  WINDOW_OVERLAP: '같은 디자이너의 서비스가 든 시간대와 시간이 겹쳐요',
  /** 마감: 없는 시간대이거나 내 샵 시간대가 아님 */
  WINDOW_NOT_FOUND: '시간대 매물을 찾을 수 없어요',
  /** 마감: 이미 마감했거나 시간이 지남 */
  WINDOW_CLOSED: '이미 마감한 시간대예요',
  /** 마감: 디자이너 계정인데 다른 디자이너의 서비스가 같이 든 시간대(S-415) */
  WINDOW_SHARED:
    '다른 디자이너의 서비스가 같이 든 시간대라 마감할 수 없어요. 내 서비스만 부분 마감해 주세요',
  /** 등록: 운영자가 그 샵의 새 매물 게시를 멈춤(#373 ④). 사유는 보이지 않는다 */
  PUBLISH_PAUSED: PUBLISH_PAUSED_MESSAGE,
  ...START_PROBLEM_MESSAGES,
  ...HOURS_PROBLEM_MESSAGES,
} as const;

export type SlotWindowErrorCode = keyof typeof SLOT_WINDOW_ERRORS;

/**
 * 시간대 등록이 겹쳐서 막혔을 때 무엇과 겹쳤는지 알리는 문구(S-110 🟡). 같은 이름이면 그 디자이너, 아니면 이름이 빈 서비스 때문이다.
 * 예: "김민지 실장의 서비스가 든 시간대(12/3(목) 13:00~18:00)와 시간이 겹쳐요". 원장님이 이름에 직급까지 적으므로
 * 이름 앞뒤에 '디자이너'를 붙이지 않는다. 이름이 아닌 낱말(라벨)은 '디자이너' 그대로다(12/2 nnoinn, #717·#724)
 */
export function windowOverlapMessage(overlap: {
  start: Date;
  end: Date;
  designerName: string | null;
}): string {
  const time = `${formatKst(overlap.start)}~${formatEndTime(overlap.start, overlap.end)}`;
  return overlap.designerName === null
    ? `디자이너 이름이 빈 서비스는 모든 디자이너와 묶여서, 이미 올린 시간대(${time})와 겹쳐요`
    : `${overlap.designerName}의 서비스가 든 시간대(${time})와 시간이 겹쳐요`;
}

export type SlotWindowResult<T> = { ok: true; data: T } | { ok: false; error: ResultError };

export function slotWindowFail(code: SlotWindowErrorCode): { ok: false; error: ResultError } {
  return { ok: false, error: { code, message: SLOT_WINDOW_ERRORS[code] } };
}
