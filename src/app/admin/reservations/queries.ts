// 매물·예약 조회 (A-103, W18). 운영자 화면에서만 쓰는 서버 코드라 화면 폴더에 둔다.
// 화면(page)이 ensureAdminPage()로 관리자를 확인한 뒤 부른다. db를 받아서 테스트(withRollback)에서 tx를 넘길 수 있다.
// 조회만 한다. 고객은 닉네임만 읽고, 연락처는 회원 조회에서 본다.

import 'server-only';

import { and, asc, count, desc, eq, ne, type SQL, sql, type SQLWrapper } from 'drizzle-orm';

import type { getDb } from '@/db';
import {
  adminActions,
  adminProfiles,
  customers,
  type DisputeOutcome,
  disputes,
  type DisputeStatus,
  orders,
  refunds,
  type ReservationStatus,
  reservations,
  shops,
  settlementItems,
  type SlotStatus,
  slots,
  type VisitResult,
} from '@/db/schema';
import type { ExtraOption } from '@/db/schema/shops';
import { slotStatusIs } from '@/features/slot-status/slot-status-sql';
import { orderBookerName } from '@/server/payments/booker';
import { optionRejectedAt } from '@/server/refunds/option-refund-conditions';
import { ownerListedSlot } from '@/server/slots/visibility';

import { isInRegion, isWithin, sortedBy } from '../filter-condition';
import type { ListFilters } from '../list-filter';
import type { ListSort } from '../list-sort';
import { ADMIN_PAGE_SIZE, type PageResult, toPage } from '../lookup';
import {
  menuMatches,
  reservationCodeMatches,
  searchCondition,
  textMatches,
} from '../search-condition';
import {
  type PeriodBasis,
  RESERVATION_SORT,
  type ReservationFilter,
  type ReservationSortColumn,
  SLOT_SORT,
  type SlotFilter,
  type SlotSortColumn,
} from './format';

type DbReader = Pick<ReturnType<typeof getDb>, 'select'>;

/** 운영자 확인 이유가 남은 환불이 있는 예약(W14, #222) */
const needsReview = sql<boolean>`exists (
  select 1 from ${refunds}
  where ${refunds.reservationId} = ${reservations.id} and ${refunds.reviewReason} is not null
)`;

const RESERVATION_CONDITIONS: Record<ReservationFilter, SQL | undefined> = {
  all: undefined,
  confirmed: eq(reservations.status, 'confirmed'),
  completed: and(eq(reservations.status, 'completed'), eq(reservations.visitResult, 'visited')),
  // 노쇼로 처리한 뒤 원장님 사정 취소로 바꾼 예약(A-104)은 취소에만 나온다
  no_show: and(eq(reservations.visitResult, 'no_show'), ne(reservations.status, 'cancelled')),
  cancelled: eq(reservations.status, 'cancelled'),
  review: needsReview,
};

/** 표 제목마다 정렬하는 칸(#1075) */
const RESERVATION_SORT_BY: Record<ReservationSortColumn, SQLWrapper> = {
  booked: reservations.createdAt,
  shop: shops.name,
  customer: orderBookerName,
  start: slots.startAt,
  amount: orders.amount,
};

const SLOT_SORT_BY: Record<SlotSortColumn, SQLWrapper> = {
  shop: shops.name,
  start: slots.startAt,
  list: slots.listPrice,
  discount: slots.discountRate,
  sale: slots.salePrice,
};

export type ReservationRow = {
  reservationId: string;
  /** 예약한 시각(예약이 만들어진 때). 목록 첫 칸 */
  bookedAt: Date;
  code: string;
  status: ReservationStatus;
  visitResult: VisitResult | null;
  shopName: string;
  menuName: string;
  /** 그 예약의 예약자 이름. 원장님이 보는 이름과 같다(#375, #1248) */
  bookerName: string;
  customerNickname: string;
  startAt: Date;
  amount: number;
  needsReview: boolean;
};

