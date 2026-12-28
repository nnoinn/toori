'use client';

import { useContext, useId, useRef, useState, type RefObject } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { SlidersHorizontal } from 'lucide-react';
import { cn } from 'cn';

import { Button } from '@/components/ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { PriceInput } from '@/components/ui/price-input';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from '@/components/ui/sheet';
import { serviceTypesOf, SHOP_CATEGORIES, TIME_FILTER_RANGES } from '@/server/policy';

import {
  applyFiltersToSearch,
  countActiveFilters,
  EMPTY_FILTERS,
  MIN_DISCOUNT_OPTIONS,
  selectCategory,
  selectMinDiscount,
  setPriceRange,
  toggleService,
  toggleTime,
  type HomeFilters,
} from './filters';
import {
  isPriceRangeReversed,
  PRICE_RANGE_NOTE,
  PRICE_RANGE_REVERSED,
  type PriceRange,
} from './price-range';
import { REGION_PARAM } from './region-link';
import { type CountInput, MapFilterContext, useFilteredCount } from './use-filtered-count';
import { useIsDesktop } from './use-is-desktop';

function Chip({
  selected,
  onClick,
  children,
}: {
  selected: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <Button
      type="button"
      variant={selected ? 'default' : 'outline'}
      // 폰: 누르는 칸 40px(PC는 36px 그대로)
      className="h-9 rounded-full px-4 max-md:h-10"
      aria-pressed={selected}
      onClick={onClick}
    >
      {children}
    </Button>
  );
}

function FilterSection({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="flex flex-col gap-2">
      <h3 className="text-sm font-semibold">{title}</h3>
      {children}
    </section>
  );
}

/**
 * 최저가 ~ 최고가 직접 적기(C-206, 12/19 회의). 비워 둔 쪽은 제한이 없다.
 * 아래 한 줄은 안내와 오류가 같은 자리를 쓴다. 칸을 떠날 때 줄이 늘면 아래 버튼이 밀려 누르던 것이 빗나간다
 */
function PriceFields({
  price,
  wrong,
  onChange,
  onLeave,
  minRef,
}: {
  price: PriceRange;
  /** 최저가가 최고가보다 크다고 알려 줄지 */
  wrong: boolean;
  onChange: (price: PriceRange) => void;
  /** 칸을 떠났을 때(다 적었을 때) */
  onLeave: () => void;
  minRef: RefObject<HTMLInputElement | null>;
}) {
  const noteId = useId();
  const field = {
    placeholder: '제한 없음',
    className: 'min-w-0 flex-1',
    onBlur: onLeave,
    'aria-invalid': wrong,
    'aria-describedby': noteId,
  };
  return (
    <>
      <div className="flex items-center gap-2" role="group" aria-label="가격">
        <PriceInput
          {...field}
          ref={minRef}
          aria-label="최저가"
          value={price.min}
          onValueChange={(min) => onChange({ ...price, min })}
        />
        <span aria-hidden className="text-muted-foreground">
          ~
        </span>
        <PriceInput
          {...field}
          aria-label="최고가"
          value={price.max}
          onValueChange={(max) => onChange({ ...price, max })}
        />
      </div>
      {wrong ? (
        <p key="wrong" id={noteId} role="alert" className="text-sm text-destructive">
          {PRICE_RANGE_REVERSED}
        </p>
      ) : (
        <p key="note" id={noteId} className="text-sm text-muted-foreground">
          {PRICE_RANGE_NOTE}
        </p>
      )}
    </>
  );
}

