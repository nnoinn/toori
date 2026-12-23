'use client';

// 여러 줄 고르기(12/15 nnoinn). 목록 줄마다 체크 칸, 머리 줄에 '전체 선택' 칸, 목록 위에 고른 수와 한 번에 할 일(CheckedBar)을 둔다.
// 쓰는 곳: 운영자 '활동이 줄어든 샵'(고른 샵에 알림, A-112). 다음에 쓸 곳: 운영자 회원 목록(A-109 ③), 원장님 매물 목록(S-206 ②)
// - 고른 것은 지금 보이는 줄로만 센다. 새로 읽어 사라진 줄은 저절로 빠진다(row-checks-rules.ts)
// - SelectableRow 줄 안에 둬도 된다. 체크 칸은 줄 안의 입력 칸이라, 두 번 눌러도 상세로 가지 않고 Enter도 상세를 열지 않는다.
//   체크는 칸을 누르거나 Space로 한다(브라우저 기본 체크 칸). 체크 칸을 눌러도 SelectableRow의 '한 줄 선택'(진한 색)은
//   옮기지 않고, 고른 줄은 쓰는 쪽에서 CHECKED_ROW_CLASS(연한 색)로 칠한다(지메일처럼 고른 줄이 모두 같은 색, 12/15)
// - 누르는 자리는 체크 칸 둘레까지 넓다(32px). 화면 읽기 프로그램은 label을 읽는다
// 쓰는 법:
//   const checks = useRowChecks(rows.map((row) => row.id));
//   <CheckedBar count={checks.checkedIds.length} unit="곳" onClear={checks.clear}>…고른 줄에 할 일 버튼…</CheckedBar>
//   <thead><tr><th><AllRowsCheck state={checks.allState} onToggle={checks.toggleAll} label="보이는 샵 모두 고르기" /></th>…</tr></thead>
//   <SelectableRow … className={checks.isChecked(row.id) ? CHECKED_ROW_CLASS : undefined}>
//     <td><RowCheck checked={checks.isChecked(row.id)} onToggle={() => checks.toggle(row.id)} label={`${row.name} 고르기`} /></td>…

import { useEffect, useRef, useState } from 'react';

import { cn } from '@/lib/utils';

import { Button } from './button';
import {
  type AllChecked,
  allCheckedState,
  checkedInOrder,
  toggleAllChecked,
  toggleChecked,
} from './row-checks-rules';

/** ids: 지금 보이는 줄 id(보이는 순서대로) */
export function useRowChecks(ids: readonly string[]) {
  const [checked, setChecked] = useState<ReadonlySet<string>>(() => new Set());
  return {
    /** 고른 줄 id(보이는 순서대로) */
    checkedIds: checkedInOrder(ids, checked),
    /** 머리 줄 '전체 선택' 칸의 모양 */
    allState: allCheckedState(ids, checked),
    isChecked: (id: string) => checked.has(id),
    toggle: (id: string) => setChecked((prev) => toggleChecked(prev, id)),
    toggleAll: () => setChecked((prev) => toggleAllChecked(ids, prev)),
    clear: () => setChecked(new Set()),
    /** 이 줄들만 고른다(예: 화면에 다 보이지 않는 사람까지 모두 고르기) */
    checkOnly: (next: readonly string[]) => setChecked(new Set(next)),
  };
}

/** 고른 줄의 배경. SelectableRow의 한 줄 선택(bg-primary/10)보다 연하다 */
export const CHECKED_ROW_CLASS = 'bg-primary/5';

/** 체크 칸을 누르거나 칸에 들어온 것이 줄(SelectableRow)의 한 줄 선택으로 번지지 않게 한다 */
function keepInCheck(event: React.SyntheticEvent) {
  event.stopPropagation();
}

/** 체크 칸 둘레를 누르는 자리로 넓힌다(label이라 줄의 두 번 누르기·Enter와 겹치지 않는다) */
const HIT_AREA =
  'inline-flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-md hover:bg-muted has-disabled:cursor-not-allowed has-disabled:opacity-50 has-focus-visible:ring-2 has-focus-visible:ring-ring/50';
const CHECKBOX = 'size-4 cursor-pointer accent-primary outline-none disabled:cursor-not-allowed';

/** 줄 하나의 체크 칸. label은 화면 읽기 프로그램이 읽는 이름(예: "샘플 헤어 고르기") */
export function RowCheck({
  checked,
  onToggle,
  label,
  disabled = false,
  className,
}: {
  checked: boolean;
  onToggle: () => void;
  label: string;
  /** 고를 수 없는 줄(예: 이미 처리 중) */
  disabled?: boolean;
  className?: string;
}) {
  return (
    <label className={cn(HIT_AREA, className)} onClick={keepInCheck} onFocus={keepInCheck}>
      <input
        type="checkbox"
        className={CHECKBOX}
        checked={checked}
        disabled={disabled}
        aria-label={label}
        onChange={onToggle}
      />
    </label>
  );
}

/** 머리 줄의 '전체 선택' 칸. 일부만 골랐으면 가운데 줄 모양이고, 누르면 보이는 줄을 모두 고른다(모두 골라져 있으면 모두 푼다) */
export function AllRowsCheck({
  state,
  onToggle,
  label,
  disabled = false,
  className,
}: {
  state: AllChecked;
  onToggle: () => void;
  /** 예: "보이는 샵 모두 고르기" */
  label: string;
  disabled?: boolean;
  className?: string;
}) {
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    // 가운데 줄 모양은 속성이 아니라 DOM 값으로만 바꿀 수 있다
    if (ref.current) ref.current.indeterminate = state === 'some';
  }, [state]);
  return (
    <label className={cn(HIT_AREA, className)}>
      <input
        ref={ref}
        type="checkbox"
        className={CHECKBOX}
        checked={state === 'all'}
        disabled={disabled}
        aria-label={label}
        onChange={onToggle}
      />
    </label>
  );
}

/**
 * 목록 위 막대: 고른 수와 고른 줄에 할 일(children), [선택 풀기]. 고른 것이 없으면 할 일 대신 쓰는 법을 보여 준다.
 * unit은 세는 말(곳·개·명)
 */
export function CheckedBar({
  count,
  unit,
  onClear,
  children,
  className,
}: {
  count: number;
  unit: string;
  onClear: () => void;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <div
      role="toolbar"
      aria-label="고른 줄에 할 일"
      className={cn(
        'flex min-h-11 flex-wrap items-center gap-2 rounded-lg bg-muted/60 px-3 py-1.5 text-sm',
        className,
      )}
    >
      <span aria-live="polite" className={count > 0 ? 'font-medium' : 'text-muted-foreground'}>
        {count > 0
          ? `${count.toLocaleString('ko-KR')}${unit} 골랐어요`
          : '체크 칸으로 고르면 한 번에 처리할 수 있어요'}
      </span>
      {count > 0 ? (
        <div className="ml-auto flex flex-wrap items-center gap-2">
          {children}
          <Button variant="ghost" size="sm" onClick={onClear}>
            선택 풀기
          </Button>
        </div>
      ) : null}
    </div>
  );
}
