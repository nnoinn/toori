import { Suspense } from 'react';
import type { Metadata } from 'next';
import Link from 'next/link';

import { Pagination } from '@/components/ui/pagination';
import { formatReservationCode } from '@/components/ui/reservation-code';
import { Skeleton } from '@/components/ui/skeleton';
import { EmptyState } from '@/components/ui/state';
import { getDb } from '@/db';
import { firstParam, type SearchValue } from '@/lib/search-params';
import { formatKstDateTime } from '@/lib/time';
import { cn } from '@/lib/utils';
import { recordAdminAccess } from '@/server/admin/access-log';
import { ensureAdminPage } from '@/server/auth';
import { INQUIRY_CATEGORY_LABELS, INQUIRY_STATUS_LABELS } from '@/server/inquiries/rules';

import { toSearchQuery } from '../lookup';
import { SearchForm } from '../search-form';
import {
  INQUIRIES_PATH,
  INQUIRY_TAB_LABELS,
  INQUIRY_TABS,
  type InquiryTab,
  inquiriesHref,
  inquiryHref,
  SENDER_KIND_LABELS,
  senderHref,
  senderLabel,
  toInquiryTab,
} from './format';
import { type AdminInquiryRow, countInquiries, selectAdminInquiries } from './queries';

export const metadata: Metadata = { title: '문의' };

type SearchParams = Promise<{ tab?: SearchValue; q?: SearchValue; page?: SearchValue }>;

const HEAD_CELL = 'px-4 py-3 font-medium whitespace-nowrap';
const CELL = 'px-4 py-3';

const TAB_DESCRIPTIONS: Record<InquiryTab, string> = {
  open: '답변을 기다리는 문의예요. 받은 순서대로(오래된 것부터) 보여 줘요. 줄을 눌러 내용을 보고 답변해 주세요.',
  all: '받은 모든 문의예요(최근 것부터). 답변은 한 번만 할 수 있고, 더 물을 것이 있으면 고객·원장님이 새 문의로 보내요.',
};

// 문의 (A-116). 주소: /admin/inquiries?tab=open|all&q=검색어&page=
// 고객(C-109)·원장님(S-413)이 보낸 문의를 20줄씩 보여 주고, 줄을 누르면 상세(/admin/inquiries/{id})에서 답변한다.
// 내용에 개인정보가 있을 수 있어 목록을 볼 때 열람 기록을 남긴다
export default function AdminInquiriesPage({ searchParams }: { searchParams: SearchParams }) {
  return (
    <main className="flex flex-1 flex-col gap-6 p-6">
      <div className="flex flex-col gap-1">
        <h1 className="text-xl font-bold">문의</h1>
        <p className="text-sm text-muted-foreground">
          고객과 원장님이 앱에서 보낸 문의예요. 답변하면 문의한 계정에 알림이 가요.
        </p>
      </div>
      <Suspense fallback={<ListSkeleton />}>
        <Inquiries searchParams={searchParams} />
      </Suspense>
    </main>
  );
}

