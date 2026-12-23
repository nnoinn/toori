// 회원 목록에서 고른 사람(A-109 ③)의 계산. 화면 없이 테스트한다(user-picks.test.ts).
// 쪽을 넘기면 앞 쪽의 줄은 화면에 없다. 그래서 보이는 줄로만 세는 공통 부품(row-checks-rules.ts)과 달리
// 고른 사람의 아이디와 이름을 같이 기억하고, 쪽을 넘겨도 그대로 둔다.

import type { AllChecked } from '@/components/ui/row-checks-rules';

/** 고른 사람: 아이디 → 이름 */
export type UserPicks = ReadonlyMap<string, string>;

export const NO_PICKS: UserPicks = new Map();

/** 한 사람을 고르거나 푼다(새 묶음을 돌려준다) */
export function togglePick(picked: UserPicks, user: { id: string; name: string }): UserPicks {
  const next = new Map(picked);
  if (!next.delete(user.id)) next.set(user.id, user.name);
  return next;
}

/** 머리 줄 체크 칸의 모양. pickable은 모든 쪽에서 고를 수 있는 사람 수다 */
export function picksState(count: number, pickable: number): AllChecked {
  if (count === 0) return 'none';
  return count >= pickable ? 'all' : 'some';
}
