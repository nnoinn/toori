import { Suspense } from 'react';
import type { Metadata } from 'next';

import { Pagination } from '@/components/ui/pagination';
import { Skeleton } from '@/components/ui/skeleton';
import { EmptyState } from '@/components/ui/state';
import { getDb } from '@/db';
import { getRequestNow } from '@/lib/request-time';
import { firstParam, type SearchValue } from '@/lib/search-params';
import { formatKstDateTime } from '@/lib/time';
import { cn } from '@/lib/utils';
import { ensureAdminPage } from '@/server/auth';
import { isNoticeBannerShowing, noticePreview } from '@/server/notices/rules';

import { EndNoticeAction } from './end-notice-action';
import { NOTICE_AUDIENCE_LABELS, noticeBannerStateLabel, noticesHref } from './format';
import { NewNoticeAction } from './new-notice-action';
import { type AdminNoticeRow, selectAdminNotices } from './queries';

export const metadata: Metadata = { title: '공지' };

type SearchParams = Promise<{ page?: SearchValue }>;

const HEAD_CELL = 'px-4 py-3 font-medium whitespace-nowrap';
const CELL = 'px-4 py-3';

// 공지 (A-107). 주소: /admin/notices?page=
// 운영자가 쓴 공지를 최신 순으로 20줄씩 보여 주고, [새 공지]로 쓰고 [띠 내리기]로 띠를 일찍 내린다.
// 쓰면 대상 계정의 알림함에 "[공지] 제목"이 들어가고(푸시 없음), 고객·원장님 화면 위 띠로 기간 동안 보인다.
// 띠 기간이 겹치면 가장 최근 공지 하나만 띠로 보인다
export default function AdminNoticesPage({ searchParams }: { searchParams: SearchParams }) {
  return (
    <main className="flex flex-1 flex-col gap-6 p-6">
      <div className="flex items-start justify-between gap-4">
        <div className="flex flex-col gap-1">
          <h1 className="text-xl font-bold">공지</h1>
          <p className="text-sm text-muted-foreground">
            공지는 대상 계정의 알림함에 들어가고, 고객·원장님 화면 위 띠로 기간 동안 보여요. 띠가
            여러 개 겹치면 가장 최근 공지 하나만 보여요. 사용자가 띠를 닫으면 그 기기에서는 다시
            보이지 않아요.
          </p>
        </div>
        <NewNoticeAction />
      </div>
      <Suspense fallback={<ListSkeleton />}>
        <Notices searchParams={searchParams} />
      </Suspense>
    </main>
  );
}

async function Notices({ searchParams }: { searchParams: SearchParams }) {
  await ensureAdminPage();
  const raw = await searchParams;
  const now = await getRequestNow();
  const result = await selectAdminNotices(getDb(), { page: Number(firstParam(raw.page) ?? '1') });

  return (
    <div className="flex flex-col gap-4">
      {result.rows.length > 0 ? (
        <NoticesTable rows={result.rows} now={now} />
      ) : (
        <EmptyState title="아직 쓴 공지가 없어요" className="rounded-xl bg-card py-8" />
      )}
      <Pagination
        page={result.page}
        pageCount={result.pageCount}
        href={(page) => noticesHref({ page })}
      />
    </div>
  );
}

function NoticesTable({ rows, now }: { rows: AdminNoticeRow[]; now: Date }) {
  return (
    <div className="relative overflow-x-auto rounded-xl bg-card ring-1 ring-foreground/10">
      <table className="w-full text-sm">
        <thead className="text-left text-muted-foreground">
          <tr className="border-b">
            <th className={HEAD_CELL}>쓴 시각</th>
            <th className={HEAD_CELL}>공지</th>
            <th className={HEAD_CELL}>대상</th>
            <th className={HEAD_CELL}>띠</th>
            <th className={HEAD_CELL}>쓴 운영자</th>
            <th className={HEAD_CELL}>
              <span className="sr-only">띠 내리기</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => {
            const showing = isNoticeBannerShowing(row, now);
            return (
              <tr key={row.id} className="border-b align-top last:border-b-0">
                <td className={cn(CELL, 'whitespace-nowrap')}>
                  {formatKstDateTime(row.createdAt)}
                </td>
                <td className={CELL}>
                  <p className="font-medium">{row.title}</p>
                  <p className="text-muted-foreground">{noticePreview(row.body)}</p>
                </td>
                <td className={cn(CELL, 'whitespace-nowrap')}>
                  {NOTICE_AUDIENCE_LABELS[row.audience]}
                </td>
                <td className={cn(CELL, 'whitespace-nowrap')}>
                  <p className={cn(showing ? 'font-medium text-primary' : 'text-muted-foreground')}>
                    {noticeBannerStateLabel(row, now)}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {showing ? '끝나는 때' : '끝난 때'} {formatKstDateTime(row.bannerEndsAt)}
                  </p>
                </td>
                <td className={cn(CELL, 'whitespace-nowrap')}>{row.authorName ?? '-'}</td>
                <td className={cn(CELL, 'text-right whitespace-nowrap')}>
                  {showing ? <EndNoticeAction noticeId={row.id} title={row.title} /> : null}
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
      <Skeleton className="h-40 w-full rounded-xl" />
    </div>
  );
}
