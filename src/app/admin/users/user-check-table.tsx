'use client';

// 회원 목록 표(A-102)에 체크 칸을 더한 것(A-109 ③, 12/15 nnoinn). 고른 사람에게 [알림 보내기]로 같은 알림을 한 번에 보낸다.
// 칸 내용(cells)은 서버에서 그려서 받는다. 전화번호 전체 같은 값이 화면 코드로 넘어오지 않게 하려는 것이다.
// 탈퇴한 회원은 알림을 받지 못하므로 체크 칸이 없다(checkable false).
// 줄이 많아 다 보이지 않으면 [나머지까지 모두 고르기]로 검색에 맞는 사람을 모두 고른다(12/23 nnoinn, 고르는 수에 제한 없음).
// 탭·검색어가 바뀌면 고른 것을 푼다: 쓰는 쪽에서 key를 다르게 준다(page.tsx)

import { useState, useTransition } from 'react';

import { Button } from '@/components/ui/button';
import {
  AllRowsCheck,
  CHECKED_ROW_CLASS,
  CheckedBar,
  RowCheck,
  useRowChecks,
} from '@/components/ui/row-checks';
import { DetailLink, SelectableRow, SelectableRows } from '@/components/ui/selectable-rows';
import { cn } from '@/lib/utils';
import { TARGET_AUDIENCE_LABELS, type TargetAudience } from '@/server/target-notify/rules';

import { ADMIN_LIST_LIMIT } from '../lookup';
import { pickAllUsers } from './pick-actions';
import type { UserPick } from './queries';
import { UserNotifyDialog } from './user-notify-dialog';

export type UserTableRow = {
  /** 고객이면 customers.id, 원장님이면 owners.id */
  id: string;
  name: string;
  /** 상세 화면. 없으면(샵이 없는 원장님) [상세]가 없고 두 번 눌러도 열리지 않는다 */
  href: string | null;
  checkable: boolean;
  /** 체크 칸과 [상세] 사이의 칸들(<td>) */
  cells: React.ReactNode;
};

const HEAD_CELL = 'px-3 py-3 font-medium';
const CHECK_CELL = 'w-12 py-1.5 pr-0 pl-3';

export function UserCheckTable({
  audience,
  headers,
  rows,
  hasMore,
  query,
  minWidth,
}: {
  audience: TargetAudience;
  headers: readonly string[];
  rows: UserTableRow[];
  /** 다 보여 주지 못한 사람이 더 있는지 */
  hasMore: boolean;
  /** 지금 검색어. [나머지까지 모두 고르기]가 같은 검색으로 모두 찾는다 */
  query: string;
  minWidth: string;
}) {
  /** [나머지까지 모두 고르기]로 찾은 사람 모두. 누르지 않았으면 null(보이는 줄만 고른다) */
  const [everyone, setEveryone] = useState<UserPick[] | null>(null);
  const people = everyone ?? rows.filter((row) => row.checkable);
  const checks = useRowChecks(people.map((person) => person.id));
  const [result, setResult] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const [picking, startPicking] = useTransition();
  const checkedUsers = people
    .filter((person) => checks.isChecked(person.id))
    .map(({ id, name }) => ({ id, name }));

  function clearChecks() {
    checks.clear();
    setEveryone(null);
  }

  function pickEveryone() {
    setFailed(false);
    startPicking(async () => {
      const found = await pickAllUsers(audience, query).catch(() => null);
      if (!found) return setFailed(true);
      setEveryone(found);
      checks.checkOnly(found.map((person) => person.id));
    });
  }

  return (
    <div className="flex flex-col gap-2">
      {result ? (
        <p role="status" className="text-sm font-medium">
          {result}
        </p>
      ) : null}
      <CheckedBar count={checkedUsers.length} unit="명" onClear={clearChecks}>
        <UserNotifyDialog
          audience={audience}
          users={checkedUsers}
          onSent={(text) => {
            setResult(text);
            clearChecks();
          }}
        />
      </CheckedBar>
      <div className="overflow-x-auto rounded-xl bg-card ring-1 ring-foreground/10">
        <table className={cn('w-full text-sm', minWidth)}>
          <thead className="text-left text-muted-foreground">
            <tr className="border-b">
              <th className={CHECK_CELL}>
                <AllRowsCheck
                  state={checks.allState}
                  onToggle={checks.toggleAll}
                  label={`보이는 ${TARGET_AUDIENCE_LABELS[audience]} 모두 고르기`}
                  disabled={people.length === 0}
                />
              </th>
              {headers.map((header) => (
                <th key={header} className={HEAD_CELL}>
                  {header}
                </th>
              ))}
              <th className={HEAD_CELL}>
                <span className="sr-only">상세</span>
              </th>
            </tr>
          </thead>
          <SelectableRows>
            {rows.map((row) => {
              const checked = row.checkable && checks.isChecked(row.id);
              const cells = (
                <>
                  <td className={CHECK_CELL}>
                    {row.checkable ? (
                      <RowCheck
                        checked={checked}
                        onToggle={() => checks.toggle(row.id)}
                        label={`${row.name} 고르기`}
                      />
                    ) : null}
                  </td>
                  {row.cells}
                  <td className="px-3 py-3 text-right">
                    {row.href ? <DetailLink href={row.href} label={`${row.name} 상세`} /> : null}
                  </td>
                </>
              );
              const className = checked ? CHECKED_ROW_CLASS : undefined;
              return row.href ? (
                <SelectableRow key={row.id} id={row.id} href={row.href} className={className}>
                  {cells}
                </SelectableRow>
              ) : (
                <tr key={row.id} className={cn('border-b last:border-0', className)}>
                  {cells}
                </tr>
              );
            })}
          </SelectableRows>
        </table>
      </div>
      {hasMore ? (
        <div className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
          {ADMIN_LIST_LIMIT}명까지만 보여 드려요. 검색으로 좁혀 주세요.
          <Button size="sm" variant="outline" onClick={pickEveryone} disabled={picking}>
            나머지까지 모두 고르기
          </Button>
          {failed ? (
            <span role="alert" className="text-destructive">
              고르지 못했어요. 다시 눌러 주세요
            </span>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
