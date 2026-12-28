import { Suspense } from 'react';

import { getDb } from '@/db';
import { getRequestNow } from '@/lib/request-time';
import { firstParam, type SearchValue } from '@/lib/search-params';
import { ensureAdminPage } from '@/server/auth';

import { toSearchQuery } from '../lookup';
import { SectionTabs } from '../section-tabs';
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
    <SectionTabs
      label={CASES_TITLE}
      active={kind}
      tabs={CASE_KINDS.map((item) => ({
        key: item,
        href: caseListHref(item, query),
        label: CASE_KIND_LABELS[item],
        count: summaries?.[item].count ?? null,
      }))}
    />
  );
}
