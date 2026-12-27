import { Suspense } from 'react';
import Link from 'next/link';

import { getDb } from '@/db';
import { getRequestNow } from '@/lib/request-time';
import { firstParam, type SearchValue } from '@/lib/search-params';
import { cn } from '@/lib/utils';
import { ensureAdminPage } from '@/server/auth';

import { toSearchQuery } from '../lookup';
import {
  CASE_KIND_LABELS,
  CASE_KINDS,
  type CaseKind,
  caseListHref,
  CASES_TITLE,
  type CaseSummaries,
} from './format';
import { selectCaseSummaries } from './queries';

type SearchParams = Promise<{ q?: SearchValue }>;

/**
 * '이의제기·신고·문의' 네 목록이 같이 쓰는 머리(#1075 ④): 제목, 종류 탭, 그 종류의 설명(children).
 * 탭의 수는 처리할 것의 수라서 검색해도 바뀌지 않고, 검색어는 탭을 옮겨도 남는다
 */
export function CaseHeader({
  kind,
  searchParams,
  children,
}: {
  kind: CaseKind;
  searchParams: SearchParams;
  children: React.ReactNode;
}) {
  return (
    <div className="flex flex-col gap-3">
      <h1 className="text-xl font-bold">{CASES_TITLE}</h1>
      <Suspense fallback={<TabList kind={kind} />}>
        <CountedTabs kind={kind} searchParams={searchParams} />
      </Suspense>
      <p className="text-sm text-muted-foreground">{children}</p>
    </div>
  );
}

async function CountedTabs({ kind, searchParams }: { kind: CaseKind; searchParams: SearchParams }) {
  await ensureAdminPage();
  const query = toSearchQuery(firstParam((await searchParams).q));
  const summaries = await selectCaseSummaries(getDb(), await getRequestNow());
  return <TabList kind={kind} query={query} summaries={summaries} />;
}

function TabList({
  kind,
  query,
  summaries,
}: {
  kind: CaseKind;
  query?: string;
  summaries?: CaseSummaries;
}) {
  return (
    <nav aria-label={CASES_TITLE} className="flex border-b">
      {CASE_KINDS.map((item) => {
        const active = item === kind;
        const count = summaries?.[item].count;
        return (
          <Link
            key={item}
            href={caseListHref(item, query)}
            aria-current={active ? 'page' : undefined}
            className={cn(
              '-mb-px border-b-2 px-4 py-2 text-sm whitespace-nowrap',
              active
                ? 'border-primary font-semibold'
                : 'border-transparent text-muted-foreground hover:text-foreground',
            )}
          >
            {CASE_KIND_LABELS[item]}{' '}
            {/* 수를 읽는 동안에도 자리를 비워 둬서 탭이 밀리지 않게 한다 */}
            <span className={cn(count === undefined && 'invisible', count && 'text-destructive')}>
              {(count ?? 0).toLocaleString('ko-KR')}
            </span>
          </Link>
        );
      })}
    </nav>
  );
}
