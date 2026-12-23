// 샵 팔로우(C-211, 12/19 회의 #932) 버튼의 화면 규칙. 매물·시간대 상세와 샵 프로필의 [팔로우](favorite-button.tsx)와
// 팔로우 저장(actions.ts setFavorite)이 같이 쓴다. 화면 없이 테스트할 수 있게 순수 값으로 둔다.
// 샵은 '팔로우', 매물은 '관심'이다(관심 매물). 저장하는 곳(favorites 표)과 함수 이름(setFavorite 등)은 예전 이름(찜) 그대로다

/** 팔로우 버튼 글자. 팔로우하는 중에도 늘 [팔로우]다([팔로우 중]은 어색해서 쓰지 않는다, 12/23 nnoinn #989 리뷰) */
export const FOLLOW_LABEL = '팔로우';

/** 팔로우 버튼이 보여 줄 것. 글자는 늘 같아서 상태는 앞 아이콘과 눌림 표시로만 알린다 */
export type FollowButtonView = {
  label: string;
  /** 글자 앞 아이콘. 팔로우 전은 +, 팔로우하는 중은 초록 ✓ */
  icon: 'plus' | 'check';
  /** 버튼의 눌림 표시(aria-pressed). 글자가 상태를 말하지 않으니 화면을 읽어 주는 프로그램이 이것으로 상태를 안다 */
  pressed: boolean;
};

/** 팔로우 버튼의 글자·아이콘·눌림 표시 */
export function followButtonView(following: boolean): FollowButtonView {
  return { label: FOLLOW_LABEL, icon: following ? 'check' : 'plus', pressed: following };
}

/** 팔로우를 저장하지 못했을 때(서버가 다른 말을 주면 그 말을 쓴다) */
export const FOLLOW_SAVE_FAILED = '팔로우를 저장하지 못했어요. 잠시 후 다시 시도해 주세요';
