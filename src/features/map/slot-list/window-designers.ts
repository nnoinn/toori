// 시간대 카드의 디자이너 이름(S-110, 11/29 공지 🟡 "A 외 1명"). 카드는 메뉴 이름 옆에 "· 디자이너 지수 외 1명"으로 보인다(MenuName).

/** "지수", "지수 외 1명". 이름이 없으면 null(카드에 보이지 않는다) */
export function windowDesignerText(designerNames: readonly string[]): string | null {
  const [first, ...rest] = designerNames;
  if (!first) return null;
  return rest.length > 0 ? `${first} 외 ${rest.length}명` : first;
}
