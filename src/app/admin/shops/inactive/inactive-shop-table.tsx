'use client';

// 활동이 줄어든 샵 목록 표(A-112). 줄을 두 번 누르거나 Enter·[상세]를 누르면 샵 상세(/admin/shops/[shopId])가 열린다
// (회원 목록과 같은 공통 UI SelectableRow). 줄마다 체크 칸과 머리 줄 '전체 선택'으로 샵을 골라 [선택한 샵에 알림 보내기]로
// 한 번에 보낸다(12/15 nnoinn, 공통 UI row-checks). 줄마다 [알림 보내기]·[연락함]은 그대로 있다. PC 기준

import { useState } from 'react';

import {
  AllRowsCheck,
  CHECKED_ROW_CLASS,
  CheckedBar,
  RowCheck,
  useRowChecks,
} from '@/components/ui/row-checks';
import { DetailLink, SelectableRow, SelectableRows } from '@/components/ui/selectable-rows';
import { cn } from '@/lib/utils';

import type { InactiveShopRowView } from './format';
import { InactiveShopAction, InactiveShopBulkNotice } from './inactive-shop-actions';

const HEAD_CELL = 'px-4 py-3 font-medium';
const CELL = 'px-4 py-3 align-top';
/** 체크 칸 칸: 칸(32px)의 가운데가 옆 칸 첫 줄 글자 가운데와 맞게 위아래를 줄인다 */
const CHECK_CELL = 'w-12 py-1.5 pr-0 pl-3 align-top';

/** 한꺼번에 보낸 결과 문구 */
function sentText({ sent, failed }: { sent: number; failed: number }): string {
  const done = sent > 0 ? `${sent}곳에 알림을 보냈어요.` : '알림을 보내지 못했어요.';
  return failed > 0
    ? `${done} ${failed}곳은 보내지 못했어요. 승인이 풀렸거나 원장님이 탈퇴했는지 확인해 주세요.`
    : done;
}

export function InactiveShopTable({ rows }: { rows: InactiveShopRowView[] }) {
  const checks = useRowChecks(rows.map((row) => row.shopId));
  const [result, setResult] = useState<string | null>(null);
  const checked = new Set(checks.checkedIds);
  const checkedRows = rows.filter((row) => checked.has(row.shopId));

  return (
    <div className="flex flex-col gap-2">
      {result ? (
        <p role="status" className="text-sm font-medium">
          {result}
        </p>
      ) : null}
      <CheckedBar count={checkedRows.length} unit="곳" onClear={checks.clear}>
        <InactiveShopBulkNotice
          shops={checkedRows}
          onSent={(summary) => {
            setResult(sentText(summary));
            checks.clear();
          }}
        />
      </CheckedBar>
      <div className="overflow-x-auto rounded-xl bg-card ring-1 ring-foreground/10">
        <table className="w-full min-w-[60rem] text-sm">
          <thead className="text-left text-muted-foreground">
            <tr className="border-b">
              <th className={CHECK_CELL}>
                <AllRowsCheck
                  state={checks.allState}
                  onToggle={checks.toggleAll}
                  label="보이는 샵 모두 고르기"
                />
              </th>
              <th className={HEAD_CELL}>샵</th>
              <th className={HEAD_CELL}>업종</th>
              <th className={HEAD_CELL}>지역</th>
              <th className={HEAD_CELL}>마지막 매물</th>
              <th className={HEAD_CELL}>마지막 알림</th>
              <th className={HEAD_CELL}>마지막 연락</th>
              <th className={HEAD_CELL}>
                <span className="sr-only">할 일</span>
              </th>
            </tr>
          </thead>
          <SelectableRows>
            {rows.map((row) => (
              <SelectableRow
                key={row.shopId}
                id={row.shopId}
                href={`/admin/shops/${row.shopId}`}
                title="두 번 누르면 샵 상세"
                className={checked.has(row.shopId) ? CHECKED_ROW_CLASS : undefined}
              >
                <td className={CHECK_CELL}>
                  <RowCheck
                    checked={checked.has(row.shopId)}
                    onToggle={() => checks.toggle(row.shopId)}
                    label={`${row.name} 고르기`}
                  />
                </td>
                <td className={cn(CELL, 'font-medium')}>{row.name}</td>
                <td className={CELL}>{row.category}</td>
                <td className={CELL}>{row.sigungu}</td>
                <td className={cn(CELL, 'whitespace-nowrap')}>{row.lastSlot}</td>
                <td className={cn(CELL, 'whitespace-nowrap')}>
                  {row.lastNotice ? (
                    <span title={row.lastNotice.title}>{row.lastNotice.text}</span>
                  ) : (
                    <span className="text-muted-foreground">-</span>
                  )}
                </td>
                <td className={CELL}>
                  {row.lastContact ? (
                    <div className="flex flex-col gap-0.5">
                      <span title={row.lastContact.title}>{row.lastContact.text}</span>
                      {row.lastContact.memo ? (
                        <span className="line-clamp-2 text-xs text-muted-foreground">
                          {row.lastContact.memo}
                        </span>
                      ) : null}
                    </div>
                  ) : (
                    <span className="text-muted-foreground">-</span>
                  )}
                </td>
                <td className={cn(CELL, 'text-right')}>
                  <div className="flex justify-end gap-2">
                    <InactiveShopAction kind="notice" shopId={row.shopId} shopName={row.name} />
                    <InactiveShopAction kind="contact" shopId={row.shopId} shopName={row.name} />
                    <DetailLink href={`/admin/shops/${row.shopId}`} label={`${row.name} 상세`} />
                  </div>
                </td>
              </SelectableRow>
            ))}
          </SelectableRows>
        </table>
      </div>
    </div>
  );
}