/** 필터 선택지. PC 펼침 창과 폰 시트가 같이 쓴다 */
function FilterOptions({
  draft,
  setDraft,
  priceWrong,
  onPriceLeave,
  minPriceRef,
}: {
  draft: HomeFilters;
  setDraft: (next: HomeFilters) => void;
  priceWrong: boolean;
  onPriceLeave: () => void;
  minPriceRef: RefObject<HTMLInputElement | null>;
}) {
  return (
    <div className="flex flex-col gap-6">
      <FilterSection title="업종">
        <div className="flex flex-wrap gap-2">
          <Chip
            selected={draft.category === null}
            onClick={() => setDraft(selectCategory(draft, null))}
          >
            전체
          </Chip>
          {SHOP_CATEGORIES.map((category) => (
            <Chip
              key={category.key}
              selected={draft.category === category.key}
              onClick={() => setDraft(selectCategory(draft, category.key))}
            >
              {category.label}
            </Chip>
          ))}
        </div>
      </FilterSection>

      <FilterSection title="서비스 종류">
        {draft.category ? (
          <div className="flex flex-wrap gap-2">
            {serviceTypesOf(draft.category).map((type) => (
              <Chip
                key={type.key}
                selected={draft.services.includes(type.key)}
                onClick={() => setDraft(toggleService(draft, type.key))}
              >
                {type.label}
              </Chip>
            ))}
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">
            업종을 고르면 서비스 종류를 고를 수 있어요.
          </p>
        )}
      </FilterSection>

      <FilterSection title="가격 (할인가)">
        <PriceFields
          price={draft.price}
          wrong={priceWrong}
          onChange={(price) => setDraft(setPriceRange(draft, price))}
          onLeave={onPriceLeave}
          minRef={minPriceRef}
        />
      </FilterSection>

      <FilterSection title="시간대">
        <div className="flex flex-wrap gap-2">
          {TIME_FILTER_RANGES.map((range) => (
            <Chip
              key={range.key}
              selected={draft.times.includes(range.key)}
              onClick={() => setDraft(toggleTime(draft, range.key))}
            >
              {range.label}
            </Chip>
          ))}
        </div>
      </FilterSection>

      <FilterSection title="할인율">
        <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="최소 할인율">
          <Chip
            selected={draft.minDiscount === null}
            onClick={() => setDraft(selectMinDiscount(draft, null))}
          >
            전체
          </Chip>
          {MIN_DISCOUNT_OPTIONS.map((option) => (
            <Chip
              key={option.rate}
              selected={draft.minDiscount === option.rate}
              onClick={() => setDraft(selectMinDiscount(draft, option.rate))}
            >
              {option.label}
            </Chip>
          ))}
        </div>
      </FilterSection>
    </div>
  );
}

/**
 * 홈 위쪽 필터 버튼과 필터 창 (J5, C-206). 고른 값은 주소창에 저장한다.
 * PC(md 이상)는 버튼 아래로 펼쳐지는 창, 폰은 아래에서 올라오는 시트(10/25, #95 리뷰).
 * 고르는 동안 맞는 매물 수를 세어 [매물 N개 보기]로 보여 준다(12/19 회의)
 */
