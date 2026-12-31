'use client';

import { useId, useRef, useState } from 'react';
import { Check, X } from 'lucide-react';

import { Input } from '@/components/ui/input';
import { cn } from '@/lib/utils';
import { type TargetAudience, targetRegionText } from '@/server/target-notify/rules';

import { findRegionOptions, type RegionOption } from './region-search';

const people = (count: number) => `${count.toLocaleString('ko-KR')}명`;

/**
 * 알림 받을 지역 고르기(#1075 ⑥). 칸을 누르면 모든 지역이 나오고, 이름을 적으면 맞는 지역만 남는다(#1183 리뷰).
 * 여러 곳을 고를 수 있고, 고른 지역은 아래에 모이고 하나씩 뺄 수 있다.
 * 사람이 있는 지역만 나온다(options, queries.ts). 목록은 자르지 않고 그 안에서 밀어 본다.
 * 목록은 아래 내용을 밀지 않고 위에 겹쳐 띄운다. 밀면 다른 버튼을 누르는 순간 목록이 닫히며 버튼이 움직여 눌리지 않는다
 */
export function RegionPicker({
  audience,
  options,
  chosen,
  onToggle,
}: {
  audience: TargetAudience;
  options: readonly RegionOption[];
  /** 고른 지역 코드. 고른 순서대로 보여 준다 */
  chosen: readonly string[];
  onToggle: (code: string) => void;
}) {
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const hintId = useId();
  const found = findRegionOptions(options, query);
  // 고르는 사이에 그 지역의 사람이 없어졌어도 고른 표시는 남긴다(보이지 않는 조건으로 보내지 않게)
  const picked = chosen.map(
    (code) =>
      options.find((option) => option.code === code) ?? {
        code,
        name: targetRegionText([code]),
        count: 0,
      },
  );

  const close = () => {
    setOpen(false);
    setQuery('');
  };

  return (
    <fieldset className="flex flex-col gap-2">
      <legend className="mb-2 text-sm font-medium">
        지역 {audience === 'customer' ? '(관심 동네)' : '(샵 지역)'}
      </legend>
      {options.length > 0 ? (
        <div
          className="relative max-w-sm"
          onBlur={(event) => {
            if (!event.currentTarget.contains(event.relatedTarget)) close();
          }}
          onKeyDown={(event) => {
            if (event.key !== 'Escape' || !open) return;
            inputRef.current?.focus();
            close();
          }}
        >
          <Input
            ref={inputRef}
            aria-label="지역 검색"
            aria-describedby={hintId}
            value={query}
            onFocus={() => setOpen(true)}
            onClick={() => setOpen(true)}
            onChange={(event) => {
              setQuery(event.target.value);
              setOpen(true);
            }}
            placeholder="예: 안산"
            autoComplete="off"
          />
          {open ? (
            <div
              // 목록을 눌러도 입력 칸을 떠나지 않는다. 사파리는 버튼을 눌러도 초점을 주지 않아서, 떠나면 누르기 전에 목록이 닫힌다
              onMouseDown={(event) => event.preventDefault()}
              className="absolute inset-x-0 top-full z-10 mt-1 max-h-56 overflow-y-auto rounded-lg border bg-popover py-1 shadow-md"
            >
              {found.length > 0 ? (
                <ul aria-label="찾은 지역">
                  {found.map((option) => {
                    const on = chosen.includes(option.code);
                    return (
                      <li key={option.code}>
                        <button
                          type="button"
                          aria-pressed={on}
                          onClick={() => onToggle(option.code)}
                          className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm hover:bg-muted"
                        >
                          <Check
                            aria-hidden
                            className={cn('size-4 shrink-0 text-primary', !on && 'invisible')}
                          />
                          <span className={cn('flex-1', on && 'font-medium')}>{option.name}</span>
                          <span className="text-muted-foreground">{people(option.count)}</span>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              ) : (
                <p role="status" className="px-3 py-2 text-sm text-muted-foreground">
                  맞는 지역이 없어요. 받을 사람이 있는 지역만 나와요.
                </p>
              )}
            </div>
          ) : null}
        </div>
      ) : (
        <p className="text-sm text-muted-foreground">고를 수 있는 지역이 없어요.</p>
      )}
      {picked.length > 0 ? (
        <ul aria-label="고른 지역" className="flex flex-wrap gap-2">
          {picked.map((option) => (
            <li
              key={option.code}
              className="flex items-center gap-1 rounded-full bg-primary py-1 pr-1.5 pl-3 text-sm text-primary-foreground"
            >
              {option.name} {people(option.count)}
              <button
                type="button"
                aria-label={`${option.name} 빼기`}
                onClick={() => onToggle(option.code)}
                className="rounded-full p-0.5 hover:bg-primary-foreground/20"
              >
                <X aria-hidden className="size-3.5" />
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      <p id={hintId} className="text-xs text-muted-foreground">
        칸을 눌러 고르거나 이름을 적어 찾아요. 여러 곳을 고를 수 있고, 고르지 않으면 모든
        지역이에요.
        {audience === 'customer'
          ? ' 고르면 관심 동네가 없는 고객은 받지 않아요.'
          : ' 입점 승인된 샵의 원장님만 받아요.'}
      </p>
    </fieldset>
  );
}
