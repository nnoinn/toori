// 운영자 이의제기 화면(A-104, W19 ②)의 조회. 이 화면(목록·상세)과 운영자 첫 화면의 건수 카드가 쓴다. 처리(등록·결론)는 '@/server/disputes/admin'.
// 고객 연락처는 읽지 않는다(#360 4번). 내용(content)·메모는 고객·운영자가 쓴 글이라 로그에 남기지 않는다.
// 이의제기는 그 예약의 손님만 신청한다(11/13 nnoinn, DISPUTE-08). 그래서 신청한 사람은 늘 그 예약의 손님이다.
// 손님은 예약자 이름(#375)으로 보여주고 찾는다. 닉네임으로도 찾을 수 있다

import 'server-only';

import { and, count, desc, eq, min, type SQLWrapper } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';

import type { getDb } from '@/db';
import {
  adminProfiles,
  customers,
  type DisputeChannel,
  type DisputeOutcome,
  disputes,
  type DisputeStatus,
  type DisputeType,
  reservations,
  type ReservationStatus,
  shops,
  slots,
  type VisitResult,
} from '@/db/schema';
import { optionRejectedAt } from '@/server/refunds/option-refund-conditions';

import { isInRegion, isWithin, sortedBy } from '../filter-condition';
import type { ListFilters } from '../list-filter';
import type { ListSort } from '../list-sort';
import { ADMIN_PAGE_SIZE, type PageResult, toPage } from '../lookup';
import { reservationCodeMatches, searchCondition, textMatches } from '../search-condition';
import { type DisputeFilter, type DisputeSortColumn, disputeSortRule } from './list-params';

type DbReader = Pick<ReturnType<typeof getDb>, 'select'>;

/** 목록 한 줄 */
export type DisputeRow = {
  disputeId: string;
  receivedAt: Date;
  channel: DisputeChannel;
  type: DisputeType;
  status: DisputeStatus;
  outcome: DisputeOutcome | null;
  handledAt: Date | null;
  reservationId: string;
  reservationCode: string;
  shopName: string;
  /** 신청한 손님(그 예약의 손님)과 그 예약자 이름 */
  customerId: string;
  customerName: string;
};

/** 정렬할 열 */
const SORT_BY: Record<DisputeSortColumn, SQLWrapper> = {
  received: disputes.receivedAt,
  shop: shops.name,
  handled: disputes.handledAt,
};

/** 이의제기 목록 한 쪽(20건, #1010). 검색어는 예약번호·샵 이름·손님 이름·닉네임, 기간은 받은 날(한국 날짜), 지역은 샵의 시·군·구 */
export async function selectDisputes(
  db: DbReader,
  input: ListFilters & {
    filter: DisputeFilter;
    query: string;
    type?: DisputeType | null;
    /** 안 주면 그 탭의 처음 정렬 */
    sort?: ListSort<DisputeSortColumn>;
    page?: number;
  },
): Promise<PageResult<DisputeRow>> {
  const { column, direction } = input.sort ?? disputeSortRule(input.filter).initial;
  const where = and(
    input.filter === 'all' ? undefined : eq(disputes.status, input.filter),
    isWithin(disputes.receivedAt, input),
    input.type ? eq(disputes.type, input.type) : undefined,
    isInRegion(input.region),
    searchCondition(input.query, {
      word: (term) => textMatches(term, shops.name, customers.name, customers.nickname),
      number: reservationCodeMatches(reservations.code),
    }),
  );
  const [{ total }] = await db
    .select({ total: count() })
    .from(disputes)
    .innerJoin(reservations, eq(reservations.id, disputes.reservationId))
    .innerJoin(slots, eq(slots.id, reservations.slotId))
    .innerJoin(shops, eq(shops.id, slots.shopId))
    .innerJoin(customers, eq(customers.id, reservations.customerId))
    .where(where);
  const { page, pageCount, offset } = toPage(total, input.page ?? 1);
  const rows = await db
    .select({
      disputeId: disputes.id,
      receivedAt: disputes.receivedAt,
      channel: disputes.channel,
      type: disputes.type,
      status: disputes.status,
      outcome: disputes.outcome,
      handledAt: disputes.handledAt,
      reservationId: reservations.id,
      reservationCode: reservations.code,
      shopName: shops.name,
      customerId: customers.id,
      customerName: customers.name,
    })
    .from(disputes)
    .innerJoin(reservations, eq(reservations.id, disputes.reservationId))
    .innerJoin(slots, eq(slots.id, reservations.slotId))
    .innerJoin(shops, eq(shops.id, slots.shopId))
    .innerJoin(customers, eq(customers.id, reservations.customerId))
    .where(where)
    .orderBy(
      sortedBy(SORT_BY[column], direction),
      // 값이 같으면 최근에 받은 것부터 보고, 끝까지 같으면 번호로 정해서 쪽을 넘길 때 겹치거나 빠지지 않는다
      desc(disputes.receivedAt),
      desc(disputes.id),
    )
    .limit(ADMIN_PAGE_SIZE)
    .offset(offset);
  // DB의 check 제약이 정해 둔 값만 허용한다
  return {
    rows: rows.map((row) => ({
      ...row,
      channel: row.channel as DisputeChannel,
      type: row.type as DisputeType,
      status: row.status as DisputeStatus,
      outcome: row.outcome as DisputeOutcome | null,
    })),
    total,
    page,
    pageCount,
  };
}

