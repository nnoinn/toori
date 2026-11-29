// 관심 매물(C-211) 하트의 화면 규칙. 매물 카드의 하트와 매물 상세의 [관심 매물]이 같이 쓴다(slot-interests.tsx).
// 화면 없이 테스트할 수 있게 순수 함수로 둔다

/** 저장이 실패했을 때 보여 주는 말(서버가 다른 말을 주면 그 말을 쓴다) */
export const SLOT_INTEREST_SAVE_FAILED =
  '관심 매물을 저장하지 못했어요. 잠시 후 다시 시도해 주세요';

/** 관심 매물 id 모음에서 하나를 켜거나 끈 새 모음. 원래 모음은 바꾸지 않는다 */
export function withSlotInterest(
  ids: ReadonlySet<string>,
  slotId: string,
  interested: boolean,
): Set<string> {
  const next = new Set(ids);
  if (interested) next.add(slotId);
  else next.delete(slotId);
  return next;
}

/**
 * 저장 실패 뒤 할 일. 로그인 안 함·원장님 모드는 고객 로그인으로, 고객 계정이 없으면 약관 동의로 보내고
 * 보던 화면으로 돌아온다(매물 상세 [관심 샵]·[관심 매물]과 같다). 그 밖에는 안내를 띄운다
 */
export function slotInterestFailureStep(
  code: string,
  message: string,
): { kind: 'login' } | { kind: 'join' } | { kind: 'message'; message: string } {
  switch (code) {
    case 'UNAUTHENTICATED':
    case 'WRONG_MODE':
      return { kind: 'login' };
    case 'NO_CUSTOMER_ACCOUNT':
      return { kind: 'join' };
    default:
      return { kind: 'message', message: message || SLOT_INTEREST_SAVE_FAILED };
  }
}

/** 매물 카드 하트의 이름(화면 읽기 프로그램용). 카드마다 어느 매물인지 알 수 있게 메뉴 이름을 붙인다 */
export function slotInterestHeartLabel(menuName: string): string {
  return `${menuName} 관심 매물`;
}
