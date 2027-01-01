// 공지(A-107)의 실패 코드와 화면 문구. 화면은 error.message를 그대로 보여준다. 화면과 서버 어디서나 가져올 수 있다.

import type { ResultError } from '@/lib/result';
import {
  NOTICE_BANNER_DAYS_MAX,
  NOTICE_BANNER_DAYS_MIN,
  NOTICE_BODY_MAX,
  NOTICE_TITLE_MAX,
} from '@/server/policy/notices';

export const NOTICE_ERRORS = {
  TITLE_REQUIRED: '제목을 적어 주세요',
  TITLE_TOO_LONG: `제목은 ${NOTICE_TITLE_MAX}자까지 쓸 수 있어요`,
  BODY_REQUIRED: '본문을 적어 주세요',
  BODY_TOO_LONG: `본문은 ${NOTICE_BODY_MAX.toLocaleString('ko-KR')}자까지 쓸 수 있어요`,
  AUDIENCE_INVALID: '대상을 골라 주세요',
  BANNER_DAYS_INVALID: `띠 기간은 ${NOTICE_BANNER_DAYS_MIN}~${NOTICE_BANNER_DAYS_MAX}일 중에서 골라 주세요`,
  /** 화면이 공지 번호(noticeId)를 주지 않았다(배포 전에 열어 둔 화면) */
  NOTICE_ID_INVALID: '화면이 오래됐어요. 새로 고친 뒤 다시 올려 주세요',
  /** 같은 번호로 이미 올렸다(두 번 누름, 연결이 끊긴 뒤 다시 누름) */
  ALREADY_POSTED: '이미 올린 공지예요. 다시 올리지 않았어요',
  /** 없는 공지 */
  NOTICE_NOT_FOUND: '공지를 찾을 수 없어요. 화면을 새로 고쳐 주세요',
  /** 띠가 이미 끝났거나 다른 운영자가 먼저 내림 */
  ALREADY_ENDED: '이미 띠를 내린 공지예요. 화면을 새로 고쳐 주세요',
} as const;

export type NoticeErrorCode = keyof typeof NOTICE_ERRORS;

export type NoticeResult<T> = { ok: true; data: T } | { ok: false; error: ResultError };

export function noticeFail(code: NoticeErrorCode): { ok: false; error: ResultError } {
  return { ok: false, error: { code, message: NOTICE_ERRORS[code] } };
}
