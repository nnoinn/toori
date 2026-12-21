// 샵 정보 [저장] 옆에 보이는 문구.

import type { BusinessFieldErrors } from './actions';

export type SaveStatus = {
  kind: 'saved' | 'error';
  text: string;
  /** 칸 아래에 같은 문구가 보여서 [저장] 옆에는 보이지 않게 두고 화면 읽기 프로그램만 읽게 한다 */
  srOnly?: boolean;
};

/**
 * 서버가 저장을 막았을 때 [저장] 옆 문구. 등록증 오류처럼 같은 문구를 칸 아래에도 보여 주면 두 번 보이지 않게
 * [저장] 옆 문구는 숨긴다(#913 리뷰, 12/20). 칸 아래 문구는 화면 읽기 프로그램이 읽어 주지 않아서, 숨긴 문구로 알린다
 */
export function saveErrorStatus(error: {
  message: string;
  fieldErrors?: BusinessFieldErrors;
}): SaveStatus {
  const shownUnderField = Object.values(error.fieldErrors ?? {}).includes(error.message);
  return { kind: 'error', text: error.message, srOnly: shownUnderField };
}
