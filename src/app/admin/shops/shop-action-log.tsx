// 운영자 샵 상세의 '샵 작업 기록' 칸(S-415, MEMBER-19). 원장님·매니저·디자이너가 한 일을 최근 것부터 한 쪽씩 보여 준다.
// 기록은 고치거나 지울 수 없어서 보기만 한다. 운영자가 한 일은 아래 '심사 기록'에 있다

import Link from 'next/link';

import { Pagination } from '@/components/ui/pagination';
import { formatKst } from '@/lib/time';
import { cn } from '@/lib/utils';

import type { PageResult } from '../lookup';
import {
  labelShopAction,
  labelShopActorRole,
  relistedFromHref,
  shopActionTargetHref,
} from './shop-action-format';
import type { ShopActionRow } from './shop-action-queries';
import { NAME_CELL, PERSON_CELL, TableBox } from '../table-box';

const HEADS = ['언제', '누가', '한 일', '대상', '내용'];

export function ShopActionLog({
  result,
  href,
}: {
  result: PageResult<ShopActionRow>;
  /** 그 쪽을 여는 주소 */
  href: (page: number) => string;
}) {
  if (result.total === 0) {
    return <p className="text-sm text-muted-foreground">아직 남은 작업 기록이 없어요</p>;
  }
  return (
    <div className="flex flex-col gap-4 text-sm">
      <TableBox plain>
        <table aria-label="샵 작업 기록" className="w-full min-w-[40rem]">
          <thead className="text-left text-muted-foreground">
            <tr className="border-b">
              {HEADS.map((head) => (
                <th key={head} className="px-2 py-2 font-medium">
                  {head}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {result.rows.map((row) => (
              <tr key={row.id} className="border-b last:border-0">
                <td className="px-2 py-2 whitespace-nowrap text-muted-foreground">
                  {formatKst(row.createdAt)}
                </td>
                <td className={cn('px-2 py-2', PERSON_CELL)}>
                  {row.actorName}{' '}
                  <span className="text-muted-foreground">{labelShopActorRole(row.actorRole)}</span>
                </td>
                <td className="px-2 py-2 font-medium">{labelShopAction(row.action)}</td>
                <td className={cn('px-2 py-2', NAME_CELL)}>
                  <Target row={row} />
                </td>
                <td className={cn('px-2 py-2', NAME_CELL)}>
                  <Detail row={row} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </TableBox>
      <Pagination page={result.page} pageCount={result.pageCount} href={href} />
    </div>
  );
}

function Target({ row }: { row: ShopActionRow }) {
  if (!row.targetText) return '-';
  const href = shopActionTargetHref(row.targetType, row.targetId);
  if (!href) return row.targetText;
  return (
    <Link href={href} className="underline-offset-4 hover:underline">
      {row.targetText}
    </Link>
  );
}

function Detail({ row }: { row: ShopActionRow }) {
  const originHref = relistedFromHref(row.action, row.detail);
  if (!originHref) return row.detailText ?? '-';
  return (
    <>
      {row.detailText}{' '}
      <Link href={originHref} className="whitespace-nowrap underline underline-offset-4">
        원래 매물
      </Link>
    </>
  );
}
