// 운영자 목록의 표 제목 정렬(#1075). 표 제목을 누르면 그 열로 정렬하고, 한 번 더 누르면 순서가 뒤집힌다.
// 주소 ?sort= 값은 '열_순서'다. 예: 'amount_desc'(결제액이 큰 것부터). 목록마다 정렬할 수 있는 열을 SortRule로 적는다

export type SortDirection = 'asc' | 'desc';
export type ListSort<Column extends string = string> = { column: Column; direction: SortDirection };

export type SortRule<Column extends string = string> = {
  /** 정렬할 수 있는 열과 처음 눌렀을 때의 순서. 이름은 가나다부터(asc), 시각과 금액은 최근 것·큰 것부터(desc)가 편하다 */
  columns: Readonly<Record<Column, SortDirection>>;
  /** 정렬을 고르지 않았을 때 */
  initial: ListSort<NoInfer<Column>>;
};

/** 정렬 → 주소 값 */
export function sortValue(sort: ListSort): string {
  return `${sort.column}_${sort.direction}`;
}

/** 주소 값 → 정렬. 이 목록에 없는 열이나 모르는 값이면 처음 정렬 */
export function toListSort<Column extends string>(
  value: string | undefined,
  rule: SortRule<Column>,
): ListSort<Column> {
  const sorts = (Object.keys(rule.columns) as Column[]).flatMap((column) => [
    { column, direction: 'asc' as const },
    { column, direction: 'desc' as const },
  ]);
  return sorts.find((sort) => sortValue(sort) === value) ?? rule.initial;
}

/** 표 제목을 눌렀을 때의 정렬. 지금 정렬한 열이면 순서를 뒤집고, 다른 열이면 그 열의 처음 순서 */
export function nextSort<Column extends string>(
  rule: SortRule<Column>,
  current: ListSort<Column>,
  column: Column,
): ListSort<Column> {
  if (current.column !== column) return { column, direction: rule.columns[column] };
  return { column, direction: current.direction === 'asc' ? 'desc' : 'asc' };
}
