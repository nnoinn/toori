'use client';

import { useId, useRef, useState, type ReactNode } from 'react';
import { ChevronRight } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { PriceInput } from '@/components/ui/price-input';
import { MIN_DISCOUNT_OPTIONS } from '@/features/map/filters';
import {
  isPriceRangeReversed,
  PRICE_RANGE_NOTE,
  PRICE_RANGE_REVERSED,
} from '@/features/map/price-range';
import { RegionBrowser } from '@/features/map/region-browser';
import { FEATURED_REGIONS, findRegion, regionFullName } from '@/features/map/regions';
import { SHOP_CATEGORIES, TIME_FILTER_RANGES } from '@/server/policy';

import {
  ALERT_CONDITION_EMPTY_NOTE,
  ALERT_CONDITION_PREVIEW_PREFIX,
  alertConditionTags,
  isEmptyAlertCondition,
  normalizeAlertCondition,
  WEEKDAY_DISPLAY_ORDER,
  weekdayName,
  type AlertConditionValues,
} from './alert-condition-rules';

function toggle<T>(list: readonly T[], item: T): T[] {
  return list.includes(item) ? list.filter((value) => value !== item) : [...list, item];
}

/** 고르기 단추. 고른 것은 채운 단추다. PC는 요일 8개가 한 줄에 들어가게 홈 필터 창의 단추보다 작다 */
function Chip({
  selected,
  disabled,
  onClick,
  children,
}: {
  selected: boolean;
  disabled: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <Button
      type="button"
      variant={selected ? 'default' : 'outline'}
      // 폰: 누르는 칸 40px
      className="h-8 rounded-full px-3 text-[13px] max-md:h-10 max-md:px-4 max-md:text-sm"
      aria-pressed={selected}
      disabled={disabled}
      onClick={onClick}
    >
      {children}
    </Button>
  );
}

/** 칸 하나(요일·시간대 등). 제목이 단추 묶음의 이름이 된다 */
function Field({ title, hint, children }: { title: string; hint?: string; children: ReactNode }) {
  const id = useId();
  return (
    <div className="flex flex-col gap-2">
      <h4 className="text-sm font-semibold">
        <span id={id}>{title}</span>
        {hint ? <span className="ml-1.5 font-normal text-muted-foreground">{hint}</span> : null}
      </h4>
      <div className="flex flex-wrap items-center gap-2" role="group" aria-labelledby={id}>
        {children}
      </div>
    </div>
  );
}

/**
 * 조건 고르기 칸(C-604). [조건 더하기]·[고치기]를 누르면 창을 띄우지 않고 목록 안에서 펼친다(12/5 정찬형).
 * 칸마다 '상관없음'이 있고, 모두 '상관없음'이면 저장할 수 없다(#750 Q2). 요일·시간대는 여러 개, 나머지는 하나를 고른다.
 * 가격은 최저가·최고가를 직접 적는다(12/19 회의, #932). 최저가가 최고가보다 크면 다 적은 뒤(칸을 떠나거나 저장을 누를 때) 알리고 저장하지 않는다.
 * 저장은 부르는 쪽(onSave)이 서버 함수로 한다. 다른 조건을 열면 key를 바꿔 처음 값에서 다시 시작한다
 */
