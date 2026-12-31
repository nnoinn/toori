import { Suspense } from 'react';
import type { Metadata } from 'next';

import { Pagination } from '@/components/ui/pagination';
import { formatReservationCode } from '@/components/ui/reservation-code';
import { DetailLink, SelectableRow, SelectableRows } from '@/components/ui/selectable-rows';
import { Skeleton } from '@/components/ui/skeleton';
import { EmptyState } from '@/components/ui/state';
import { getDb } from '@/db';
import { getRequestNow } from '@/lib/request-time';
import { firstParam, type SearchValue } from '@/lib/search-params';
import { formatKstDateTime } from '@/lib/time';
import { cn } from '@/lib/utils';
import { recordAdminAccess } from '@/server/admin/access-log';
import { ensureAdminPage } from '@/server/auth';
import { OPTION_REFUND_ANSWER_HOURS } from '@/server/policy/refund';

import { CaseHeader } from '../../cases/case-header';
import { selectShopRegions } from '../../filter-condition';
import { DateRangeFields, FilterForm, RegionField } from '../../filter-form';
import { toListSort } from '../../list-sort';
import { SearchField } from '../../search-form';
import { SortableHead } from '../../sortable-head';
import {
  clearedOptionRefundsHref,
  escalationReason,
  hasOptionRefundFilter,
  keptOptionRefundValues,
  OPTION_REFUND_SORT,
  OPTION_REFUNDS_PATH,
  type OptionRefundSortColumn,
  optionRefundDetailHref,
  optionRefundsHref,
  toOptionRefundParams,
} from './format';
import { selectOptionRefundReviews } from './queries';
import { NAME_CELL, PERSON_CELL, TableBox } from '../../table-box';

export const metadata: Metadata = { title: '옵션 환불 신청' };

type SearchParams = Promise<Record<'q' | 'sort' | 'from' | 'to' | 'region' | 'page', SearchValue>>;

/** 검색 칸과 거르기 줄을 한 번에 보내는 폼 */
const FILTER_FORM = 'option-refund-filter';

const HEAD_CELL = 'px-3 py-3 font-medium';
const CELL = 'px-3 py-3';

// 운영자 확인으로 넘어온 옵션 환불 신청 (S-111 ③ 4번, #825). 주소: /admin/disputes/option-refunds?q=검색어&sort=열_순서&from=&to=(넘어온 날)&region=시·군·구 코드&page=쪽(20건씩, #1010).
// '이의제기·신고·문의'의 둘째 탭이다(#1075).
// 줄을 두 번 누르거나 줄 끝 [상세]를 누르면 예약 상세의 '옵션 환불 신청' 칸에서 옵션마다 답한다
export default function AdminOptionRefundsPage({ searchParams }: { searchParams: SearchParams }) {
  return (
    <main className="flex flex-1 flex-col gap-4 p-6">
      <CaseHeader kind="option-refunds" searchParams={searchParams}>
        원장님이 {OPTION_REFUND_ANSWER_HOURS}시간 안에 답하지 않았거나 노쇼로 처리돼서 넘어온
        신청이에요. 답할 때까지 그 거래는 정산이 보류돼요.
      </CaseHeader>
      <Suspense fallback={<ListSkeleton />}>
        <List searchParams={searchParams} />
      </Suspense>
    </main>
  );
}

