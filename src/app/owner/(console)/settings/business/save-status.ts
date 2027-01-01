// 샵 정보 [저장] 옆에 보이는 문구.

import type { BusinessInput } from '../../../business-fields';
import type { BusinessFieldErrors, BusinessSaveInput } from './actions';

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

/** 다른 창에서 먼저 다시 신청한 뒤 예전 창에서 [고쳐서 다시 신청하기]를 눌렀을 때. 서버는 아무것도 저장하지 않는다 */
export const ALREADY_RESUBMITTED_MESSAGE =
  '이미 다시 신청해서, 방금 고친 내용은 저장하지 않았어요. 더 고치려면 고친 뒤 [저장]을 눌러 주세요';

/**
 * 이 창을 연 사이 입점 상태가 먼저 바뀌어 저장이 막혔을 때의 문구(OWNER-12). 다른 실패면 null.
 * 화면은 이 문구를 보여 주면서 새로 읽어 지금 상태로 바꾼다. 승인됐으면 읽기 전용 화면이 까닭을 보여 준다
 */
export function stateChangedStatus(error: { code: string; message: string }): SaveStatus | null {
  if (error.code === 'INVALID_STATUS') return { kind: 'error', text: ALREADY_RESUBMITTED_MESSAGE };
  if (error.code === 'BUSINESS_INFO_LOCKED') return { kind: 'error', text: error.message };
  return null;
}

/**
 * [저장]으로 보낼 값. 등록증은 이번에 새로 올렸을 때(받은 경로와 다를 때)만 경로를 보낸다(#897).
 * 서버가 저장 뒤에 등록증을 가린 파일로 바꾸면 화면에 남은 경로는 지운 파일이라, 그대로면 보내지 않는다
 */
export function toSaveInput(form: BusinessInput, savedDocPath: string): BusinessSaveInput {
  const { businessDocPath, ...rest } = form;
  return businessDocPath === savedDocPath ? rest : form;
}
