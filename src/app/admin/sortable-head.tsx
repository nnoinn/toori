import Link from 'next/link';
import { ArrowDown, ArrowUp, ChevronsUpDown } from 'lucide-react';

import { cn } from '@/lib/utils';

import { type ListSort, nextSort, type SortRule, sortValue } from './list-sort';

/**
 * 눌러서 정렬하는 표 제목(#1075). 누르면 그 열로 정렬하고, 한 번 더 누르면 순서가 뒤집힌다.
 * 지금 정렬한 열에는 화살표(↑ 작은 것·이른 것부터, ↓ 큰 것·늦은 것부터)가 진하게 보이고, 화면 읽기 프로그램에는 aria-sort로 알린다.
 * className은 그 표의 제목 칸 모양이다. 여백까지 누를 수 있게 링크에 준다.
 * 쓰는 법: <SortableHead label="결제액" column="amount" rule={RULE} sort={sort} href={(sort) => listHref({ ...now, sort })} className={HEAD_CELL} />
 */
export function SortableHead<Column extends string>({
  label,
  column,
  rule,
  sort,
  href,
  className,
}: {
  label: string;
  column: NoInfer<Column>;
  rule: SortRule<Column>;
  /** 지금 정렬 */
  sort: ListSort<NoInfer<Column>>;
  /** 정렬(주소 값)을 바꾼 목록 주소. 1쪽부터 다시 보게 쪽은 넣지 않는다 */
  href: (sort: string) => string;
  className?: string;
}) {
  const active = sort.column === column;
  const Icon = !active ? ChevronsUpDown : sort.direction === 'asc' ? ArrowUp : ArrowDown;
  return (
    <th aria-sort={!active ? undefined : sort.direction === 'asc' ? 'ascending' : 'descending'}>
      {/* 표를 보던 자리에서 순서만 바뀌게 화면을 맨 위로 올리지 않는다 */}
      <Link
        href={href(sortValue(nextSort(rule, sort, column)))}
        scroll={false}
        className={cn(
          'flex items-center gap-1 whitespace-nowrap outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:ring-inset',
          active && 'text-foreground',
          className,
        )}
      >
        {label}
        <Icon aria-hidden className={cn('size-3.5 shrink-0', !active && 'opacity-50')} />
      </Link>
    </th>
  );
}