/**
 * 예약 목록(기본은 최근에 예약한 것부터, sort로 바꾼다. 정렬한 값이 같으면 최근에 예약한 것부터, 그것도 같으면 예약번호 순).
 * 예약번호·샵 이름·메뉴·예약자 이름·고객 이름·닉네임 일부로 찾고, 기간(by로 예약한 날이나 서비스 날)과 샵의 지역으로 거른다(#1075).
 * 원장님은 예약자 이름을 보고 손님은 자기 이름을 말하므로, 둘이 다른 예약(#1248)은 어느 이름으로도 찾을 수 있게 한다(11/22 손 점검).
 * 한 쪽(ADMIN_PAGE_SIZE)씩 읽는다(#1010)
 */
export async function selectReservations(
  db: DbReader,
  input: {
    filter: ReservationFilter;
    query: string;
    sort?: ListSort<ReservationSortColumn>;
    page?: number;
    by?: PeriodBasis;
  } & ListFilters,
): Promise<PageResult<ReservationRow>> {
  const { column, direction } = input.sort ?? RESERVATION_SORT.initial;
  const search = searchCondition(input.query, {
    word: (term) => [
      ...textMatches(term, shops.name, orderBookerName, customers.name, customers.nickname),
      ...menuMatches(term, slots),
    ],
    number: reservationCodeMatches(reservations.code),
  });
  const where = and(
    RESERVATION_CONDITIONS[input.filter],
    isWithin(input.by === 'service' ? slots.startAt : reservations.createdAt, input),
    isInRegion(input.region),
    search,
  );
  const [{ total }] = await db
    .select({ total: count() })
    .from(reservations)
    .innerJoin(slots, eq(slots.id, reservations.slotId))
    .innerJoin(shops, eq(shops.id, slots.shopId))
    .innerJoin(customers, eq(customers.id, reservations.customerId))
    .innerJoin(orders, eq(orders.id, reservations.orderId))
    .where(where);
  const { page, pageCount, offset } = toPage(total, input.page ?? 1);
  const rows = await db
    .select({
      reservationId: reservations.id,
      bookedAt: reservations.createdAt,
      code: reservations.code,
      status: reservations.status,
      visitResult: reservations.visitResult,
      shopName: shops.name,
      menuName: slots.menuName,
      bookerName: orderBookerName,
      customerNickname: customers.nickname,
      startAt: slots.startAt,
      amount: orders.amount,
      needsReview,
    })
    .from(reservations)
    .innerJoin(slots, eq(slots.id, reservations.slotId))
    .innerJoin(shops, eq(shops.id, slots.shopId))
    .innerJoin(customers, eq(customers.id, reservations.customerId))
    .innerJoin(orders, eq(orders.id, reservations.orderId))
    .where(where)
    .orderBy(
      sortedBy(RESERVATION_SORT_BY[column], direction),
      desc(reservations.createdAt),
      asc(reservations.code),
    )
    .limit(ADMIN_PAGE_SIZE)
    .offset(offset);
  // DB의 check 제약이 정해 둔 값만 허용한다
  return {
    rows: rows.map((row) => ({
      ...row,
      status: row.status as ReservationStatus,
      visitResult: row.visitResult as VisitResult | null,
    })),
    total,
    page,
    pageCount,
  };
}

export type SlotRow = {
  slotId: string;
  shopId: string;
  shopName: string;
  menuName: string;
  startAt: Date;
  publishAt: Date;
  listPrice: number;
  discountRate: number;
  salePrice: number;
  newCustomerOnly: boolean;
  /** DB에 저장된 상태. 화면에는 getSlotStatus로 계산한 상태를 보여준다 */
  status: SlotStatus;
  holdCustomerId: string | null;
  holdExpiresAt: Date | null;
  /** 손님이 시간대 매물 안에서 만든 칸이면 그 시간대(목록에는 결제가 끝난 칸만 나온다) */
  windowId: string | null;
};

/**
 * 매물 목록(기본은 시작이 늦은 것부터, sort로 바꾼다. 정렬한 값이 같으면 시작이 늦은 것부터). 샵 이름·메뉴로 찾고,
 * 서비스 날(시작 시각)과 샵의 지역으로 거른다(#1075). 상태는 지금 시각으로 계산한 상태로 거른다.
 * 손님이 시간대 안에서 만들었다가 결제 없이 비운 칸(hold_released)과 아직 결제 중인 시간대 칸은 어느 상태로 걸러도
 * 보이지 않는다(#308 ③④, ownerListedSlot). 결제가 끝난 시간대 칸은 예약으로 보인다. 한 쪽(ADMIN_PAGE_SIZE)씩 읽는다(#1010)
 */
