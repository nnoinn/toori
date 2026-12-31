import { Suspense } from 'react';
import type { Metadata } from 'next';
import Link from 'next/link';

import { Badge } from '@/components/ui/badge';
import { Pagination } from '@/components/ui/pagination';
import { Skeleton } from '@/components/ui/skeleton';
import { EmptyState } from '@/components/ui/state';
import { getDb } from '@/db';
import { firstParam, type SearchValue } from '@/lib/search-params';
import { formatKstDateTime } from '@/lib/time';
import { cn } from '@/lib/utils';
import { recordAdminAccess } from '@/server/admin/access-log';
import { ensureAdminPage } from '@/server/auth';
import { REPORT_REASON_LABELS } from '@/server/reports/rules';

import { CaseHeader } from '../cases/case-header';
import { caseStatusBadge } from '../cases/format';
import { selectShopRegions } from '../filter-condition';
import { DateRangeFields, FilterForm, RegionField, SelectField } from '../filter-form';
import { toListSort } from '../list-sort';
import { SearchField } from '../search-form';
import { SortableHead } from '../sortable-head';
import {
  clearedReportsHref,
  hasReportFilter,
  keptReportValues,
  REPORT_SORT,
  REPORT_STATUS_LABELS,
  REPORT_TAB_LABELS,
  REPORT_TABS,
  REPORT_TARGET_KIND_LABELS,
  type ReportSortColumn,
  type ReportTab,
  REPORTS_PATH,
  reasonSummary,
  reportsHref,
  reportStatusCounts,
  reportTargetHref,
  reportTargetKind,
  reportTargetLabel,
  toReportParams,
} from './format';
import { HandleReportsAction } from './handle-action';
import {
  countReportTargets,
  type ReportItem,
  type ReportTargetRow,
  selectReportItems,
  selectReportTargets,
} from './queries';

export const metadata: Metadata = { title: '신고' };

type SearchParams = Promise<
  Record<'tab' | 'q' | 'sort' | 'from' | 'to' | 'kind' | 'region' | 'page', SearchValue>
>;

/** 검색 칸과 거르기 줄을 한 번에 보내는 폼 */
const FILTER_FORM = 'report-filter';

const HEAD_CELL = 'px-4 py-3 font-medium whitespace-nowrap';
const CELL = 'px-4 py-3';

const TAB_DESCRIPTIONS: Record<ReportTab, string> = {
  open: '확인 중인 신고가 있는 대상이에요. 대상 화면에서 매물 마감·게시 멈춤 같은 조치를 한 뒤 [조치함], 문제가 없으면 [문제 없음]을 눌러 주세요.',
  all: '신고가 들어온 모든 대상이에요. 처리한 뒤 새 신고가 들어오면 다시 확인 중으로 올라와요.',
};

// 신고 (A-111). '이의제기·신고·문의'의 셋째 탭(#1075). 주소: /admin/reports?tab=open|all&q=검색어&sort=열_순서&from=&to=(최근 신고한 날)&kind=대상 종류&region=시·군·구 코드&page=
// 고객 신고(C-311)를 대상(매물·시간대·샵)마다 묶어 사유별 건수·신고한 사람 수·처리 상태를 20줄씩(처음에는 최근 신고 순) 보여 준다.
// [조치함]·[문제 없음]은 그 줄에 보이는 확인 중 신고를 모두 처리한다(사유 필수, 운영자 처리 기록). 실제 조치는 대상 화면의 기존 기능으로 한다.
// 신고한 고객은 이름 없이 수로만 보이고, 메모에 개인정보가 있을 수 있어 열람 기록을 남긴다
export default function AdminReportsPage({ searchParams }: { searchParams: SearchParams }) {
  return (
    <main className="flex flex-1 flex-col gap-4 p-6">
      <CaseHeader kind="reports" searchParams={searchParams}>
        고객이 매물·시간대 매물·샵을 신고한 것을 대상마다 모아 봐요. 같은 고객은 같은 대상을 한 번만
        신고할 수 있어요.
      </CaseHeader>
      <Suspense fallback={<ListSkeleton />}>
        <Reports searchParams={searchParams} />
      </Suspense>
    </main>
  );
}

