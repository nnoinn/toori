// 내 예약 상세의 별점 칸 문구와 규칙 (C-508, 연결 #23 #691). 별 수는 정책값에서 가져온다.
// 화면은 시각을 비교하지 않고 서버가 준 상태(getRatingState)를 그대로 칸과 문구로 바꾼다.
// 12/2 nnoinn(#712): [남기기] 버튼 없이 별을 누르면 바로 저장하고, 끝나고 7일 안에는 다른 별을 눌러 고친다.

import { formatKst } from '@/lib/time';
import { RATING_SCORE_MAX, RATING_SCORE_MIN } from '@/server/policy/ratings';
import type { RatingErrorCode } from '@/server/ratings/errors';
import type { RatingState } from '@/server/ratings/rules';

/** 칸 이름. 화면 읽기 프로그램이 칸 하나로 읽는다 */
export const RATING_REGION_LABEL = '별점';

/** 남기거나 고칠 수 있을 때 제목. 별점 알림("오늘 이용하신 서비스는 어떠셨어요?")과 같은 말인데, 끝나고 7일 안에 열 수 있어서 '오늘'은 뺀다 */
export const RATING_QUESTION = '이용하신 서비스는 어떠셨어요?';

/** 이제 고칠 수 없을 때(7일이 지났거나 남긴 뒤 취소·무효·노쇼가 됨) 제목 */
export const RATED_TITLE = '남긴 별점';

/** 별점은 운영자만 본다(C-508). 손님이 솔직하게 남길 수 있게 칸에 같이 알린다 */
export const RATING_PRIVACY_NOTE = '별점은 원장님과 다른 손님에게 보이지 않아요.';

/** 처음 남겼을 때 짧은 안내 */
export const RATING_SAVED = '별점을 남겼어요.';

/** 다른 별로 고쳤을 때 짧은 안내 */
export const RATING_CHANGED = '별점을 고쳤어요.';

/** 서버 함수를 부르지 못했을 때(네트워크 끊김 등). 서버가 답한 실패는 error.message를 그대로 보여 준다 */
export const RATING_SUBMIT_FAILED = '남기지 못했어요. 잠시 후 다시 시도해 주세요';

/** 고를 수 있는 별 수: 1~5개, 1개 단위(C-508) */
export const RATING_SCORES: readonly number[] = Array.from(
  { length: RATING_SCORE_MAX - RATING_SCORE_MIN + 1 },
  (_, index) => RATING_SCORE_MIN + index,
);

/** 별 하나의 이름. 화면 읽기 프로그램과 브라우저 테스트가 이 이름으로 찾는다. 예: "별 4개" */
export function ratingStarLabel(score: number): string {
  return `별 ${score}개`;
}

/** 남긴 별점을 글로. 별 그림의 이름이다. 예: "별 5개 중 4개" */
export function ratedScoreText(score: number): string {
  return `별 ${RATING_SCORE_MAX}개 중 ${score}개`;
}

/** 별 아래 안내. 서버가 준 마감 시각(closesAt)부터는 고칠 수 없다. 예: "별을 누르면 바로 남겨져요. 12/9(수) 13:00까지 고칠 수 있어요." */
export function ratingDeadlineText(closesAt: Date): string {
  return `별을 누르면 바로 남겨져요. ${formatKst(closesAt)}까지 고칠 수 있어요.`;
}

/** 저장한 뒤 짧은 안내. 전에 남긴 별이 없었으면 남김, 있었으면 고침 */
export function ratingSavedText(previous: number | null): string {
  return previous === null ? RATING_SAVED : RATING_CHANGED;
}

/** 칸을 둘 상태: 지금 누를 수 있거나(open) 남긴 별을 보여 줄 때(rated). 기간 지남·아직 안 끝남·해당 없음이면 칸이 없다 */
export function showsRatingCard(
  state: RatingState,
): state is Extract<RatingState, { status: 'open' | 'rated' }> {
  return state.status === 'open' || state.status === 'rated';
}

/** 채워 보일 별 수. PC에서 마우스를 올린 별이 있으면 그 별까지, 없으면 지금 별까지(아직 없으면 0) */
export function filledStars(current: number | null, hovered: number | null): number {
  return hovered ?? current ?? 0;
}

// 다시 눌러도 결과가 같은 실패. 별을 더 누를 수 없게 잠근다. 별을 잘못 보낸 것(INVALID_SCORE)과 로그인 실패는 다시 할 수 있다
const FINAL_FAILURES: readonly string[] = [
  'RATING_CLOSED',
  'NOT_ENDED',
  'NOT_RATABLE',
  'RESERVATION_NOT_FOUND',
] satisfies RatingErrorCode[];

/** 별을 잠글 실패인지 */
export function isFinalRatingFailure(code: string): boolean {
  return FINAL_FAILURES.includes(code);
}
