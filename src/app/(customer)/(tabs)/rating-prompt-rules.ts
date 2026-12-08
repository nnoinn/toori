// 끝날 즈음 별점 모달의 규칙과 문구 (C-508 12/2 nnoinn, 연결 #23 #691). 고객 (tabs) 화면 틀의 rating-prompt.tsx가 쓴다.
// 언제·몇 번·어디서·모양은 docs/stage3-spec.md C-508 '끝날 즈음 모달' 🟡 기본값이다. 물을 예약은 서버(getRatingPrompt)가 고른다
// (끝났고 끝난 지 24시간 안, 별점 없음, 취소·무효·노쇼 아님, 아직 띄우지 않음).

import { formatKst } from '@/lib/time';

/** 모달 제목(명세 C-508 "서비스 이용은 어떠셨어요?"). 별 묶음의 이름으로도 쓴다 */
export const RATING_PROMPT_TITLE = '서비스 이용은 어떠셨어요?';

/** 별을 눌러 저장한 뒤 잠깐 보여 주는 말 */
export const RATING_PROMPT_THANKS = '고마워요! 별점을 남겼어요.';

/** 고맙다는 말을 보여 준 뒤 창을 닫기까지(밀리초). 화면이 움직이는 값이라 정책값이 아니다 */
export const RATING_PROMPT_THANKS_MS = 1500;

/** 제목 아래 샵·서비스 이름. 예: "샘플 헤어 중앙역점 · 전체 염색" */
export function ratingPromptSubtitle(view: { shopName: string; menuName: string }): string {
  return `${view.shopName} · ${view.menuName}`;
}

/** 닫아도 내 예약 상세에서 남길 수 있다는 안내. closesAt은 서버가 준 마지막 시각. 예: "내 예약에서 12/9(수) 13:00까지 남길 수 있어요." */
export function ratingPromptLaterText(closesAt: Date): string {
  return `내 예약에서 ${formatKst(closesAt)}까지 남길 수 있어요.`;
}

/** 그 예약의 상세 화면을 보고 있으면 띄우지 않는다. 상세에 같은 별점 칸이 있어서다(12/4 정찬형 제안, 사용자 승인) */
export function skipsRatingPrompt(pathname: string | null, reservationId: string): boolean {
  return pathname === `/reservations/${reservationId}`;
}