export function AlertConditionEditor({
  title,
  initial,
  pending,
  error,
  onSave,
  onCancel,
}: {
  title: string;
  initial: AlertConditionValues;
  pending: boolean;
  /** 저장하지 못했을 때 서버가 준 문구 */
  error: string | null;
  onSave: (values: AlertConditionValues) => void;
  onCancel: () => void;
}) {
  const titleId = useId();
  const [values, setValues] = useState(initial);
  /** 다른 동네(전국 시·도 → 시·군·구)를 펼쳤는지 */
  const [browsing, setBrowsing] = useState(false);
  const [priceWrong, setPriceWrong] = useState(false);
  const minPriceRef = useRef<HTMLInputElement>(null);
  const priceNoteId = useId();
  const empty = isEmptyAlertCondition(values);
  const tags = alertConditionTags(values);
  const priceOf = (v: AlertConditionValues) => ({ min: v.minSalePrice, max: v.maxSalePrice });
  const reversed = isPriceRangeReversed(priceOf(values));
  const set = (patch: Partial<AlertConditionValues>) => {
    const next = { ...values, ...patch };
    setValues(next);
    // 바르게 고치면 알림을 바로 지운다
    if (!isPriceRangeReversed(priceOf(next))) setPriceWrong(false);
  };

  function save() {
    if (reversed) {
      setPriceWrong(true);
      minPriceRef.current?.focus();
      return;
    }
    onSave(normalizeAlertCondition(values));
  }

  const priceField = {
    className: 'w-32',
    disabled: pending,
    onBlur: () => setPriceWrong(reversed),
    'aria-invalid': priceWrong,
    'aria-describedby': priceNoteId,
  };

  // 맨 위 두 동네(상록구·단원구) 말고 다른 동네를 골랐으면 그 동네 단추를 더 보여 준다
  const otherRegionCode =
    values.sigunguCode && !FEATURED_REGIONS.some((region) => region.code === values.sigunguCode)
      ? values.sigunguCode
      : null;
  const otherRegion = otherRegionCode ? findRegion(otherRegionCode) : undefined;

  return (
    <section
      className="flex flex-col gap-5 rounded-2xl border border-primary/50 bg-card p-4"
      aria-labelledby={titleId}
    >
      <h3 id={titleId} className="font-semibold">
        {title}
      </h3>
      <Field title="요일" hint="여러 개">
        <Chip
          selected={values.weekdays.length === 0}
          disabled={pending}
          onClick={() => set({ weekdays: [] })}
        >
          상관없음
        </Chip>
        {WEEKDAY_DISPLAY_ORDER.map((day) => (
          <Chip
            key={day}
            selected={values.weekdays.includes(day)}
            disabled={pending}
            onClick={() => set({ weekdays: toggle(values.weekdays, day) })}
          >
            {weekdayName(day)}
          </Chip>
        ))}
      </Field>
      <Field title="시간대" hint="여러 개">
        <Chip
          selected={values.timeRanges.length === 0}
          disabled={pending}
          onClick={() => set({ timeRanges: [] })}
        >
          상관없음
        </Chip>
        {TIME_FILTER_RANGES.map((range) => (
          <Chip
            key={range.key}
            selected={values.timeRanges.includes(range.key)}
            disabled={pending}
            onClick={() => set({ timeRanges: toggle(values.timeRanges, range.key) })}
          >
            {range.label}
          </Chip>
        ))}
      </Field>
      <Field title="가격" hint="할인된 판매가">
        <Chip
          selected={values.minSalePrice === null && values.maxSalePrice === null}
          disabled={pending}
          onClick={() => set({ minSalePrice: null, maxSalePrice: null })}
        >
          상관없음
        </Chip>
        {/* 비운 쪽은 제한이 없고, 둘 다 비우면 '상관없음'이다 */}
        <span className="flex items-center gap-2">
          <PriceInput
            {...priceField}
            ref={minPriceRef}
            aria-label="최저가"
            placeholder="최저가"
            value={values.minSalePrice}
            onValueChange={(minSalePrice) => set({ minSalePrice })}
          />
          <span aria-hidden className="text-muted-foreground">
            ~
          </span>
          <PriceInput
            {...priceField}
            aria-label="최고가"
            placeholder="최고가"
            value={values.maxSalePrice}
            onValueChange={(maxSalePrice) => set({ maxSalePrice })}
          />
        </span>
        {/* 안내와 오류가 같은 자리를 쓴다. 칸을 떠날 때 줄이 생기면 아래 [저장하기]가 밀려 누르던 것이 빗나간다 */}
        {priceWrong ? (
          <p
            key="wrong"
            id={priceNoteId}
            role="alert"
            className="basis-full text-sm text-destructive"
          >
            {PRICE_RANGE_REVERSED}
          </p>
        ) : (
          <p key="note" id={priceNoteId} className="basis-full text-sm text-muted-foreground">
            {PRICE_RANGE_NOTE}
          </p>
        )}
      </Field>
      <Field title="동네">
        <Chip
          selected={values.sigunguCode === null}
          disabled={pending}
          onClick={() => set({ sigunguCode: null })}
        >
          상관없음
        </Chip>
        {FEATURED_REGIONS.map((region) => (
          <Chip
            key={region.code}
            selected={values.sigunguCode === region.code}
            disabled={pending}
            onClick={() => set({ sigunguCode: region.code })}
          >
            {regionFullName(region)}
          </Chip>
        ))}
        {otherRegionCode ? (
          <Chip selected disabled={pending} onClick={() => setBrowsing(true)}>
            {otherRegion ? regionFullName(otherRegion) : otherRegionCode}
          </Chip>
        ) : null}
        <Button
          type="button"
          variant="ghost"
          className="h-8 gap-0.5 rounded-full px-3 text-[13px] max-md:h-10 max-md:text-sm"
          aria-expanded={browsing}
          disabled={pending}
          onClick={() => setBrowsing((open) => !open)}
        >
          {browsing ? '닫기' : '다른 동네'}
          <ChevronRight className="size-4" aria-hidden />
        </Button>
      </Field>
      {browsing ? (
        <div className="rounded-xl border p-3">
          <RegionBrowser
            selectedCodes={values.sigunguCode ? [values.sigunguCode] : []}
            disabled={pending}
            onPick={(region) => {
              set({ sigunguCode: region.code });
              setBrowsing(false);
            }}
          />
        </div>
      ) : null}
      <Field title="업종">
        <Chip
          selected={values.category === null}
          disabled={pending}
          onClick={() => set({ category: null })}
        >
          상관없음
        </Chip>
        {SHOP_CATEGORIES.map((category) => (
          <Chip
            key={category.key}
            selected={values.category === category.key}
            disabled={pending}
            onClick={() => set({ category: category.key })}
          >
            {category.label}
          </Chip>
        ))}
      </Field>
      <Field title="할인율">
        <Chip
          selected={values.minDiscountRate === null}
          disabled={pending}
          onClick={() => set({ minDiscountRate: null })}
        >
          상관없음
        </Chip>
        {MIN_DISCOUNT_OPTIONS.map((option) => (
          <Chip
            key={option.rate}
            selected={values.minDiscountRate === option.rate}
            disabled={pending}
            onClick={() => set({ minDiscountRate: option.rate })}
          >
            {option.label}
          </Chip>
        ))}
      </Field>
      <div className="flex flex-col gap-2 border-t pt-4">
        {empty ? (
          <p className="text-sm text-muted-foreground">{ALERT_CONDITION_EMPTY_NOTE}</p>
        ) : (
          // 적은 것이 뒤집힌 가격뿐이면 보여 줄 조건이 없다. 가격을 치는 동안 아래 단추가 오르내리지 않게 한 줄 자리는 남긴다
          <p className="min-h-5 text-sm">
            {tags.length > 0 ? (
              <>
                <span className="text-muted-foreground">{ALERT_CONDITION_PREVIEW_PREFIX} · </span>
                {tags.join(' · ')}
              </>
            ) : null}
          </p>
        )}
        {error ? (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        ) : null}
        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" disabled={pending} onClick={onCancel}>
            취소
          </Button>
          <Button type="button" disabled={empty || pending} onClick={save}>
            {pending ? '저장하는 중…' : '저장하기'}
          </Button>
        </div>
      </div>
    </section>
  );
}
