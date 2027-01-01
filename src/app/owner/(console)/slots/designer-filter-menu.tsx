'use client';

// 디자이너 고르기(S-110, 12/2 nnoinn #694): [디자이너 전체 ▾] 버튼을 누르면 아래로 이름 목록이 펼쳐지고 그 안의 체크박스로 고른다.
// 이름이 많아져도 지저분하지 않게 옆으로 늘어놓지 않는다. 기본은 전체 선택이고, 매물 등록에서는 [전체]를 풀 수 있다(12/21 회의).
// 한 시술 매물 ①, 시간대 매물 ②, 부분 마감(S-210)이 같이 쓴다. 켜고 끄는 규칙은 designer-filter.ts

import { ChevronDown } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';

import {
  type DesignerPick,
  designerSummary,
  isDesignerChecked,
  isLastChecked,
  toggleDesigner,
} from './designer-filter';

/**
 * 서비스에 디자이너 이름이 하나도 없으면 그리지 않는다.
 * keepOne이면 한 명은 늘 체크해 둔다(부분 마감). note는 목록 아래 한 줄 안내(DESIGNER_FILTER_NOTE)
 */
export function DesignerFilter({
  names,
  picked,
  onChange,
  keepOne = false,
  note,
}: {
  names: readonly string[];
  picked: DesignerPick;
  onChange: (picked: DesignerPick) => void;
  keepOne?: boolean;
  note?: string;
}) {
  if (names.length === 0) return null;
  const all = picked === null;
  const summary = designerSummary(names, picked);
  const isLocked = (name: string) => keepOne && isLastChecked(names, picked, name);
  const locked = !all && names.some(isLocked);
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
        {/* 디자이너가 많으면 목록이 화면보다 길어져 '전체'가 화면 밖으로 나간다. 화면에 남은 높이까지만 펴고 안에서 스크롤한다 */}
        <PopoverContent
          collisionPadding={8}
          className="max-h-(--radix-popover-content-available-height) w-60 overflow-y-auto p-2"
        >
          {/* fieldset은 내용만큼 넓어져서, min-w-0이 없으면 긴 이름이 줄지 않고 칸 밖으로 나간다 */}
          <fieldset className="flex min-w-0 flex-col">
            <legend className="sr-only">디자이너 고르기</legend>
            <label className="flex items-center gap-2 rounded-md px-2 py-1.5 hover:bg-muted has-disabled:hover:bg-transparent">
              <input
                type="checkbox"
                checked={all}
                disabled={all && keepOne}
                onChange={() => onChange(all ? [] : null)}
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
                  disabled={isLocked(name)}
                  onChange={() => onChange(toggleDesigner(names, picked, name, keepOne))}
                  className="size-4 shrink-0 accent-primary"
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

/** 아무도 고르지 않아 디자이너가 있는 서비스가 모두 숨었을 때 서비스 목록 자리에 두는 안내(12/21 회의) */
export function PickDesignerHint({ picked }: { picked: DesignerPick }) {
  if (picked === null || picked.length > 0) return null;
  return (
    <p className="col-span-full rounded-lg bg-muted p-3 text-sm text-muted-foreground">
      디자이너를 골라 주세요. 고른 디자이너의 서비스가 여기에 보여요.
    </p>
  );
}