export function FilterSheet({
  filters,
  region = null,
}: {
  filters: HomeFilters;
  /** 매물 수를 셀 동네(시·군·구 코드). 매물 목록만 넘긴다. 지도는 보이는 영역(MapFilterContext)으로 센다 */
  region?: string | null;
}) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const map = useContext(MapFilterContext);
  const isDesktop = useIsDesktop();
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<HomeFilters>(filters);
  // 틀린 가격은 다 적은 뒤(칸을 떠나거나 버튼을 눌렀을 때) 알리고, 바르게 고치면 바로 지운다
  const [priceWrong, setPriceWrong] = useState(false);
  const minPriceRef = useRef<HTMLInputElement>(null);
  const activeCount = countActiveFilters(filters);
  const reversed = isPriceRangeReversed(draft.price);
  const count = useFilteredCount(countInput());

  /** 지금 고른 필터로 셀 조건. 닫혀 있거나 가격이 틀렸거나 범위를 모르면 세지 않는다 */
  function countInput(): CountInput | null {
    if (!open || reversed) return null;
    const search = applyFiltersToSearch(new URLSearchParams(searchParams), draft);
    if (map) return map.bounds && { bounds: map.bounds, search: search.toString() };
    if (!region) return null;
    // 목록 화면이 이미 정한 동네를 그대로 넘긴다(내 위치면 서버가 동네를 다시 찾지 않게)
    search.set(REGION_PARAM, region);
    return { bounds: null, search: search.toString() };
  }

  function changeDraft(next: HomeFilters) {
    setDraft(next);
    if (!isPriceRangeReversed(next.price)) setPriceWrong(false);
  }

  function handleOpenChange(next: boolean) {
    // 열 때마다 지금 적용된 값에서 시작한다
    if (next) changeDraft(filters);
    setOpen(next);
  }

  function apply() {
    if (reversed) {
      setPriceWrong(true);
      minPriceRef.current?.focus();
      return;
    }
    const search = applyFiltersToSearch(new URLSearchParams(window.location.search), draft);
    const query = search.toString();
    // 지금 화면 주소는 그대로 두고 주소 뒤 값만 바꾼다
    const path = window.location.pathname;
    router.replace(query ? `${path}?${query}` : path, { scroll: false });
    map?.onApply();
    setOpen(false);
  }

  // PC 버튼과 폰 버튼을 둘 다 그려 두고 폭에 맞는 하나만 보인다. 서버는 폭을 몰라서(useIsDesktop) 하나만 그려 두면
  // 화면이 동작하기 시작할 때 PC 버튼이 새 것으로 바뀌고, 막 연 화면에서 그 순간에 누른 것이 사라진다(12/28 점검)
  const trigger = (className: string) => (
    <Button type="button" variant="ghost" size="lg" className={cn('gap-1 px-2', className)}>
      <SlidersHorizontal aria-hidden />
      필터
      {activeCount > 0 ? (
        <span className="ml-0.5 rounded-full bg-primary px-1.5 text-xs text-primary-foreground">
          {activeCount}
        </span>
      ) : null}
    </Button>
  );

  const options = (
    <FilterOptions
      draft={draft}
      setDraft={changeDraft}
      priceWrong={priceWrong}
      onPriceLeave={() => setPriceWrong(reversed)}
      minPriceRef={minPriceRef}
    />
  );

  const actions = (
    <>
      <Button
        type="button"
        variant="outline"
        size="lg"
        className="h-12 flex-1"
        onClick={() => changeDraft(EMPTY_FILTERS)}
      >
        초기화
      </Button>
      <Button type="submit" size="lg" className="h-12 flex-[2]">
        {count === null ? '매물 보기' : `매물 ${count}개 보기`}
      </Button>
    </>
  );

  /** 창의 내용을 감싸는 양식. 가격을 적고 Enter를 눌러도 적용된다. 상자는 없어서(contents) 배치는 그대로다 */
  const form = (children: React.ReactNode) => (
    <form
      className="contents"
      onSubmit={(event) => {
        event.preventDefault();
        apply();
      }}
    >
      {children}
    </form>
  );

  return (
    <>
      <Popover open={open && isDesktop} onOpenChange={handleOpenChange}>
        <PopoverTrigger asChild>{trigger('max-md:hidden')}</PopoverTrigger>
        <PopoverContent
          aria-label="필터"
          // 높이는 버튼 아래에 실제로 남은 만큼까지만. 공지 띠가 떠 있으면 버튼이 그만큼 아래에 있어서,
          // 화면 높이로만 정하면 맨 아래 [매물 N개 보기]가 화면 밖으로 잘린다(12/28 점검)
          className="flex max-h-[min(calc(100dvh-8rem),calc(var(--radix-popover-content-available-height)-0.5rem))] w-[440px] flex-col"
        >
          {form(
            <>
              <div className="flex flex-col gap-1 px-5 pt-4 pb-3">
                <h2 className="font-semibold">필터</h2>
                <p className="text-sm text-muted-foreground">고른 조건의 매물만 보여 드려요.</p>
              </div>
              <div className="overflow-y-auto px-5 pb-4">{options}</div>
              <div className="flex gap-2 border-t px-5 py-3">{actions}</div>
            </>,
          )}
        </PopoverContent>
      </Popover>
      <Sheet open={open && !isDesktop} onOpenChange={handleOpenChange}>
        <SheetTrigger asChild>{trigger('h-10 md:hidden')}</SheetTrigger>
        <SheetContent
          side="bottom"
          className="mx-auto max-h-[85dvh] max-w-[480px] rounded-t-2xl pb-[env(safe-area-inset-bottom)]"
        >
          {form(
            <>
              <SheetHeader>
                <SheetTitle>필터</SheetTitle>
                <SheetDescription>고른 조건의 매물만 보여 드려요.</SheetDescription>
              </SheetHeader>
              <div className="overflow-y-auto px-4">{options}</div>
              <SheetFooter className="flex-row gap-2">{actions}</SheetFooter>
            </>,
          )}
        </SheetContent>
      </Sheet>
    </>
  );
}
