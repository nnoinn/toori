'use client';

import Link from 'next/link';
import { usePathname, useSearchParams } from 'next/navigation';

import { buttonVariants } from '@/components/ui/button';

import { applyFiltersToSearch, EMPTY_FILTERS } from './filters';

/** 필터 때문에 매물이 없을 때 빈 화면에 두는 [필터 초기화]. 동네·정렬·검색어는 그대로 둔다 */
export function ClearFiltersLink() {
  const pathname = usePathname();
  const search = useSearchParams();
  const query = applyFiltersToSearch(new URLSearchParams(search), EMPTY_FILTERS).toString();
  return (
    <Link
      href={query ? `${pathname}?${query}` : pathname}
      replace
      scroll={false}
      className={buttonVariants({ size: 'sm', className: 'max-md:h-10' })}
    >
      필터 초기화
    </Link>
  );
}
