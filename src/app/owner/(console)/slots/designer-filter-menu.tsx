'use client';

// 디자이너 고르기(S-110, 12/2 nnoinn #694): [디자이너 전체 ▾] 버튼을 누르면 아래로 이름 목록이 펼쳐지고 그 안의 체크박스로 고른다.
// 이름이 많아져도 지저분하지 않게 옆으로 늘어놓지 않는다. 기본은 전체 선택이다.
// 한 시술 매물 ①, 시간대 매물 ②, 부분 마감(S-210)이 같이 쓴다. 켜고 끄는 규칙은 designer-filter.ts

import { ChevronDown } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';

import {
  designerSummary,
  isDesignerChecked,
  isLastChecked,
  toggleDesigner,
} from './designer-filter';

/**
 * 서비스에 디자이너 이름이 하나도 없으면 그리지 않는다.
 * picked가 빈 목록이면 [전체]다. note는 목록 아래 한 줄 안내(예: 이름이 빈 서비스는 늘 보여요)
 */
export function DesignerFilter({
  names,
  picked,
  onChange,
  note,
}: {
  names: readonly string[];
  picked: readonly string[];
  onChange: (picked: string[]) => void;
  note?: string;
}) {
  if (names.length === 0) return null;
  const all = picked.length === 0;
  const summary = designerSummary(names, picked);
  const locked = !all && names.some((name) => isLastChecked(names, picked, name));
  return (
    <div className="flex items-center gap-2 text-sm">
      <span className="font-medium">디자이너</span>
      <Popover>
        <PopoverTrigger asChild>
          <Button
            type="button"
            variant="outline"
            aria-label={`디자이너 고르기, 지금 ${summary}`}
            className="min-w-28 justify-between"
          >
            {summary}
            <ChevronDown className="size-4" aria-hidden />
          </Button>
        </PopoverTrigger>
        <PopoverContent className="w-60 p-2">
          <fieldset className="flex flex-col">
            <legend className="sr-only">디자이너 고르기</legend>
            <label className="flex items-center gap-2 rounded-md px-2 py-1.5 hover:bg-muted has-disabled:hover:bg-transparent">
              <input
                type="checkbox"
                checked={all}
                disabled={all}
                onChange={() => onChange([])}
                className="size-4 accent-primary"
              />
              전체
            </label>
            <div className="my-1 border-t" />
            {names.map((name) => (
              <label
                key={name}
                className="flex items-center gap-2 rounded-md px-2 py-1.5 hover:bg-muted has-disabled:hover:bg-transparent"
              >
                <input
                  type="checkbox"
                  checked={isDesignerChecked(picked, name)}
                  disabled={isLastChecked(names, picked, name)}
                  onChange={() => onChange(toggleDesigner(names, picked, name))}
                  className="size-4 accent-primary"
                />
                <span className="truncate">{name}</span>
              </label>
            ))}
          </fieldset>
          {locked || note ? (
            <div className="flex flex-col gap-0.5 px-2 pt-1.5 text-xs text-muted-foreground">
              {locked ? <p>한 명은 골라 둬야 해요.</p> : null}
              {note ? <p>{note}</p> : null}
            </div>
          ) : null}
        </PopoverContent>
      </Popover>
    </div>
  );
}
