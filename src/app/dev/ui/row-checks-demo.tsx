'use client';

// 공통 UI 미리보기의 여러 줄 고르기(row-checks) 예시. 가짜 줄 세 개로 체크 칸·전체 선택·고른 수 막대를 보여 준다.
// 실제로 쓰는 곳: 운영자 '활동이 줄어든 샵'(src/app/admin/shops/inactive/inactive-shop-table.tsx)

import { useState } from 'react';

import { Button } from '@/components/ui/button';
import {
  AllRowsCheck,
  CHECKED_ROW_CLASS,
  CheckedBar,
  RowCheck,
  useRowChecks,
} from '@/components/ui/row-checks';
import { SelectableRow, SelectableRows } from '@/components/ui/selectable-rows';

const ROWS = [
  { id: 'demo-1', name: '견본 헤어' },
  { id: 'demo-2', name: '견본 네일' },
  { id: 'demo-3', name: '견본 래쉬' },
];

export function RowChecksDemo() {
  const checks = useRowChecks(ROWS.map((row) => row.id));
  const [done, setDone] = useState<string | null>(null);
  return (
    <div className="flex flex-col gap-2">
      <CheckedBar count={checks.checkedIds.length} unit="곳" onClear={checks.clear}>
        <Button
          size="sm"
          onClick={() => {
            setDone(`${checks.checkedIds.length}곳에 할 일을 했어요(예시)`);
            checks.clear();
          }}
        >
          고른 샵에 할 일
        </Button>
      </CheckedBar>
      {done ? (
        <p role="status" className="text-sm">
          {done}
        </p>
      ) : null}
      <table className="w-full text-sm">
        <thead className="text-left text-muted-foreground">
          <tr className="border-b">
            <th className="w-12 py-1.5 pl-3">
              <AllRowsCheck
                state={checks.allState}
                onToggle={checks.toggleAll}
                label="보이는 샵 모두 고르기"
              />
            </th>
            <th className="px-4 py-3 font-medium">샵</th>
          </tr>
        </thead>
        <SelectableRows>
          {ROWS.map((row) => (
            <SelectableRow
              key={row.id}
              id={row.id}
              className={checks.isChecked(row.id) ? CHECKED_ROW_CLASS : undefined}
            >
              <td className="w-12 py-1.5 pl-3 align-top">
                <RowCheck
                  checked={checks.isChecked(row.id)}
                  onToggle={() => checks.toggle(row.id)}
                  label={`${row.name} 고르기`}
                />
              </td>
              <td className="px-4 py-3 align-top">{row.name}</td>
            </SelectableRow>
          ))}
        </SelectableRows>
      </table>
    </div>
  );
}
