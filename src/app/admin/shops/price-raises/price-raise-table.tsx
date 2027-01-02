// 정가 확인 목록 표(A-113). 줄을 두 번 누르거나 Enter·[상세]를 누르면 샵 상세(/admin/shops/[shopId])가 열린다
// (회원 목록과 같은 공통 UI SelectableRow). 확인할 것이 남은 줄에만 [확인함]을 둔다.
// 줄마다 네이버 가격과 견줄 링크가 있다(#966). PC 기준

import { DetailLink, SelectableRow, SelectableRows } from '@/components/ui/selectable-rows';
import { cn } from '@/lib/utils';

import { toListSort } from '../../list-sort';
import { SortableHead } from '../../sortable-head';
import { NaverLinkButton } from '../naver-link-button';
import {
  PRICE_RAISE_SORT,
  type PriceRaiseParams,
  type PriceRaiseRowView,
  priceRaisesHref,
} from './format';
import { PriceRaiseCheck } from './price-raise-check';
import { NAME_CELL, TableBox } from '../../table-box';

const HEAD_CELL = 'px-4 py-3 font-medium';
const CELL = 'px-4 py-3 align-top';
const SUB = 'text-xs text-muted-foreground';

export function PriceRaiseTable({
  params,
  rows,
}: {
  params: PriceRaiseParams;
  rows: PriceRaiseRowView[];
}) {
  return (
    <TableBox>
      <table className="w-full min-w-[60rem] text-sm">
        <thead className="text-left text-muted-foreground">
          <tr className="border-b">
            <th className={HEAD_CELL}>샵 · 메뉴</th>
            <th className={HEAD_CELL}>정가</th>
            <SortableHead
              label="매물 올린 때"
              column="listed"
              rule={PRICE_RAISE_SORT}
              sort={toListSort(params.sort, PRICE_RAISE_SORT)}
              href={(sort) => priceRaisesHref({ ...params, sort, page: 1 })}
              className={HEAD_CELL}
            />
            <th className={HEAD_CELL}>할인가</th>
            <th className={HEAD_CELL}>확인</th>
            <th className={HEAD_CELL}>
              <span className="sr-only">할 일</span>
            </th>
          </tr>
        </thead>
        <SelectableRows>
          {rows.map((row) => (
            <SelectableRow
              key={row.menuId}
              id={row.menuId}
              href={`/admin/shops/${row.shopId}`}
              title="두 번 누르면 샵 상세"
            >
              <td className={cn(CELL, NAME_CELL)}>
                <div className="flex flex-col gap-0.5">
                  <span className="font-medium">{row.shopName}</span>
                  <span className="text-muted-foreground">{row.menuName}</span>
                </div>
              </td>
              <td className={cn(CELL, 'whitespace-nowrap')}>
                <div className="flex flex-col gap-0.5">
                  <span>{row.priceChange}</span>
                  <span className={SUB}>{row.raisedAt}에 바꿈</span>
                </div>
              </td>
              <td className={cn(CELL, 'whitespace-nowrap')}>
                <div className="flex flex-col gap-0.5">
                  <span>{row.listedAt}</span>
                  {row.listingCount ? <span className={SUB}>{row.listingCount}</span> : null}
                </div>
              </td>
              <td className={cn(CELL, 'whitespace-nowrap')}>
                <div className="flex flex-col gap-0.5">
                  <span>{row.sale}</span>
                  <span className={cn(SUB, row.notCheaper && 'font-medium text-destructive')}>
                    {row.realDiscount}
                  </span>
                </div>
              </td>
              <td className={CELL}>
                <div className="flex flex-col gap-0.5">
                  {row.needsCheck ? (
                    <span className="font-medium">
                      {row.lastCheck ? '매물을 더 올렸어요' : '확인 필요'}
                    </span>
                  ) : null}
                  {row.lastCheck ? (
                    <>
                      <span
                        title={row.lastCheck.title}
                        className={row.needsCheck ? SUB : undefined}
                      >
                        {row.needsCheck ? `지난 확인 ${row.lastCheck.text}` : row.lastCheck.text}
                      </span>
                      {row.lastCheck.memo ? (
                        <span className={cn(SUB, 'line-clamp-2')}>{row.lastCheck.memo}</span>
                      ) : null}
                    </>
                  ) : null}
                </div>
              </td>
              <td className={cn(CELL, 'text-right')}>
                <div className="flex justify-end gap-2">
                  <NaverLinkButton link={row.naver} shopName={row.shopName} />
                  {row.needsCheck ? (
                    <PriceRaiseCheck
                      menuId={row.menuId}
                      menuName={row.menuName}
                      shopName={row.shopName}
                      seenAt={row.seenAt}
                    />
                  ) : null}
                  <DetailLink
                    href={`/admin/shops/${row.shopId}`}
                    label={`${row.shopName} ${row.menuName} 샵 상세`}
                  />
                </div>
              </td>
            </SelectableRow>
          ))}
        </SelectableRows>
      </table>
    </TableBox>
  );
}
