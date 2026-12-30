// 운영자 신고 화면(A-111)과 운영자 첫 화면 카드의 조회. 신고한 고객은 이름·연락처를 읽지 않고 수로만 센다.
// 신고는 대상(매물·시간대·샵)마다 묶는다. 샵 신고는 매물·시간대가 빈 줄이라 (샵, 매물, 시간대) 세 칸으로 묶으면 대상 하나가 한 줄이다.

import 'server-only';

import { and, count, desc, eq, inArray, isNotNull, isNull, or, type SQL, sql } from 'drizzle-orm';

import type { getDb } from '@/db';
import { reports, shops, slots, slotWindows } from '@/db/schema';
import type { ReportReason, ReportStatus } from '@/db/schema/feedback';
import type { ReportTargetKind } from '@/server/reports/rules';

import { isInRegion, isWithin, sortedBy } from '../filter-condition';
import type { ListFilters } from '../list-filter';
import type { ListSort } from '../list-sort';
import { ADMIN_PAGE_SIZE, type PageResult, toPage } from '../lookup';
import { menuMatches, searchCondition, textMatches, windowMenuMatches } from '../search-condition';
import { REPORT_SORT, type ReportSortColumn, type ReportTab } from './format';

type DbReader = Pick<ReturnType<typeof getDb>, 'select'>;

const isOpen = sql`${reports.status} = 'open'`;

/** 대상마다 묶은 신고. 확인 중 탭은 확인 중 신고가 하나라도 있는 대상만 */
function groupedReports(db: DbReader, tab: ReportTab) {
  return db
    .select({
      shopId: reports.shopId,
      slotId: reports.slotId,
      windowId: reports.windowId,
      openCount: sql<number>`(count(*) filter (where ${isOpen}))::int`.as('open_count'),
      actionedCount: sql<number>`(count(*) filter (where ${reports.status} = 'actioned'))::int`.as(
        'actioned_count',
      ),
      dismissedCount:
        sql<number>`(count(*) filter (where ${reports.status} = 'dismissed'))::int`.as(
          'dismissed_count',
        ),
      reporterCount: sql<number>`(count(distinct ${reports.customerId}))::int`.as('reporter_count'),
      openReasons: sql<
        string[]
      >`coalesce(array_agg(${reports.reason}) filter (where ${isOpen}), '{}')`.as('open_reasons'),
      allReasons: sql<string[]>`array_agg(${reports.reason})`.as('all_reasons'),
      latestAt: sql<Date>`max(${reports.createdAt})`.as('latest_at'),
    })
    .from(reports)
    .groupBy(reports.shopId, reports.slotId, reports.windowId)
    .having(tab === 'open' ? sql`count(*) filter (where ${isOpen}) > 0` : undefined)
    .as('grouped');
}

export type ReportTargetRow = {
  shopId: string;
  slotId: string | null;
  windowId: string | null;
  shopName: string;
  menuName: string | null;
  slotStartAt: Date | null;
  windowStartAt: Date | null;
  openCount: number;
  actionedCount: number;
  dismissedCount: number;
  /** 신고한 고객 수(같은 고객은 같은 대상을 한 번만 신고해서 신고 수와 같다) */
  reporterCount: number;
  /** 확인 중 신고의 사유들 / 모든 신고의 사유들(사유별 건수 한 줄에 쓴다) */
  openReasons: string[];
  allReasons: string[];
  latestAt: Date;
};

/** 목록의 검색어와 거르기(#1075). 기간은 최근 신고한 날(한국 날짜), 지역은 샵의 시·군·구 */
export type ReportSearch = ListFilters & { query?: string; kind?: ReportTargetKind | null };

/**
 * 검색어와 거르기에 모두 맞는 대상. 샵 이름과 신고한 매물의 메뉴(시간대 매물은 담긴 서비스)로 찾는다. 고른 것이 없으면 모두.
 * 목록과 탭의 수가 이 조건을 같이 써서 수가 어긋나지 않는다
 */
function matchesTarget(
  db: DbReader,
  grouped: ReturnType<typeof groupedReports>,
  search: ReportSearch,
): SQL | undefined {
  // 대상 종류는 화면의 reportTargetKind와 같게: 매물 → 시간대 매물 → 둘 다 비었으면 샵
  const kinds: Record<ReportTargetKind, SQL | undefined> = {
    slot: isNotNull(grouped.slotId),
    window: isNotNull(grouped.windowId),
    shop: and(isNull(grouped.slotId), isNull(grouped.windowId)),
  };
  return and(
    searchCondition(search.query ?? '', {
      word: (term) => [
        ...textMatches(term, shops.name),
        ...menuMatches(term, slots),
        windowMenuMatches(db, term, grouped.windowId),
      ],
    }),
    isWithin(grouped.latestAt, search),
    search.kind ? kinds[search.kind] : undefined,
    isInRegion(search.region),
  );
}

