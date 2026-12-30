'use client';

import Link from 'next/link';

import { buttonVariants } from '@/components/ui/button';

import { applyFiltersToSearch, EMPTY_FILTERS } from './filters';
import { useListSearch } from './list-search';

/** 필터 때문에 매물이 없을 때 빈 화면에 두는 [필터 초기화]. 동네·정렬·검색어는 그대로 둔다 */
export function ClearFiltersLink() {
  const { search, hrefOf, change } = useListSearch();
  const next = applyFiltersToSearch(new URLSearchParams(search), EMPTY_FILTERS);
  return (
    <Link
      href={hrefOf(next)}
      onNavigate={(event) => {
        event.preventDefault();
        change(next);
      }}
      className={buttonVariants({ size: 'sm', className: 'max-md:h-10' })}
    >
      필터 초기화
    </Link>
  );
}
