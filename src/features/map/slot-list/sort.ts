// 매물 목록 정렬 (J4, C-205). 주소창 ?sort= 에 key로 둔다. 정렬은 DB에서 한다(#19 J4).

export const SLOT_SORTS = [
  { key: 'near', label: '거리순' },
  { key: 'discount', label: '할인율순' },
  // 시작이 빠른 순. 이름만 바꿨고(예전 '임박순', 12/19 회의) key는 이미 쓰는 주소(?sort=imminent)라 그대로 둔다
  { key: 'imminent', label: '빠른 시간순' },
  // 최근에 게시된 순(시간대는 그 시간대의 게시 시각)
  { key: 'newest', label: '최신순' },
  // 할인가가 싼 순(시간대는 가장 싼 서비스)
  { key: 'cheapest', label: '낮은 가격순' },
] as const;

export type SlotSort = (typeof SLOT_SORTS)[number]['key'];

/** 기본은 거리순(C-205) */
export const DEFAULT_SORT: SlotSort = 'near';

export const SORT_PARAM = 'sort';

export function parseSort(value: string | string[] | undefined): SlotSort {
  const raw = Array.isArray(value) ? value[0] : value;
  return SLOT_SORTS.some((sort) => sort.key === raw) ? (raw as SlotSort) : DEFAULT_SORT;
}

/** 정렬을 주소창 값으로. 기본값이면 주소를 짧게 두려고 지운다. 다른 값은 그대로 둔다 */
export function applySortToSearch(current: URLSearchParams, sort: SlotSort): URLSearchParams {
  const next = new URLSearchParams(current);
  if (sort === DEFAULT_SORT) next.delete(SORT_PARAM);
  else next.set(SORT_PARAM, sort);
  return next;
}
