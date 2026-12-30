// 운영자 확인으로 넘어온 옵션 환불 신청(S-111 ③ 4번, #825)의 조회. 목록 화면과 운영자 첫 화면의 건수 카드가 쓴다. 서버에서만 부른다.
// 원장님 답 기한이 지났는데 넘기는 작업(5분마다)이 아직 돌지 않은 신청도 운영자 확인으로 본다(currentOptionRefundStatus와 같다).
// 손님은 예약자 이름(#375)으로 보여 준다. 연락처는 읽지 않는다

import 'server-only';

import { and, asc, count, eq, inArray, lte, min, or, sql, type SQLWrapper } from 'drizzle-orm';

import type { getDb } from '@/db';
import {
  customers,
  optionRefundRequestItems,
  optionRefundRequests,
  orders,
  reservations,
  shops,
  slots,
} from '@/db/schema';

import { isInRegion, isWithin, sortedBy } from '../../filter-condition';
import type { ListFilters } from '../../list-filter';
import type { ListSort } from '../../list-sort';
import { ADMIN_PAGE_SIZE, type PageResult, toPage } from '../../lookup';
import { reservationCodeMatches, searchCondition, textMatches } from '../../search-condition';
import { OPTION_REFUND_SORT, type OptionRefundSortColumn } from './format';

type DbReader = Pick<ReturnType<typeof getDb>, 'select'>;

/** 넘어온 시각. 넘기는 작업 전이면 답 기한 */
const reviewSince = sql<Date>`coalesce(${optionRefundRequests.escalatedAt}, ${optionRefundRequests.answerDueAt})`;

const inReview = (now: Date) =>
  or(
    eq(optionRefundRequests.status, 'admin_review'),
    and(eq(optionRefundRequests.status, 'pending'), lte(optionRefundRequests.answerDueAt, now)),
  );

/** 정렬할 열 */
const SORT_BY: Record<OptionRefundSortColumn, SQLWrapper> = {
  since: reviewSince,
  shop: shops.name,
};

/** 목록 한 줄 */
export type OptionRefundReviewRow = {
  requestId: string;
  requestedAt: Date;
  answerDueAt: Date;
  escalatedAt: Date | null;
  reservationId: string;
  reservationCode: string;
  shopName: string;
  customerName: string;
  /** 신청한 옵션 이름(주문에 복사된 순서) */
  optionNames: string[];
};

/**
 * 운영자가 답할 신청 한 쪽(20건, #1010). 검색은 이의제기와 같이 예약번호·샵·손님으로 하고, 기간은 넘어온 날(한국 날짜),
 * 지역은 샵의 시·군·구다(#1075). 정렬을 안 주면 넘어온 지 오래된 것부터
 */
export async function selectOptionRefundReviews(
  db: DbReader,
  now: Date,
  input: ListFilters & {
    query?: string;
    sort?: ListSort<OptionRefundSortColumn>;
    page?: number;
  } = {},
): Promise<PageResult<OptionRefundReviewRow>> {
  const { column, direction } = input.sort ?? OPTION_REFUND_SORT.initial;
  const where = and(
    inReview(now),
    isWithin(reviewSince, input),
    isInRegion(input.region),
    searchCondition(input.query ?? '', {
      word: (term) => textMatches(term, shops.name, customers.name, customers.nickname),
      number: reservationCodeMatches(reservations.code),
    }),
  );
  const [{ total }] = await db
    .select({ total: count() })
    .from(optionRefundRequests)
    .innerJoin(reservations, eq(reservations.id, optionRefundRequests.reservationId))
    .innerJoin(slots, eq(slots.id, reservations.slotId))
    .innerJoin(shops, eq(shops.id, slots.shopId))
    .innerJoin(customers, eq(customers.id, reservations.customerId))
    .where(where);
  const { page, pageCount, offset } = toPage(total, input.page ?? 1);
  const rows = await db
    .select({
      requestId: optionRefundRequests.id,
      requestedAt: optionRefundRequests.requestedAt,
      answerDueAt: optionRefundRequests.answerDueAt,
      escalatedAt: optionRefundRequests.escalatedAt,
      reservationId: reservations.id,
      reservationCode: reservations.code,
      shopName: shops.name,
      customerName: customers.name,
      orderOptions: orders.extraOptions,
    })
    .from(optionRefundRequests)
    .innerJoin(reservations, eq(reservations.id, optionRefundRequests.reservationId))
    .innerJoin(orders, eq(orders.id, reservations.orderId))
    .innerJoin(slots, eq(slots.id, reservations.slotId))
    .innerJoin(shops, eq(shops.id, slots.shopId))
    .innerJoin(customers, eq(customers.id, reservations.customerId))
    .where(where)
    .orderBy(
      sortedBy(SORT_BY[column], direction),
      // 값이 같으면 넘어온 지 오래된 것부터 보고, 끝까지 같으면 번호로 정해서 쪽을 넘길 때 겹치거나 빠지지 않는다
      asc(reviewSince),
      asc(optionRefundRequests.id),
    )
    .limit(ADMIN_PAGE_SIZE)
    .offset(offset);
  if (rows.length === 0) return { rows: [], total, page, pageCount };
  const items = await db
    .select({
      requestId: optionRefundRequestItems.requestId,
      optionId: optionRefundRequestItems.optionId,
    })
    .from(optionRefundRequestItems)
    .where(
      inArray(
        optionRefundRequestItems.requestId,
        rows.map((row) => row.requestId),
      ),
    );
  const requested = new Set(items.map((item) => `${item.requestId}:${item.optionId}`));
  return {
    rows: rows.map(({ orderOptions, ...row }) => ({
      ...row,
      optionNames: orderOptions
        .filter((option) => requested.has(`${row.requestId}:${option.id}`))
        .map((option) => option.name),
    })),
    total,
    page,
    pageCount,
  };
}

/** 탭과 홈 카드의 수: 운영자가 답할 신청 수와 가장 먼저 넘어온 시각(없으면 null) */
export async function countOptionRefundReviews(
  db: DbReader,
  now: Date,
): Promise<{ count: number; oldestAt: Date | null }> {
  const [row] = await db
    .select({
      total: count(),
      oldest: min(reviewSince).mapWith(optionRefundRequests.answerDueAt),
    })
    .from(optionRefundRequests)
    .where(inReview(now));
  return { count: row?.total ?? 0, oldestAt: row?.oldest ?? null };
}
