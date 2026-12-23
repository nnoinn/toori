'use client';

import { useRouter } from 'next/navigation';
import { X } from 'lucide-react';
import { cn } from 'cn';

import { SHOP_CATEGORIES, type ShopCategory } from '@/server/policy';

import {
  applyFiltersToSearch,
  type HomeFilters,
  QUICK_MIN_DISCOUNT,
  selectCategory,
  setPriceRange,
  toggleQuickDiscount,
} from './filters';
import { ANY_PRICE, priceRangeLabel } from './price-range';

/**
 * 매물 목록 위 빠른 고르기 칩(11/18 정찬형, 지도 앱의 "음식점·카페" 칩처럼). [필터]를 열지 않고
 * 업종(전체·미용실·네일·속눈썹)과 "30% 이상"을 바로 고른다. 고른 값은 [필터]와 같은 주소창 값이라 서로 이어진다.
 * [필터]에서 가격을 적었으면 "2만~5만 원"처럼 보여 주고, 누르면 가격만 지운다(C-206, 12/19 회의)
 */
export function QuickFilters({ filters }: { filters: HomeFilters }) {
  const router = useRouter();
  const price = priceRangeLabel(filters.price);

  function apply(next: HomeFilters) {
    const query = applyFiltersToSearch(
      new URLSearchParams(window.location.search),
      next,
    ).toString();
    const path = window.location.pathname;
    router.replace(query ? `${path}?${query}` : path, { scroll: false });
  }

  const categories: { key: ShopCategory | null; label: string }[] = [
    { key: null, label: '전체' },
    ...SHOP_CATEGORIES.map((category) => ({ key: category.key, label: category.label })),
  ];

  return (
    // 폰에서는 한 줄로 두고 옆으로 밀어 본다
    <div
      role="group"
      aria-label="빠른 고르기"
      className="flex [scrollbar-width:none] gap-2 overflow-x-auto px-4 md:flex-wrap md:px-0"
    >
      {categories.map((category) => (
        <Chip
          key={category.key ?? 'all'}
          selected={filters.category === category.key}
          onClick={() => apply(selectCategory(filters, category.key))}
        >
          {category.label}
        </Chip>
      ))}
      <Chip
        selected={filters.minDiscount === QUICK_MIN_DISCOUNT}
        onClick={() => apply(toggleQuickDiscount(filters))}
      >
        {QUICK_MIN_DISCOUNT}% 이상
      </Chip>
      {price ? (
        // 폰은 한 줄이라 끝에 두면 잘린다. 적은 가격이 바로 읽히게 맨 앞에 둔다
        <Chip
          selected
          className="max-md:order-first"
          onClick={() => apply(setPriceRange(filters, ANY_PRICE))}
        >
          <span className="flex items-center gap-1">
            {price}
            <X className="size-3.5" aria-hidden />
            <span className="sr-only">지우기</span>
          </span>
        </Chip>
      ) : null}
    </div>
  );
}

function Chip({
  selected,
  className,
  onClick,
  children,
}: {
  selected: boolean;
  className?: string;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      aria-pressed={selected}
      className={cn(
        'h-8 shrink-0 rounded-full border px-3 text-sm whitespace-nowrap transition-colors max-md:h-10',
        selected
          ? 'border-foreground bg-foreground font-semibold text-background'
          : 'bg-card text-foreground hover:bg-muted',
        className,
      )}
      onClick={onClick}
    >
      {children}
    </button>
  );
}