async function Reports({ searchParams }: { searchParams: SearchParams }) {
  const admin = await ensureAdminPage();
  const raw = await searchParams;
  const asked = toReportParams({
    tab: firstParam(raw.tab),
    q: firstParam(raw.q),
    sort: firstParam(raw.sort),
    from: firstParam(raw.from),
    to: firstParam(raw.to),
    kind: firstParam(raw.kind),
    region: firstParam(raw.region),
    page: firstParam(raw.page),
  });
  const { tab, query, kind, region } = asked;
  await recordAdminAccess(admin.userId, {
    action: 'search',
    targetType: 'list',
    path: reportsHref({ ...asked, query: '' }),
    query,
  });
  const db = getDb();
  const [openTotal, allTotal, regions] = await Promise.all([
    countReportTargets(db, 'open', asked),
    countReportTargets(db, 'all', asked),
    selectShopRegions(db),
  ]);
  const totals: Record<ReportTab, number> = { open: openTotal, all: allTotal };
  const sort = toListSort(asked.sort, REPORT_SORT);
  const result = await selectReportTargets(db, { ...asked, sort, total: totals[tab] });
  const params = { ...asked, page: result.page };
  const filtered = hasReportFilter(params);
  const items = await selectReportItems(db, result.rows);

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <nav aria-label="신고 종류" className="flex gap-2">
          {REPORT_TABS.map((item) => (
            <Link
              key={item}
              href={reportsHref({ ...params, tab: item, page: 1 })}
              aria-current={item === tab ? 'page' : undefined}
              className={cn(
                'rounded-full px-3 py-1 text-sm ring-1 ring-foreground/10',
                item === tab ? 'bg-primary text-primary-foreground' : 'bg-card hover:bg-muted',
              )}
            >
              {REPORT_TAB_LABELS[item]} {totals[item].toLocaleString('ko-KR')}
            </Link>
          ))}
        </nav>
        <SearchField
          formId={FILTER_FORM}
          query={query}
          label="신고 검색"
          placeholder="샵 이름, 메뉴"
        />
      </div>
      <FilterForm
        id={FILTER_FORM}
        action={REPORTS_PATH}
        hidden={keptReportValues(params)}
        clearHref={filtered ? clearedReportsHref(params) : null}
      >
        <DateRangeFields range={params} startLabel="최근 신고 시작" endLabel="최근 신고 끝" />
        <SelectField label="대상" name="kind" value={kind ?? ''}>
          <option value="">모든 대상</option>
          {Object.entries(REPORT_TARGET_KIND_LABELS).map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </SelectField>
        <RegionField regions={regions} value={region} />
      </FilterForm>
      <p className="text-sm text-muted-foreground">{TAB_DESCRIPTIONS[tab]}</p>
      {query || filtered ? (
        <p className="text-sm text-muted-foreground">
          찾은{' '}
          <span className="font-medium text-foreground">
            {result.total.toLocaleString('ko-KR')}건
          </span>
        </p>
      ) : null}
      {result.rows.length > 0 ? (
        <ReportsTable
          tab={tab}
          rows={result.rows}
          items={items}
          head={(column, label) => (
            <SortableHead
              label={label}
              column={column}
              rule={REPORT_SORT}
              sort={sort}
              href={(value) => reportsHref({ ...params, sort: value, page: 1 })}
              className={HEAD_CELL}
            />
          )}
        />
      ) : (
        <EmptyState
          title={
            query
              ? `'${query}'에 맞는 신고가 없어요`
              : filtered
                ? '맞는 신고가 없어요'
                : tab === 'open'
                  ? '확인 중인 신고가 없어요'
                  : '아직 들어온 신고가 없어요'
          }
          className="rounded-xl bg-card py-8"
        />
      )}
      <Pagination
        page={result.page}
        pageCount={result.pageCount}
        href={(page) => reportsHref({ ...params, page })}
      />
    </div>
  );
}

