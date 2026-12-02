// 이용 만족도 별점 (C-508, 연결 23 #691). 서버 코드용. 예: import { getRatingState } from '@/server/ratings';
// 화면('use client')에서 쓰는 것은 여기 말고 파일에서 직접 가져온다(이 파일은 server-only 파일을 같이 내보낸다).
// - 별점 남기기(submitRating): '@/server/ratings/actions'
// - 상태 모양·기간 계산(RatingState, ratingClosesAt): '@/server/ratings/rules'
// - 실패 문구(RATING_ERRORS): '@/server/ratings/errors'

export { RATING_ERRORS, type RatingErrorCode, type RatingResult } from './errors';
export { getRatingState } from './read';
export { type RatingState } from './rules';
