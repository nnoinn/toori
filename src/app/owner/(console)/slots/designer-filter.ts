// 매물 등록의 디자이너 고르기(S-110). 한 시술 매물 ① 서비스 고르기, 시간대 매물 ② 서비스 고르기, 부분 마감(S-210)이 같이 쓴다.
// - 서비스에 디자이너 이름이 하나라도 있는 샵만 고르는 목록을 보여 준다. 이름이 없는 샵은 지금과 같다
// - 버튼을 누르면 아래로 이름 목록이 펼쳐지고 그 안의 체크박스로 고른다. 기본은 전체 선택이다(12/2 nnoinn, #694)
// - 고른 값(picked)이 null이면 [전체]다. 모든 이름을 체크하면 [전체]로 돌린다(나중에 메뉴 이름이 바뀌어도 전체는 전체다)
// - 매물 등록에서는 [전체]를 풀어 아무도 고르지 않을 수 있다(빈 목록, 12/21 회의). 그동안 디자이너가 있는 서비스는 보이지 않는다
// - 부분 마감에서는 마지막 한 명을 끌 수 없다(keepOne). 서버가 디자이너 빈 목록을 '모든 디자이너'로 받아서, 아무도 고르지 않은 채
//   넘어가면 샵 전체가 마감되기 때문이다
// - 이름이 빈 서비스는 누가 할지 몰라서 어느 디자이너를 골라도 보인다(12/2 nnoinn, #694). 다만 고른 디자이너에게 같은 이름의 서비스가
//   있으면 숨긴다(12/25 nnoinn, DESIGNER-17). 그 디자이너의 정가 대신 이름이 빈 서비스의 정가로 잘못 올리지 않게 하려는 것이다
// - 체크박스는 보이는 서비스만 거른다. 이미 고른 서비스는 다른 디자이너를 골라도 고른 채로 남는다(11/29)

type Named = { designerName: string | null };

/** 디자이너 고르기 목록 아래 한 줄 안내. 한 시술 매물과 시간대 매물이 같이 쓴다 */
export const DESIGNER_FILTER_NOTE =
  '디자이너를 정하지 않은 서비스도 보여요. 고른 디자이너에게 같은 이름의 서비스가 있으면 그 서비스만 보여요.';

/** 고른 디자이너 이름. null이면 [전체], 빈 목록이면 아무도 고르지 않은 것 */
export type DesignerPick = readonly string[] | null;

/** 체크박스에 보일 디자이너 이름. 서비스 순서대로 처음 나온 이름부터, 겹치지 않게. 이름이 없으면 빈 목록(체크박스를 그리지 않는다) */
export function designerChoices(menus: readonly Named[]): string[] {
  return [...new Set(menus.flatMap((menu) => (menu.designerName ? [menu.designerName] : [])))];
}

/** 메뉴에 있는 디자이너(id·이름)를 서비스 순서대로 한 번씩. 부분 마감(S-210)은 화면에 이름을 보이고 서버에 id를 보낸다 */
export function menuDesigners(
  menus: readonly (Named & { designerId: string | null })[],
): { id: string; name: string }[] {
  const found = new Map<string, string>();
  for (const { designerId, designerName } of menus) {
    if (designerId && designerName && !found.has(designerId)) found.set(designerId, designerName);
  }
  return [...found].map(([id, name]) => ({ id, name }));
}

/**
 * 부분 마감이 서버에 보낼 디자이너 id. [전체]면 빈 목록이고, 서버는 빈 목록을 '모든 디자이너'로 받는다.
 * 고른 이름이 하나라도 지금 목록에 없으면 null이다. 화면을 떠난 사이 이름을 바꾸거나 숨기면 고른 이름만 남는데,
 * 그대로 거르면 빈 목록이 되어 샵 전체가 마감된다(#1034 원-2). 부른 쪽은 디자이너를 다시 고르게 한다
 */
