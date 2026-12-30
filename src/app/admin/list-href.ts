// 운영자 목록의 주소 만들기(#1075). 어떤 값을 어떤 이름으로 적을지는 목록마다 정한다

/** 목록 주소. 없는 값(null, 빈 글자)은 주소에 넣지 않는다. 기본값도 넣지 않으려면 null로 준다 */
export function toListHref(path: string, values: Record<string, string | null | undefined>) {
  const params = new URLSearchParams();
  for (const [name, value] of Object.entries(values)) if (value) params.set(name, value);
  const search = params.toString();
  return search ? `${path}?${search}` : path;
}

/** 쪽의 주소 값. 1쪽은 적지 않는다 */
export function pageValue(page: number | undefined): string | null {
  return page && page > 1 ? String(page) : null;
}

/** 주소에 적힌 값. 거르기 줄(FilterForm)이 검색하거나 거르기를 바꿔도 지킬 값을 숨겨서 보낼 때 쓴다 */
export function valuesInHref(href: string): Record<string, string> {
  return Object.fromEntries(new URLSearchParams(href.split('?')[1]));
}