/** 탭의 대상 수. 검색어나 거르기가 있으면 맞는 것만 */
export async function countReportTargets(
  db: DbReader,
  tab: ReportTab,
  search: ReportSearch = {},
): Promise<number> {
  const grouped = groupedReports(db, tab);
  const [row] = await db
    .select({ total: count() })
    .from(grouped)
    .innerJoin(shops, eq(shops.id, grouped.shopId))
    .leftJoin(slots, eq(slots.id, grouped.slotId))
    .where(matchesTarget(db, grouped, search));
  return row?.total ?? 0;
}

/** 대상마다 묶은 신고를 한 쪽(20줄)씩. 정렬을 안 주면 최근 신고 순. total은 같은 탭·조건으로 센 countReportTargets */
export async function selectReportTargets(
  db: DbReader,
  input: ReportSearch & {
    tab: ReportTab;
    sort?: ListSort<ReportSortColumn>;
    page: number;
    total: number;
  },
): Promise<PageResult<ReportTargetRow>> {
  const { page, pageCount, offset } = toPage(input.total, input.page);
  const grouped = groupedReports(db, input.tab);
  const { column, direction } = input.sort ?? REPORT_SORT.initial;
  const sortBy = { reporters: grouped.reporterCount, latest: grouped.latestAt }[column];
  const rows = await db
    .select({
      shopId: grouped.shopId,
      slotId: grouped.slotId,
      windowId: grouped.windowId,
      shopName: shops.name,
      menuName: slots.menuName,
      slotStartAt: slots.startAt,
      windowStartAt: slotWindows.startAt,
      openCount: grouped.openCount,
      actionedCount: grouped.actionedCount,
      dismissedCount: grouped.dismissedCount,
      reporterCount: grouped.reporterCount,
      openReasons: grouped.openReasons,
      allReasons: grouped.allReasons,
      latestAt: grouped.latestAt,
    })
    .from(grouped)
    .innerJoin(shops, eq(shops.id, grouped.shopId))
    .leftJoin(slots, eq(slots.id, grouped.slotId))
    .leftJoin(slotWindows, eq(slotWindows.id, grouped.windowId))
    .where(matchesTarget(db, grouped, input))
    .orderBy(
      sortedBy(sortBy, direction),
      // 값이 같으면 최근 신고 순으로 보고, 끝까지 같으면 대상 번호로 정해서 쪽을 넘길 때 겹치거나 빠지지 않는다
      desc(grouped.latestAt),
      grouped.shopId,
      grouped.slotId,
      grouped.windowId,
    )
    .limit(ADMIN_PAGE_SIZE)
    .offset(offset);
  return {
    rows: rows.map((row) => ({ ...row, latestAt: new Date(row.latestAt) })),
    total: input.total,
    page,
    pageCount,
  };
}

export type ReportItem = {
  id: string;
  shopId: string;
  slotId: string | null;
  windowId: string | null;
  reason: ReportReason;
  memo: string | null;
  status: ReportStatus;
  createdAt: Date;
  handledAt: Date | null;
};

/** 화면에 보이는 대상들의 신고 하나하나(최근 순). 신고한 고객은 읽지 않는다 */
export async function selectReportItems(
  db: DbReader,
  targets: readonly { shopId: string; slotId: string | null; windowId: string | null }[],
): Promise<ReportItem[]> {
  const slotIds = targets.flatMap((t) => (t.slotId ? [t.slotId] : []));
  const windowIds = targets.flatMap((t) => (t.windowId ? [t.windowId] : []));
  const shopIds = targets.flatMap((t) => (!t.slotId && !t.windowId ? [t.shopId] : []));
  const conditions: SQL[] = [];
  if (slotIds.length > 0) conditions.push(inArray(reports.slotId, slotIds));
  if (windowIds.length > 0) conditions.push(inArray(reports.windowId, windowIds));
  if (shopIds.length > 0) {
    conditions.push(
      and(inArray(reports.shopId, shopIds), isNull(reports.slotId), isNull(reports.windowId))!,
    );
  }
  if (conditions.length === 0) return [];
  const rows = await db
    .select({
      id: reports.id,
      shopId: reports.shopId,
      slotId: reports.slotId,
      windowId: reports.windowId,
      reason: reports.reason,
      memo: reports.memo,
      status: reports.status,
      createdAt: reports.createdAt,
      handledAt: reports.handledAt,
    })
    .from(reports)
    .where(or(...conditions))
    .orderBy(desc(reports.createdAt), desc(reports.id));
  return rows.map((row) => ({
    ...row,
    reason: row.reason as ReportReason,
    status: row.status as ReportStatus,
  }));
}

/** 운영자 첫 화면 카드: 확인 중 신고 수와 그 대상 수 */
export async function countOpenReports(
  db: DbReader,
): Promise<{ targets: number; reports: number }> {
  const [row] = await db
    .select({ reports: count() })
    .from(reports)
    .where(eq(reports.status, 'open'));
  return { targets: await countReportTargets(db, 'open'), reports: row?.reports ?? 0 };
}