export async function selectSlots(
  db: DbReader,
  input: {
    filter: SlotFilter;
    query: string;
    now: Date;
    sort?: ListSort<SlotSortColumn>;
    page?: number;
  } & ListFilters,
): Promise<PageResult<SlotRow>> {
  const { column, direction } = input.sort ?? SLOT_SORT.initial;
  const search = searchCondition(input.query, {
    word: (term) => [...textMatches(term, shops.name), ...menuMatches(term, slots)],
  });
  const status = input.filter === 'all' ? undefined : slotStatusIs(input.filter, input.now);
  const where = and(
    ownerListedSlot(),
    status,
    isWithin(slots.startAt, input),
    isInRegion(input.region),
    search,
  );
  const [{ total }] = await db
    .select({ total: count() })
    .from(slots)
    .innerJoin(shops, eq(shops.id, slots.shopId))
    .where(where);
  const { page, pageCount, offset } = toPage(total, input.page ?? 1);
  const rows = await db
    .select({
      slotId: slots.id,
      shopId: shops.id,
      shopName: shops.name,
      menuName: slots.menuName,
      startAt: slots.startAt,
      publishAt: slots.publishAt,
      listPrice: slots.listPrice,
      discountRate: slots.discountRate,
      salePrice: slots.salePrice,
      newCustomerOnly: slots.newCustomerOnly,
      status: slots.status,
      holdCustomerId: slots.holdCustomerId,
      holdExpiresAt: slots.holdExpiresAt,
      windowId: slots.windowId,
    })
    .from(slots)
    .innerJoin(shops, eq(shops.id, slots.shopId))
    .where(where)
    .orderBy(sortedBy(SLOT_SORT_BY[column], direction), desc(slots.startAt), asc(slots.id))
    .limit(ADMIN_PAGE_SIZE)
    .offset(offset);
  // DB의 check 제약이 6가지 상태만 허용한다
  return {
    rows: rows.map((row) => ({ ...row, status: row.status as SlotStatus })),
    total,
    page,
    pageCount,
  };
}

export type RefundRow = {
  refundId: string;
  reason: string;
  status: string;
  band: string | null;
  penaltyRate: number;
  refundAmount: number;
  penaltyAmount: number;
  pgCancellationId: string | null;
  reviewReason: string | null;
  processedAt: Date | null;
};

export type ReservationDetail = {
  reservationId: string;
  code: string;
  status: ReservationStatus;
  visitResult: VisitResult | null;
  visitRecordedAt: Date | null;
  /** 방문 처리를 자동으로 했다(서비스 시작 24시간 뒤, #829): 처리 결과가 있는데 처리한 사람이 비어 있다 */
  visitAuto: boolean;
  cancelledAt: Date | null;
  /** 받지 않은 옵션 환불 신청(S-111 ③)에서 옵션이 거절된 시각. 이의제기 접수 기한에 쓴다. 없으면 null */
  optionRejectedAt: Date | null;
  cancelActor: string | null;
  cancelReason: string | null;
  /** 예약 무효 시각(A-108). 무효가 아니면 null */
  voidedAt: Date | null;
  hoursBeforeStartAtCancel: number | null;
  createdAt: Date;
  customerId: string;
  /** 예약한 계정의 이름 */
  customerName: string;
  customerNickname: string;
  /** 그 예약의 예약자 이름. 원장님이 보는 이름과 같다(#375, #1248) */
  bookerName: string;
  shopId: string;
  shopName: string;
  menuName: string;
  startAt: Date;
  paymentId: string;
  orderStatus: string;
  pgStatus: string | null;
  payMethod: string | null;
  paidAt: Date | null;
  salePrice: number;
  /** 손님이 고른 추가 요금 옵션 줄(S-111 ②, 주문에 복사한 것). 없으면 빈 목록 */
  extraOptions: ExtraOption[];
  /** 고른 옵션 금액 합 */
  optionsAmount: number;
  /** 방문 처리 때 하지 않았다고 뺀 옵션 id와 금액 합 */
  skippedOptionIds: string[];
  skippedOptionsAmount: number;
  couponAmount: number;
  amount: number;
  refunds: RefundRow[];
  /** 이 예약의 이의제기(한 예약에 하나). 없으면 null. 있으면 [이의제기 등록] 대신 그 상세로 보낸다 */
  dispute: { disputeId: string; status: DisputeStatus; outcome: DisputeOutcome | null } | null;
  /** 정산에 묶였는지(정산 줄이 있다). 묶인 뒤에는 노쇼를 되돌리지 않는다(#373 ③, 11/16) */
  settlementBundled: boolean;
};

