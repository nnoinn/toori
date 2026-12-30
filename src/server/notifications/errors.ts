// 알림 설정(푸시 구독·관심 동네·조건 알림)의 실패 문구 (연결 #12 #131, 연결 26 #750). 로그인·계정 실패는 AUTH_ERRORS(#47) 그대로 돌려준다.

import { ALERT_CONDITION_MAX, INTEREST_AREA_MAX } from '@/server/policy/notifications';

export const NOTIFICATION_ERRORS = {
  INVALID_INPUT: '알림 설정을 저장하지 못했어요. 다시 시도해 주세요',
  /** 동네 고르기 목록(REGIONS)에 없는 동네 */
  INVALID_REGION: '고를 수 없는 동네예요',
  TOO_MANY_AREAS: `관심 동네는 ${INTEREST_AREA_MAX}곳까지 고를 수 있어요`,
} as const;

/** 조건 알림(C-604) 저장 실패 문구(#750 1장) */
export const ALERT_CONDITION_ERRORS = {
  /** 요일·시간대·할인율·업종이 목록에 없음, 최소·최대 판매가가 1 미만 */
  INVALID_INPUT: '조건을 다시 골라 주세요',
  /** 최소 판매가가 최대 판매가보다 큼(#932) */
  INVALID_PRICE_RANGE: '최저가는 최고가보다 클 수 없어요',
  INVALID_REGION: NOTIFICATION_ERRORS.INVALID_REGION,
  /** 모든 칸이 상관없음(#750 Q2) */
  EMPTY_CONDITION: '조건을 하나 이상 골라 주세요',
  TOO_MANY_CONDITIONS: `조건 알림은 ${ALERT_CONDITION_MAX}개까지 만들 수 있어요`,
  /** 없는 조건, 남의 조건 */
  CONDITION_NOT_FOUND: '조건을 찾을 수 없어요',
} as const;