function sameTarget(item: ReportItem, row: ReportTargetRow): boolean {
  if (row.slotId) return item.slotId === row.slotId;
  if (row.windowId) return item.windowId === row.windowId;
  return item.shopId === row.shopId && !item.slotId && !item.windowId;
}

function ReportsTable({
  tab,
  rows,
  items,
  head,
}: {
  tab: ReportTab;
  rows: ReportTargetRow[];
  items: ReportItem[];
  /** 눌러서 정렬하는 표 제목 */
  head: (column: ReportSortColumn, label: string) => React.ReactNode;
}) {
  return (
    <div className="relative overflow-x-auto rounded-xl bg-card ring-1 ring-foreground/10">
      <table className="w-full text-sm">
        <thead className="text-left text-muted-foreground">
          <tr className="border-b">
            <th className={HEAD_CELL}>대상</th>
            <th className={HEAD_CELL}>사유</th>
            {head('reporters', '신고한 사람')}
            <th className={HEAD_CELL}>상태</th>
            {head('latest', '최근 신고')}
            <th className={HEAD_CELL}>
              <span className="sr-only">처리</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => {
            const kind = reportTargetKind(row);
            const label = reportTargetLabel(row);
            const targetId = row.slotId ?? row.windowId ?? row.shopId;
            const mine = items.filter((item) => sameTarget(item, row));
            const openReportIds = mine.filter((item) => item.status === 'open').map(({ id }) => id);
            return (
              <tr key={`${kind}:${targetId}`} className="border-b align-top last:border-b-0">
                <td className={CELL}>
                  <p className="text-xs text-muted-foreground">{REPORT_TARGET_KIND_LABELS[kind]}</p>
                  <Link href={reportTargetHref(row)} className="font-medium hover:underline">
                    {label}
                  </Link>
                  <details className="mt-2">
                    <summary className="cursor-pointer text-xs text-muted-foreground">
                      신고 내용 {mine.length}건
                    </summary>
                    <ul className="mt-2 flex flex-col gap-2">
                      {mine.map((item) => (
                        <li key={item.id} className="rounded-lg bg-muted/50 px-3 py-2">
                          <p className="text-xs text-muted-foreground">
                            {formatKstDateTime(item.createdAt)} ·{' '}
                            {REPORT_REASON_LABELS[item.reason]} ·{' '}
                            {REPORT_STATUS_LABELS[item.status]}
                          </p>
                          {item.memo ? (
                            <p className="break-words whitespace-pre-line">{item.memo}</p>
                          ) : null}
                        </li>
                      ))}
                    </ul>
                  </details>
                </td>
                <td className={CELL}>
                  {reasonSummary(tab === 'open' ? row.openReasons : row.allReasons)}
                </td>
                <td className={cn(CELL, 'whitespace-nowrap')}>{row.reporterCount}명</td>
                <td className={CELL}>
                  <span className="flex flex-wrap gap-1">
                    {reportStatusCounts(row).map(({ status, count }) => (
                      <Badge key={status} variant={caseStatusBadge(status === 'open')}>
                        {REPORT_STATUS_LABELS[status]} {count}
                      </Badge>
                    ))}
                  </span>
                </td>
                <td className={cn(CELL, 'whitespace-nowrap')}>{formatKstDateTime(row.latestAt)}</td>
                <td className={cn(CELL, 'text-right whitespace-nowrap')}>
                  {openReportIds.length > 0 ? (
                    <div className="flex justify-end gap-2">
                      <HandleReportsAction
                        target={{ kind, id: targetId }}
                        label={label}
                        openReportIds={openReportIds}
                        outcome="actioned"
                      />
                      <HandleReportsAction
                        target={{ kind, id: targetId }}
                        label={label}
                        openReportIds={openReportIds}
                        outcome="dismissed"
                      />
                    </div>
                  ) : null}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function ListSkeleton() {
  return (
    <div className="flex flex-col gap-3">
      <Skeleton className="h-8 w-56" />
      <Skeleton className="h-40 w-full rounded-xl" />
    </div>
  );
}
