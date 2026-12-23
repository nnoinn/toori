'use client';

// 회원 목록 표(A-102)에 체크 칸을 더한 것(A-109 ③, 12/15 nnoinn). 고른 사람에게 [알림 보내기]로 같은 알림을 한 번에 보낸다.
// 칸 내용(cells)은 서버에서 그려서 받는다. 전화번호 전체 같은 값이 화면 코드로 넘어오지 않게 하려는 것이다.
// 탈퇴한 회원은 알림을 받지 못하므로 체크 칸이 없다(checkable false).
// 목록은 번호 쪽으로 나뉜다. 고른 사람은 쪽을 넘겨도 남고, 머리 줄 체크 칸은 이 쪽만이 아니라 검색에 맞는 사람을 모두 고른다(12/23 nnoinn).
// 탭·검색어가 바뀌면 고른 것을 푼다: 쓰는 쪽에서 key를 다르게 준다(page.tsx)

import { useState, useTransition } from 'react';

import { AllRowsCheck, CHECKED_ROW_CLASS, CheckedBar, RowCheck } from '@/components/ui/row-checks';
import { DetailLink, SelectableRow, SelectableRows } from '@/components/ui/selectable-rows';
import { cn } from '@/lib/utils';
import { TARGET_AUDIENCE_LABELS, type TargetAudience } from '@/server/target-notify/rules';

import { pickAllUsers } from './pick-actions';
import { UserNotifyDialog } from './user-notify-dialog';
import { NO_PICKS, picksState, togglePick, type UserPicks } from './user-picks';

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
  pickable,
  query,
  minWidth,
}: {
  audience: TargetAudience;
  headers: readonly string[];
  /** 지금 쪽의 줄 */
  rows: UserTableRow[];
  /** 모든 쪽에서 고를 수 있는(탈퇴하지 않은) 사람 수 */
  pickable: number;
  /** 지금 검색어. 머리 줄 체크 칸이 같은 검색으로 모두 찾는다 */
  query: string;
  minWidth: string;
}) {
  const [picked, setPicked] = useState<UserPicks>(NO_PICKS);
  /** 머리 줄로 모두 골랐을 때의 사람 수. 화면을 연 뒤 가입·탈퇴가 있으면 pickable과 다를 수 있다 */
  const [everyone, setEveryone] = useState<number | null>(null);
  const [result, setResult] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const [picking, startPicking] = useTransition();
  const allState = picksState(picked.size, everyone ?? pickable);

  function clearPicks() {
    setPicked(NO_PICKS);
    setEveryone(null);
  }

  function toggleEveryone() {
    setFailed(false);
    if (allState === 'all') return clearPicks();
    startPicking(async () => {
      const found = await pickAllUsers(audience, query).catch(() => null);
      if (!found) return setFailed(true);
      setPicked(new Map(found.map((user) => [user.id, user.name])));
      setEveryone(found.length);
    });
  }

  return (
    <div className="flex flex-col gap-2">
      {result ? (
        <p role="status" className="text-sm font-medium">
          {result}
        </p>
      ) : null}
      {failed ? (
        <p role="alert" className="text-sm text-destructive">
          모두 고르지 못했어요. 다시 눌러 주세요
        </p>
      ) : null}
      <CheckedBar count={picked.size} unit="명" onClear={clearPicks}>
        <UserNotifyDialog
          audience={audience}
          users={Array.from(picked, ([id, name]) => ({ id, name }))}
          onSent={(text) => {
            setResult(text);
            clearPicks();
          }}
        />
      </CheckedBar>
      <div className="overflow-x-auto rounded-xl bg-card ring-1 ring-foreground/10">
        <table className={cn('w-full text-sm', minWidth)}>
          <thead className="text-left text-muted-foreground">
            <tr className="border-b">
              <th className={CHECK_CELL}>
                <AllRowsCheck
                  state={allState}
                  onToggle={toggleEveryone}
                  label={`${TARGET_AUDIENCE_LABELS[audience]} ${pickable.toLocaleString('ko-KR')}명 모두 고르기`}
                  disabled={picking || pickable === 0}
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
              const checked = row.checkable && picked.has(row.id);
              const cells = (
                <>
                  <td className={CHECK_CELL}>
                    {row.checkable ? (
                      <RowCheck
                        checked={checked}
                        onToggle={() => setPicked((prev) => togglePick(prev, row))}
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
    </div>
  );
}
