import Link from 'next/link';

import { Button, buttonVariants } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { NativeSelect } from '@/components/ui/native-select';
import { findRegion, regionFullName } from '@/features/map/regions';
import { cn } from '@/lib/utils';

import type { RegionChoice } from './filter-condition';
import type { DateRange } from './list-filter';

/**
 * 운영자 목록의 거르기 줄(#1075). 칸을 골라 [보기]를 누르면 고른 조건에 모두 맞는 줄만 1쪽부터 본다.
 * id를 검색 칸(SearchField의 formId)에도 주면 검색어와 조건을 한 번에 보낸다. 적던 검색어가 [보기]를 눌러도 사라지지 않는다.
 * hidden은 그대로 지킬 탭·상태·정렬이고, clearHref는 이 줄의 조건만 지운 주소다(고른 조건이 없으면 null)
 */
export function FilterForm({
  id,
  action,
  hidden,
  clearHref,
  children,
}: {
  id: string;
  action: string;
  hidden: Record<string, string>;
  clearHref: string | null;
  children: React.ReactNode;
}) {
  return (
    <form id={id} action={action} className="flex flex-wrap items-end gap-2">
      {Object.entries(hidden).map(([name, value]) => (
        <input key={name} type="hidden" name={name} value={value} />
      ))}
      {children}
      <Button type="submit" variant="outline">
        보기
      </Button>
      {clearHref ? (
        <Link href={clearHref} className={buttonVariants({ variant: 'ghost' })}>
          거르기 지우기
        </Link>
      ) : null}
    </form>
  );
}

/** 칸 이름과 칸 */
export function FilterField({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="flex flex-col gap-1 text-sm text-muted-foreground">
      <span>{label}</span>
      {children}
    </label>
  );
}

// 고른 값은 진하게, 고르지 않은 칸은 흐리게 보인다(칸 이름의 색을 물려받는다).
// 칸은 고른 값을 처음 값으로만 받는다. [거르기 지우기]처럼 주소만 바뀔 때도 칸이 따라 바뀌게 key를 준다

/** 고르기 칸 하나. 처음 칸(빈 값)은 거르지 않는다는 뜻이다 */
export function SelectField({
  label,
  name,
  value,
  children,
}: {
  label: string;
  name: string;
  value: string;
  children: React.ReactNode;
}) {
  return (
    <FilterField label={label}>
      <NativeSelect
        key={value}
        name={name}
        defaultValue={value}
        className={cn(value && 'text-foreground')}
      >
        {children}
      </NativeSelect>
    </FilterField>
  );
}

/** 기간의 시작일(from)과 끝일(to). 한쪽만 골라도 된다 */
export function DateRangeFields({
  range,
  startLabel,
  endLabel,
}: {
  range: DateRange;
  startLabel: string;
  endLabel: string;
}) {
  const fields = [
    { name: 'from', label: startLabel, value: range.from ?? '' },
    { name: 'to', label: endLabel, value: range.to ?? '' },
  ];
  return fields.map(({ name, label, value }) => (
    <FilterField key={name} label={label}>
      <Input
        key={value}
        type="date"
        name={name}
        defaultValue={value}
        className={cn('w-40', value && 'text-foreground')}
      />
    </FilterField>
  ));
}

/** 지역(시·군·구, 주소 ?region=). 샵이 있는 곳만 보여 주고, 주소로 연 다른 지역은 그 지역도 넣는다 */
export function RegionField({
  regions,
  value,
}: {
  regions: readonly RegionChoice[];
  value: string | null;
}) {
  const opened = value && !regions.some(({ code }) => code === value) ? findRegion(value) : null;
  return (
    <SelectField label="지역" name="region" value={value ?? ''}>
      <option value="">모든 지역</option>
      {regions.map(({ code, name }) => (
        <option key={code} value={code}>
          {name}
        </option>
      ))}
      {opened ? <option value={opened.code}>{regionFullName(opened)}</option> : null}
    </SelectField>
  );
}
