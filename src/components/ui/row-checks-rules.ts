// 여러 줄 고르기(row-checks.tsx)의 계산. 화면 없이 테스트한다(row-checks-rules.test.ts).
// 고른 것은 줄 id 묶음으로 기억하고, 셀 때는 지금 보이는 줄로만 센다. 새로 읽어 사라진 줄은 저절로 빠진다.

/** 머리 줄 '전체 선택' 칸의 모양: 하나도 안 고름 / 일부만(가운데 줄) / 보이는 줄 모두 */
export type AllChecked = 'none' | 'some' | 'all';

/** 고른 줄 id를 지금 보이는 줄 순서대로. 보이지 않는 줄은 뺀다 */
export function checkedInOrder(ids: readonly string[], checked: ReadonlySet<string>): string[] {
  return ids.filter((id) => checked.has(id));
}

/** 줄 하나를 고르거나 푼다(새 묶음을 돌려준다) */
export function toggleChecked(checked: ReadonlySet<string>, id: string): Set<string> {
  const next = new Set(checked);
  if (next.has(id)) next.delete(id);
  else next.add(id);
  return next;
}

/** '전체 선택' 칸의 모양. 보이는 줄이 없으면 none */
export function allCheckedState(ids: readonly string[], checked: ReadonlySet<string>): AllChecked {
  const count = checkedInOrder(ids, checked).length;
  if (count === 0) return 'none';
  return count === ids.length ? 'all' : 'some';
}

/** '전체 선택'을 눌렀을 때: 보이는 줄이 모두 골라져 있으면 모두 풀고, 아니면(일부만이어도) 보이는 줄을 모두 고른다 */
export function toggleAllChecked(
  ids: readonly string[],
  checked: ReadonlySet<string>,
): Set<string> {
  return allCheckedState(ids, checked) === 'all' ? new Set() : new Set(ids);
}