/** 예약 상세. 없으면 null */
export async function selectReservationDetail(
  db: DbReader,
  reservationId: string,
): Promise<ReservationDetail | null> {
  const [row] = await db
    .select({
      reservationId: reservations.id,
      code: reservations.code,
      status: reservations.status,
      visitResult: reservations.visitResult,
      visitRecordedAt: reservations.visitRecordedAt,
      visitAuto: sql<boolean>`${reservations.visitResult} is not null and ${reservations.visitRecordedBy} is null`,
      cancelledAt: reservations.cancelledAt,
      optionRejectedAt: optionRejectedAt(reservations.id),
      cancelActor: reservations.cancelActor,
      cancelReason: reservations.cancelReason,
      voidedAt: reservations.voidedAt,
      hoursBeforeStartAtCancel: reservations.hoursBeforeStartAtCancel,
      createdAt: reservations.createdAt,
      customerId: customers.id,
      customerName: customers.name,
      customerNickname: customers.nickname,
      bookerName: orderBookerName,
      shopId: shops.id,
      shopName: shops.name,
      menuName: slots.menuName,
      startAt: slots.startAt,
      paymentId: orders.paymentId,
      orderStatus: orders.status,
      pgStatus: orders.pgStatus,
      payMethod: orders.payMethod,
      paidAt: orders.paidAt,
      salePrice: orders.salePrice,
      extraOptions: orders.extraOptions,
      optionsAmount: orders.optionsAmount,
      skippedOptionIds: reservations.skippedOptionIds,
      skippedOptionsAmount: reservations.skippedOptionsAmount,
      couponAmount: orders.couponAmount,
      amount: orders.amount,
      orderId: orders.id,
    })
    .from(reservations)
    .innerJoin(slots, eq(slots.id, reservations.slotId))
    .innerJoin(shops, eq(shops.id, slots.shopId))
    .innerJoin(customers, eq(customers.id, reservations.customerId))
    .innerJoin(orders, eq(orders.id, reservations.orderId))
    .where(eq(reservations.id, reservationId));
  if (!row) return null;

  const refundRows = await db
    .select({
      refundId: refunds.id,
      reason: refunds.reason,
      status: refunds.status,
      band: refunds.band,
      penaltyRate: refunds.penaltyRate,
      refundAmount: refunds.refundAmount,
      penaltyAmount: refunds.penaltyAmount,
      pgCancellationId: refunds.pgCancellationId,
      reviewReason: refunds.reviewReason,
      processedAt: refunds.processedAt,
    })
    .from(refunds)
    .where(eq(refunds.reservationId, reservationId))
    .orderBy(asc(refunds.createdAt));

  const [dispute] = await db
    .select({ disputeId: disputes.id, status: disputes.status, outcome: disputes.outcome })
    .from(disputes)
    .where(eq(disputes.reservationId, reservationId));

  const [bundled] = await db
    .select({ id: settlementItems.id })
    .from(settlementItems)
    .where(eq(settlementItems.orderId, row.orderId))
    .limit(1);

  return {
    ...row,
    // DB의 check 제약이 정해 둔 값만 허용한다
    status: row.status as ReservationStatus,
    visitResult: row.visitResult as VisitResult | null,
    refunds: refundRows,
    dispute: dispute
      ? {
          disputeId: dispute.disputeId,
          status: dispute.status as DisputeStatus,
          outcome: dispute.outcome as DisputeOutcome | null,
        }
      : null,
    settlementBundled: Boolean(bundled),
  };
}

