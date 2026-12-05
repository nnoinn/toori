'use client';

// 메뉴 창의 추가 요금 옵션 칸(S-111 ①, #658). 줄마다 이름·금액·묶음 이름(선택)이고 [옵션 추가]·[삭제]로 줄을 더하고 뺀다.
// 검사는 menu-options.ts(화면과 서버가 같이 씀)가 하고, 여기는 입력칸 그대로를 부모(MenuDialog)에 넘기기만 한다.

import { ChevronDown, Plus, X } from 'lucide-react';

import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Input } from '@/components/ui/input';
import {
  EXTRA_OPTION_GROUP_MAX,
  EXTRA_OPTION_NAME_MAX,
  EXTRA_OPTIONS_PER_MENU,
} from '@/server/policy';

import { formatPriceInput } from './menu';
import { emptyOptionInput, type ExtraOptionInput, type ExtraOptionRowErrors } from './menu-options';

export function ExtraOptionsField({
  rows,
  rowErrors,
  error,
  onChange,
}: {
  rows: readonly ExtraOptionInput[];
  /** 줄마다 칸 오류(틀리지 않은 줄은 null) */
  rowErrors?: readonly (ExtraOptionRowErrors | null)[];
  /** 옵션 전체 오류(예: 줄 수 한도) */
  error?: string;
  onChange: (rows: ExtraOptionInput[]) => void;
}) {
  const full = rows.length >= EXTRA_OPTIONS_PER_MENU;
  // 이 메뉴에서 이미 적은 묶음 이름. 묶음은 한 메뉴 안에서만 뜻이 있어서 다른 메뉴의 이름은 넣지 않는다
  const groups = [...new Set(rows.map((row) => row.group.trim()).filter(Boolean))];

  function updateRow(index: number, patch: Partial<ExtraOptionInput>) {
    onChange(rows.map((row, at) => (at === index ? { ...row, ...patch } : row)));
  }

  return (
    <fieldset className="flex flex-col gap-3" aria-describedby="menu-extraOptions-help">
      <legend className="text-sm font-medium">추가 요금 옵션 (선택)</legend>
      <div
        id="menu-extraOptions-help"
        className="-mt-1 flex flex-col gap-1 text-sm text-muted-foreground"
      >
        <p>
          기장·숱처럼 조건에 따라 더 받는 요금을 적어요. 손님 화면에 이 서비스의 가격 아래에 보여요.
        </p>
        <p>
          샴푸비·기본 재료비·부가세처럼 모든 손님에게 받는 돈은 옵션이 아니라 정가에 넣어 주세요.
        </p>
        <p>같은 묶음 이름을 적은 줄은 손님이 그중 하나만 고를 수 있어요. 예: 기장</p>
      </div>

      {rows.length > 0 ? (
        <ol className="flex flex-col gap-3">
          {rows.map((row, index) => {
            const errors = rowErrors?.[index] ?? null;
            const otherGroups = groups.filter((group) => group !== row.group.trim());
            const errorId = `menu-option-${index}-error`;
            const messages = errors ? Object.values(errors) : [];
            return (
              <li key={row.id} className="flex flex-col gap-1.5">
                <div className="flex items-start gap-2">
                  <Input
                    aria-label={`옵션 ${index + 1} 이름`}
                    aria-invalid={Boolean(errors?.name)}
                    aria-describedby={messages.length > 0 ? errorId : undefined}
                    placeholder="예: 어깨 아래 기장"
                    maxLength={EXTRA_OPTION_NAME_MAX}
                    value={row.name}
                    onChange={(event) => updateRow(index, { name: event.target.value })}
                    className="flex-1"
                  />
                  <div className="relative w-32 shrink-0">
                    <span className="pointer-events-none absolute top-1/2 left-2.5 -translate-y-1/2 text-sm text-muted-foreground">
                      +
                    </span>
                    <Input
                      aria-label={`옵션 ${index + 1} 금액(원)`}
                      aria-invalid={Boolean(errors?.amount)}
                      aria-describedby={messages.length > 0 ? errorId : undefined}
                      inputMode="numeric"
                      placeholder="5,000"
                      value={row.amount}
                      onChange={(event) =>
                        updateRow(index, { amount: formatPriceInput(event.target.value) })
                      }
                      className="pr-7 pl-5 text-right"
                    />
                    <span className="pointer-events-none absolute top-1/2 right-2.5 -translate-y-1/2 text-sm text-muted-foreground">
                      원
                    </span>
                  </div>
                  {/* 묶음 이름: 직접 적거나, 오른쪽 화살표로 이 메뉴에 이미 적은 묶음을 펼쳐 고른다(12/4 nnoinn, #695).
                      줄마다 버튼 줄을 붙이면 묶음이 여러 개일 때 보기 불편해서 펼치는 목록으로 바꿨다 */}
                  <div className="relative w-32 shrink-0">
                    <Input
                      aria-label={`옵션 ${index + 1} 묶음 이름(선택)`}
                      aria-invalid={Boolean(errors?.group)}
                      aria-describedby={messages.length > 0 ? errorId : undefined}
                      placeholder="묶음(선택)"
                      maxLength={EXTRA_OPTION_GROUP_MAX}
                      value={row.group}
                      onChange={(event) => updateRow(index, { group: event.target.value })}
                      className="pr-8"
                    />
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon-sm"
                          aria-label={`옵션 ${index + 1} 이 메뉴의 묶음에서 고르기`}
                          title={
                            otherGroups.length === 0
                              ? '이 메뉴에 고를 묶음이 아직 없어요'
                              : undefined
                          }
                          disabled={otherGroups.length === 0}
                          className="absolute top-1/2 right-0.5 -translate-y-1/2"
                        >
                          <ChevronDown aria-hidden />
                        </Button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end">
                        {otherGroups.map((group) => (
                          <DropdownMenuItem
                            key={group}
                            onSelect={() => updateRow(index, { group })}
                          >
                            {group}
                          </DropdownMenuItem>
                        ))}
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </div>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    aria-label={`옵션 ${index + 1} 삭제`}
                    onClick={() => onChange(rows.filter((_, at) => at !== index))}
                  >
                    <X aria-hidden />
                  </Button>
                </div>
                {messages.length > 0 ? (
                  <p id={errorId} role="alert" className="text-sm text-destructive">
                    {messages.join(' · ')}
                  </p>
                ) : null}
              </li>
            );
          })}
        </ol>
      ) : null}

      {error ? (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      ) : null}

      <div className="flex items-center gap-3">
        <Button
          type="button"
          variant="outline"
          disabled={full}
          onClick={() => onChange([...rows, emptyOptionInput()])}
        >
          <Plus aria-hidden />
          옵션 추가
        </Button>
        <span className="text-sm text-muted-foreground">
          {full
            ? `옵션은 ${EXTRA_OPTIONS_PER_MENU}줄까지예요`
            : `${rows.length} / ${EXTRA_OPTIONS_PER_MENU}줄`}
        </span>
      </div>
    </fieldset>
  );
}