/** 상세 */
export type DisputeDetail = DisputeRow & {
  content: string;
  result: string | null;
  createdAt: Date;
  reservationStatus: ReservationStatus;
  visitResult: VisitResult | null;
  visitRecordedAt: Date | null;
  cancelledAt: Date | null;
  /** 받지 않은 옵션 환불 신청(S-111 ③)에서 옵션이 거절된 시각. 접수 기한에 쓴다. 없으면 null */
  optionRejectedAt: Date | null;
  startAt: Date;
  menuName: string;
  shopId: string;
  /** 카카오톡 채널 건을 등록한 운영자 이름(#372). 앱 접수거나 프로필이 없으면 null */
  registeredByName: string | null;
  /** 결론을 기록한 운영자 이름(#372). 확인 중이거나 프로필이 없으면 null */
  handledByName: string | null;
};

const registeredByProfile = alias(adminProfiles, 'registered_by_profile');
const handledByProfile = alias(adminProfiles, 'handled_by_profile');

/** 이의제기 상세와 그 예약. 없으면 null */
export async function selectDisputeDetail(
  db: DbReader,
  disputeId: string,
): Promise<DisputeDetail | null> {
  const [row] = await db
    .select({
      disputeId: disputes.id,
      receivedAt: disputes.receivedAt,
      channel: disputes.channel,
      type: disputes.type,
      status: disputes.status,
      outcome: disputes.outcome,
      handledAt: disputes.handledAt,
      content: disputes.content,
      result: disputes.result,
      createdAt: disputes.createdAt,
      reservationId: reservations.id,
      reservationCode: reservations.code,
      reservationStatus: reservations.status,
      visitResult: reservations.visitResult,
      visitRecordedAt: reservations.visitRecordedAt,
      cancelledAt: reservations.cancelledAt,
      optionRejectedAt: optionRejectedAt(reservations.id),
      startAt: slots.startAt,
      menuName: slots.menuName,
      shopId: shops.id,
      shopName: shops.name,
      customerId: customers.id,
      customerName: customers.name,
      registeredByName: registeredByProfile.name,
      handledByName: handledByProfile.name,
    })
    .from(disputes)
    .innerJoin(reservations, eq(reservations.id, disputes.reservationId))
    .innerJoin(slots, eq(slots.id, reservations.slotId))
    .innerJoin(shops, eq(shops.id, slots.shopId))
    .innerJoin(customers, eq(customers.id, reservations.customerId))
    .leftJoin(registeredByProfile, eq(registeredByProfile.userId, disputes.registeredBy))
    .leftJoin(handledByProfile, eq(handledByProfile.userId, disputes.handledBy))
    .where(eq(disputes.id, disputeId));
  if (!row) return null;
  // DB의 check 제약이 정해 둔 값만 허용한다
  return {
    ...row,
    channel: row.channel as DisputeChannel,
    type: row.type as DisputeType,
    status: row.status as DisputeStatus,
    outcome: row.outcome as DisputeOutcome | null,
    reservationStatus: row.reservationStatus as ReservationStatus,
    visitResult: row.visitResult as VisitResult | null,
  };
}

/** 운영자 첫 화면의 이의제기 카드: 확인 중(open) 건수와 그중 가장 오래된 접수 시각(없으면 null) */
export type OpenDisputeSummary = { count: number; oldestReceivedAt: Date | null };

/** 확인 중인 이의제기 수와 가장 오래 기다린 건의 접수 시각. 그 거래는 결론이 날 때까지 정산하지 않는다(#350) */
export async function selectOpenDisputeSummary(db: DbReader): Promise<OpenDisputeSummary> {
  const [row] = await db
    .select({ total: count(), oldest: min(disputes.receivedAt) })
    .from(disputes)
    .where(eq(disputes.status, 'open'));
  return { count: row?.total ?? 0, oldestReceivedAt: row?.oldest ?? null };
}