async function Inquiries({ searchParams }: { searchParams: SearchParams }) {
  const admin = await ensureAdminPage();
  const raw = await searchParams;
  const tab = toInquiryTab(firstParam(raw.tab));
  const query = toSearchQuery(firstParam(raw.q));
  const requestedPage = Number(firstParam(raw.page) ?? '1');
  await recordAdminAccess(admin.userId, {
    action: 'search',
    targetType: 'list',
    path: inquiriesHref({ tab, page: requestedPage }),
    query,
  });
  const db = getDb();
  const [openTotal, allTotal] = await Promise.all([
    countInquiries(db, 'open', query),
    countInquiries(db, 'all', query),
  ]);
  const totals: Record<InquiryTab, number> = { open: openTotal, all: allTotal };
  const result = await selectAdminInquiries(db, {
    tab,
    query,
    page: requestedPage,
    total: totals[tab],
  });

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <nav aria-label="문의 종류" className="flex gap-2">
          {INQUIRY_TABS.map((item) => (
            <Link
              key={item}
              href={inquiriesHref({ tab: item, query })}
              aria-current={item === tab ? 'page' : undefined}
              className={cn(
                'rounded-full px-3 py-1 text-sm ring-1 ring-foreground/10',
                item === tab ? 'bg-primary text-primary-foreground' : 'bg-card hover:bg-muted',
              )}
            >
              {INQUIRY_TAB_LABELS[item]} {totals[item].toLocaleString('ko-KR')}
            </Link>
          ))}
        </nav>
        <SearchForm
          action={INQUIRIES_PATH}
          query={query}
          label="문의 검색"
          placeholder="보낸 사람, 샵 이름, 문의 내용, 예약번호"
          hidden={{ tab: tab === 'open' ? null : tab }}
        />
      </div>
      <p className="text-sm text-muted-foreground">{TAB_DESCRIPTIONS[tab]}</p>
      {query ? (
        <p className="text-sm text-muted-foreground">
          찾은{' '}
          <span className="font-medium text-foreground">
            {result.total.toLocaleString('ko-KR')}건
          </span>
        </p>
      ) : null}
      {result.rows.length > 0 ? (
        <InquiriesTable rows={result.rows} />
      ) : (
        <EmptyState
          title={
            query
              ? `'${query}'에 맞는 문의가 없어요`
              : tab === 'open'
                ? '답변을 기다리는 문의가 없어요'
                : '아직 받은 문의가 없어요'
          }
          className="rounded-xl bg-card py-8"
        />
      )}
      <Pagination
        page={result.page}
        pageCount={result.pageCount}
        href={(page) => inquiriesHref({ tab, query, page })}
      />
    </div>
  );
}

function InquiriesTable({ rows }: { rows: AdminInquiryRow[] }) {
  return (
    <div className="relative overflow-x-auto rounded-xl bg-card ring-1 ring-foreground/10">
      <table className="w-full text-sm">
        <thead className="text-left text-muted-foreground">
          <tr className="border-b">
            <th className={HEAD_CELL}>받은 시각</th>
            <th className={HEAD_CELL}>보낸 사람</th>
            <th className={HEAD_CELL}>유형</th>
            <th className={HEAD_CELL}>내용</th>
            <th className={HEAD_CELL}>관련 예약</th>
            <th className={HEAD_CELL}>상태</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.id} className="border-b align-top last:border-b-0">
              <td className={cn(CELL, 'whitespace-nowrap')}>{formatKstDateTime(row.createdAt)}</td>
              <td className={cn(CELL, 'whitespace-nowrap')}>
                <p className="text-xs text-muted-foreground">
                  {SENDER_KIND_LABELS[row.sender.kind]}
                </p>
                <Link href={senderHref(row.sender)} className="hover:underline">
                  {senderLabel(row.sender)}
                </Link>
              </td>
              <td className={cn(CELL, 'whitespace-nowrap')}>
                {INQUIRY_CATEGORY_LABELS[row.category]}
              </td>
              <td className={CELL}>
                <Link
                  href={inquiryHref(row.id)}
                  className="font-medium break-words hover:underline"
                >
                  {row.bodyPreview}
                </Link>
                {row.photoCount > 0 ? (
                  <p className="text-xs text-muted-foreground">사진 {row.photoCount}장</p>
                ) : null}
              </td>
              <td className={cn(CELL, 'whitespace-nowrap')}>
                {row.reservation ? (
                  <Link
                    href={`/admin/reservations/${row.reservation.id}`}
                    className="hover:underline"
                  >
                    {formatReservationCode(row.reservation.code)}
                  </Link>
                ) : (
                  <span className="text-muted-foreground">없음</span>
                )}
              </td>
              <td className={cn(CELL, 'whitespace-nowrap')}>
                <span className={cn(row.status === 'open' && 'font-medium text-destructive')}>
                  {INQUIRY_STATUS_LABELS[row.status]}
                </span>
                {row.answeredAt ? (
                  <p className="text-xs text-muted-foreground">
                    {formatKstDateTime(row.answeredAt)}
                  </p>
                ) : null}
              </td>
            </tr>
          ))}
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