async function List({ searchParams }: { searchParams: SearchParams }) {
  const admin = await ensureAdminPage();
  const raw = await searchParams;
  const asked = toOptionRefundParams({
    q: firstParam(raw.q),
    sort: firstParam(raw.sort),
    from: firstParam(raw.from),
    to: firstParam(raw.to),
    region: firstParam(raw.region),
    page: firstParam(raw.page),
  });
  const { query, region } = asked;
  await recordAdminAccess(admin.userId, {
    action: 'search',
    targetType: 'list',
    path: optionRefundsHref({ ...asked, query: '' }),
    query,
  });
  const db = getDb();
  const sort = toListSort(asked.sort, OPTION_REFUND_SORT);
  const [{ rows, total, page, pageCount }, regions] = await Promise.all([
    selectOptionRefundReviews(db, await getRequestNow(), { ...asked, sort }),
    selectShopRegions(db),
  ]);
  const params = { ...asked, page };
  const filtered = hasOptionRefundFilter(params);
  const head = (column: OptionRefundSortColumn, label: string) => (
    <SortableHead
      label={label}
      column={column}
      rule={OPTION_REFUND_SORT}
      sort={sort}
      href={(value) => optionRefundsHref({ ...params, sort: value, page: 1 })}
      className={HEAD_CELL}
    />
  );

  return (
    <div className="flex flex-col gap-4">
      {/* 탭이 없어서 검색 칸 왼쪽에 전체 수를 둔다. 거르기 줄과 한 줄에 두면 [거르기 지우기]가 나올 때 검색 칸이 밀린다 */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-muted-foreground">
          {query || filtered ? '찾은' : '모두'}{' '}
          <span className="font-medium text-foreground">{total.toLocaleString('ko-KR')}건</span>
        </p>
        <SearchField
          formId={FILTER_FORM}
          query={query}
          label="옵션 환불 신청 검색"
          placeholder="예약번호, 샵 이름, 손님"
        />
      </div>
      <FilterForm
        id={FILTER_FORM}
        action={OPTION_REFUNDS_PATH}
        hidden={keptOptionRefundValues(params)}
        clearHref={filtered ? clearedOptionRefundsHref(params) : null}
      >
        <DateRangeFields range={params} startLabel="넘어온 날 시작" endLabel="넘어온 날 끝" />
        <RegionField regions={regions} value={region} />
      </FilterForm>
      {rows.length === 0 ? (
        <EmptyState
          title={
            query
              ? `'${query}'에 맞는 신청이 없어요`
              : filtered
                ? '맞는 신청이 없어요'
                : '답할 신청이 없어요'
          }
          className="rounded-xl bg-card"
        />
      ) : (
        <TableBox>
          <table className="w-full text-sm">
            <thead className="text-left text-muted-foreground">
              <tr className="border-b">
                {head('since', '넘어온 시각')}
                <th className={HEAD_CELL}>예약번호</th>
                {head('shop', '샵')}
                <th className={HEAD_CELL}>손님</th>
                <th className={HEAD_CELL}>신청한 옵션</th>
                <th className={HEAD_CELL}>넘어온 이유</th>
                <th className={HEAD_CELL}>
                  <span className="sr-only">상세</span>
                </th>
              </tr>
            </thead>
            <SelectableRows>
              {rows.map((row) => {
                const href = optionRefundDetailHref(row.reservationId);
                return (
                  <SelectableRow key={row.requestId} id={row.requestId} href={href}>
                    <td className={cn(CELL, 'whitespace-nowrap')}>
                      {formatKstDateTime(row.escalatedAt ?? row.answerDueAt)}
                    </td>
                    <td className={cn(CELL, 'font-medium whitespace-nowrap')}>
                      {formatReservationCode(row.reservationCode)}
                    </td>
                    <td className={cn(CELL, NAME_CELL)}>{row.shopName}</td>
                    <td className={cn(CELL, PERSON_CELL)}>{row.customerName}</td>
                    <td className={cn(CELL, NAME_CELL)}>{row.optionNames.join(', ')}</td>
                    <td className={CELL}>{escalationReason({ ...row, answeredAt: null })}</td>
                    <td className={cn(CELL, 'text-right')}>
                      <DetailLink
                        href={href}
                        label={`옵션 환불 신청 ${formatReservationCode(row.reservationCode)} 상세`}
                      />
                    </td>
                  </SelectableRow>
                );
              })}
            </SelectableRows>
          </table>
        </TableBox>
      )}
      <Pagination
        page={page}
        pageCount={pageCount}
        href={(value) => optionRefundsHref({ ...params, page: value })}
      />
    </div>
  );
}

function ListSkeleton() {
  return (
    <div aria-busy="true" aria-label="불러오는 중">
      <Skeleton className="h-64 w-full rounded-xl" />
    </div>
  );
}
