// 샵 팔로우(C-211, 12/19 회의 #932) 버튼의 화면 규칙. 매물·시간대 상세와 샵 프로필의 [팔로우](favorite-button.tsx)와
// 팔로우 저장(actions.ts setFavorite)이 같이 쓴다. 화면 없이 테스트할 수 있게 순수 값으로 둔다.
// 샵은 '팔로우', 매물은 '관심'이다(관심 매물). 저장하는 곳(favorites 표)과 함수 이름(setFavorite 등)은 예전 이름(찜) 그대로다

/** 팔로우하지 않았을 때 버튼 글자 */
export const FOLLOW_LABEL = '팔로우';

/** 팔로우하고 있을 때 버튼 글자. 다시 누르면 팔로우를 끊는다 */
export const FOLLOWING_LABEL = '팔로우 중';

/** 팔로우 버튼 글자. 글자가 지금 상태를 말하므로 버튼에 눌림 표시(aria-pressed)는 따로 두지 않는다 */
export function followButtonLabel(following: boolean): string {
  return following ? FOLLOWING_LABEL : FOLLOW_LABEL;
}

/** 팔로우를 저장하지 못했을 때(서버가 다른 말을 주면 그 말을 쓴다) */
export const FOLLOW_SAVE_FAILED = '팔로우를 저장하지 못했어요. 잠시 후 다시 시도해 주세요';
