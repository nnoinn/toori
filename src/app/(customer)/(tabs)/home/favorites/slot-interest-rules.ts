// 관심 매물(C-211) 하트의 화면 규칙. 카드 하트와 매물·시간대 상세의 [관심 매물]이 같이 쓴다(slot-interests.tsx).
// 화면 없이 테스트할 수 있게 순수 함수로 둔다

/** 저장이 실패했을 때 보여 주는 말(서버가 다른 말을 주면 그 말을 쓴다) */
export const SLOT_INTEREST_SAVE_FAILED =
  '관심 매물을 저장하지 못했어요. 잠시 후 다시 시도해 주세요';

/** 관심 표시하는 것: 한 시술 매물이나 시간대 매물 */
export type InterestTarget = { kind: 'slot' | 'window'; id: string };

/** 모음에 넣는 열쇠. 매물과 시간대 id가 섞이지 않게 종류를 앞에 붙인다(목록 key listItemKey와 같은 모양) */
export function interestKey(target: InterestTarget): string {
  return `${target.kind}:${target.id}`;
}

/** 서버가 준 매물·시간대 id를 열쇠 모음으로 */
export function interestKeysFrom(ids: { slotIds: string[]; windowIds: string[] }): Set<string> {
  return new Set([
    ...ids.slotIds.map((id) => interestKey({ kind: 'slot', id })),
    ...ids.windowIds.map((id) => interestKey({ kind: 'window', id })),
  ]);
}

/** 열쇠를 다시 매물·시간대 id로 나눈다(interestKeysFrom의 반대). [더 보기]가 서버에 물을 때 쓴다 */
export function interestIdsFrom(keys: readonly string[]): {
  slotIds: string[];
  windowIds: string[];
} {
  const idsOf = (kind: InterestTarget['kind']) => {
    const prefix = interestKey({ kind, id: '' });
    return keys.filter((key) => key.startsWith(prefix)).map((key) => key.slice(prefix.length));
  };
  return { slotIds: idsOf('slot'), windowIds: idsOf('window') };
}

/** 열쇠 모음에서 하나를 켜거나 끈 새 모음. 원래 모음은 바꾸지 않는다 */
export function withSlotInterest(
  keys: ReadonlySet<string>,
  key: string,
  interested: boolean,
): Set<string> {
  const next = new Set(keys);
  if (interested) next.add(key);
  else next.delete(key);
  return next;
}

/**
 * 저장 실패 뒤 할 일. 로그인 안 함·원장님 모드는 고객 로그인으로, 고객 계정이 없으면 약관 동의로 보내고
 * 보던 화면으로 돌아온다(매물 상세 [팔로우]·[관심 매물]과 같다). 그 밖에는 안내를 띄운다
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