export function pickedDesignerIds(
  designers: readonly { id: string; name: string }[],
  picked: DesignerPick,
): string[] | null {
  if (picked === null) return [];
  const names = new Set(designers.map((item) => item.name));
  if (picked.length === 0 || picked.some((name) => !names.has(name))) return null;
  return designers.filter((item) => picked.includes(item.name)).map((item) => item.id);
}

/**
 * 고른 디자이너로 보이는 서비스를 거른다. 이름이 빈 서비스는 남기되, 고른 디자이너 중 한 명에게라도 같은 이름의 서비스가 있으면
 * 숨긴다. [전체]면 모두 보인다
 */
export function filterByDesigners<T extends Named & { name: string }>(
  menus: readonly T[],
  picked: DesignerPick,
): T[] {
  if (picked === null) return [...menus];
  const isPicked = (menu: T) => menu.designerName !== null && picked.includes(menu.designerName);
  const pickedServices = new Set(menus.filter(isPicked).map((menu) => menu.name));
  return menus.filter((menu) =>
    menu.designerName ? isPicked(menu) : !pickedServices.has(menu.name),
  );
}

/** 이 디자이너가 체크돼 있는지. [전체]면 모두 체크다 */
export function isDesignerChecked(picked: DesignerPick, name: string): boolean {
  return picked === null || picked.includes(name);
}

/** 체크된 디자이너가 이 이름 하나뿐인지. 부분 마감에서는 이때 끌 수 없다 */
export function isLastChecked(
  names: readonly string[],
  picked: DesignerPick,
  name: string,
): boolean {
  const checked = picked ?? names;
  return checked.length === 1 && checked[0] === name;
}

/**
 * 디자이너 하나를 켜거나 끈다. [전체]에서 끄면 나머지 이름만 체크된다. 모두 체크되면 [전체]로 돌린다. 결과는 목록 순서다.
 * 이름이 하나뿐이면 [전체]로 돌리지 않는다. [전체]와 달리 같은 이름의 '정하지 않음' 서비스를 숨겨야 한다(DESIGNER-17)
 * keepOne이면 체크된 것이 하나뿐일 때 끄지 않고 그대로 둔다(부분 마감)
 */
export function toggleDesigner(
  names: readonly string[],
  picked: DesignerPick,
  name: string,
  keepOne = false,
): DesignerPick {
  if (keepOne && isLastChecked(names, picked, name)) return picked;
  const checked = picked ?? names;
  const next = checked.includes(name)
    ? checked.filter((item) => item !== name)
    : [...checked, name];
  if (names.length > 1 && names.every((item) => next.includes(item))) return null;
  return names.filter((item) => next.includes(item));
}

/** 펼치는 목록 버튼에 보일 요약: 전체 / 선택 안 함 / 한 명이면 그 이름 / 여러 명이면 "지수 외 1명" */
export function designerSummary(names: readonly string[], picked: DesignerPick): string {
  if (picked === null) return '전체';
  const checked = names.filter((name) => picked.includes(name));
  if (checked.length === 0) return '선택 안 함';
  if (checked.length === 1) return checked[0];
  return `${checked[0]} 외 ${checked.length - 1}명`;
}

/**
 * 확인 단계에서 고른 서비스를 디자이너별로 묶는다(11/29). 처음 나온 디자이너 순서대로, 이름이 빈 서비스는 맨 뒤 한 묶음.
 * 이름이 하나도 없으면 null 이름 한 묶음이다(부른 쪽이 묶음 제목 없이 그린다)
 */
export function groupByDesigner<T extends Named>(
  items: readonly T[],
): { designerName: string | null; items: T[] }[] {
  const groups = designerChoices(items).map((designerName) => ({
    designerName: designerName as string | null,
    items: items.filter((item) => item.designerName === designerName),
  }));
  const unnamed = items.filter((item) => !item.designerName);
  return unnamed.length > 0 ? [...groups, { designerName: null, items: unnamed }] : groups;
}