export type SlotDetail = {
  slotId: string;
  shopId: string;
  shopName: string;
  serviceType: string;
  menuName: string;
  menuDescription: string | null;
  startAt: Date;
  endAt: Date;
  durationMinutes: number;
  listPrice: number;
  discountRate: number;
  salePrice: number;
  newCustomerOnly: boolean;
  publishAt: Date;
  status: SlotStatus;
  holdCustomerId: string | null;
  holdExpiresAt: Date | null;
  closedAt: Date | null;
  closeReason: string | null;
  /** 손님이 시간대 매물 안에서 만든 칸이면 그 시간대 */
  windowId: string | null;
  /** 취소된 매물을 재등록한 것이면 원래 매물 */
  relistedFromSlotId: string | null;
  createdAt: Date;
  /** 이 매물의 예약(예약한 순서). 고객 정보는 읽지 않는다 */
  reservations: {
    reservationId: string;
    code: string;
    status: ReservationStatus;
    visitResult: VisitResult | null;
    bookedAt: Date;
  }[];
  /** 이 매물에 남은 운영자 처리 기록(최근 것부터). 이름을 정하지 않은 운영자는 null */
  adminActions: { action: string; memo: string | null; at: Date; adminName: string | null }[];
};

/**
 * 매물 상세(A-103, 11/19 운영자 화면 피드백). 없으면 null.
 * 목록에서 빼는 매물(결제 없이 비운 시간대 칸 등)도 주소로 들어오면 보여 준다(운영자 기록에서 들어올 수 있다)
 */
export async function selectSlotDetail(db: DbReader, slotId: string): Promise<SlotDetail | null> {
  const [row] = await db
    .select({
      slotId: slots.id,
      shopId: shops.id,
      shopName: shops.name,
      serviceType: slots.serviceType,
      menuName: slots.menuName,
      menuDescription: slots.menuDescription,
      startAt: slots.startAt,
      endAt: slots.endAt,
      durationMinutes: slots.durationMinutes,
      listPrice: slots.listPrice,
      discountRate: slots.discountRate,
      salePrice: slots.salePrice,
      newCustomerOnly: slots.newCustomerOnly,
      publishAt: slots.publishAt,
      status: slots.status,
      holdCustomerId: slots.holdCustomerId,
      holdExpiresAt: slots.holdExpiresAt,
      closedAt: slots.closedAt,
      closeReason: slots.closeReason,
      windowId: slots.windowId,
      relistedFromSlotId: slots.relistedFromSlotId,
      createdAt: slots.createdAt,
    })
    .from(slots)
    .innerJoin(shops, eq(shops.id, slots.shopId))
    .where(eq(slots.id, slotId));
  if (!row) return null;

  const [reservationRows, actionRows] = await Promise.all([
    db
      .select({
        reservationId: reservations.id,
        code: reservations.code,
        status: reservations.status,
        visitResult: reservations.visitResult,
        bookedAt: reservations.createdAt,
      })
      .from(reservations)
      .where(eq(reservations.slotId, slotId))
      .orderBy(asc(reservations.createdAt), asc(reservations.code)),
    db
      .select({
        action: adminActions.action,
        memo: adminActions.memo,
        at: adminActions.createdAt,
        adminName: adminProfiles.name,
      })
      .from(adminActions)
      .leftJoin(adminProfiles, eq(adminProfiles.userId, adminActions.adminId))
      .where(and(eq(adminActions.targetType, 'slot'), eq(adminActions.targetId, slotId)))
      .orderBy(desc(adminActions.createdAt), asc(adminActions.id)),
  ]);

  return {
    ...row,
    // DB의 check 제약이 정해 둔 값만 허용한다
    status: row.status as SlotStatus,
    reservations: reservationRows.map((reservation) => ({
      ...reservation,
      status: reservation.status as ReservationStatus,
      visitResult: reservation.visitResult as VisitResult | null,
    })),
    adminActions: actionRows,
  };
}
