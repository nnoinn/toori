// 내 예약 목록·상세 조회 (J12, C-501·C-502). 이 화면에서만 쓰는 서버 코드라 화면 폴더에 둔다.
// 본인 예약만 본다(X-102). 화면에서 부르는 함수는 첫 줄에서 requireCustomer로 확인한다.
// select…는 DB를 받아서 테스트(withRollback)에서도 같은 조회를 쓸 수 있게 했다.

import 'server-only';

import { and, asc, desc, eq, sql } from 'drizzle-orm';
import { z } from 'zod';

import { getDb } from '@/db';
import {
  agreedCancelRequests,
  customers,
  orders,
  refunds,
  reservations,
  shops,
  slots,
} from '@/db/schema';
import type { ReservationStatus, VisitResult } from '@/db/schema/payments';
import type { AgreedCancelRequestStatus, RefundReason } from '@/db/schema/refunds';
import type { ExtraOption } from '@/db/schema/shops';
import type { Result } from '@/lib/result';
import { fail, ok } from '@/lib/result';
import { getRequestNow } from '@/lib/request-time';
import { requireCustomer } from '@/server/auth';

import type { MyRefund } from './[reservationId]/refund-history';
import { hasPendingAgreedCancel } from './agreed-cancel-badge';
import { statusOfTab, type ReservationTab } from './reservation-tabs';

type DbReader = Pick<ReturnType<typeof getDb>, 'select'>;

export type MyReservationItem = {
  reservationId: string;
  code: string;
  shopName: string;
  menuName: string;
  /**
   * 디자이너 이름(S-110, 12/6 nnoinn). 원장님이 매물을 올릴 때 메뉴에서 옮겨 적은 값이고, 시간대에서 예약한 매물은 고른 서비스의 이름이다.
   * 비어 있으면 null이고 화면에 보이지 않는다
   */
  designerName: string | null;
  /** ISO */
  startAt: string;
  /** 실제 결제액 */
  amount: number;
  /** 노쇼로 끝난 예약(endedAsNoShow). 무효가 됐는지는 화면이 따로 본다(showsNoShow) */
  noShow: boolean;
  /** 운영자가 무효로 처리한 예약(A-108). 탭은 상태대로이고 "무효" 이름표를 붙인다(#528) */
  voided: boolean;
  /** 취소 시각(ISO). 취소 탭에서만 */
  cancelledAt: string | null;
};

/** 내 예약 목록 한 줄. 카드에 끝나는 시각도 보여준다(원장님 대시보드 매물 줄처럼, #359 2번) */
export type MyReservationListItem = MyReservationItem & {
  /** 서비스 끝 시각(ISO) */
  endAt: string;
  /** 원장님의 합의 후 취소 요청에 아직 답하지 않음(카드 뱃지, #359 3번. 예약 상세 요청 카드와 같은 기준) */
  agreedCancelPending: boolean;
  /** 고른 추가 요금 옵션(S-111 ②). 결제할 때 주문에 복사한 줄이라 원장님이 메뉴를 고쳐도 그대로다. 없으면 빈 목록 */
  extraOptions: ExtraOption[];
};

/** 그 예약의 가장 최근 합의 후 취소 요청의 한 칸(예약 상세 readLatestAgreedCancelRequest와 같은 "가장 최근") */
function latestRequestColumn(
  column: typeof agreedCancelRequests.status | typeof agreedCancelRequests.expiresAt,
) {
  return sql`(select ${column} from ${agreedCancelRequests} where ${agreedCancelRequests.reservationId} = ${reservations.id} order by ${agreedCancelRequests.requestedAt} desc limit 1)`;
}

export type MyReservationDetail = MyReservationItem & {
  status: 'confirmed' | 'completed' | 'cancelled';
  shop: {
    shopId: string;
    name: string;
    roadAddress: string;
    addressDetail: string | null;
    phone: string;
    /** 샵 위치(작은 지도, 예약 완료 화면 C-405) */
    lat: number;
    lng: number;
  };
  durationMinutes: number;
  /** 예약한 샵에 주는 예약자 정보(#375, 11/13): 이름과 휴대폰 번호만. 닉네임은 주지 않는다 */
  booker: {
    name: string;
    /** 내 정보에서 지웠으면 null */
    phone: string | null;
  };
  payment: {
    salePrice: number;
    /** 고른 추가 요금 옵션(S-111 ②, 주문에 복사한 줄, 할인 없는 정가). 없으면 빈 목록 */
    extraOptions: ExtraOption[];
    /** 원장님이 방문 처리 때 하지 않았다고 뺀 옵션 id(고른 옵션 중). 없으면 빈 목록 */
    skippedOptionIds: string[];
    couponAmount: number;
    /** 실제 결제액 = 할인가 + 고른 옵션 − 쿠폰 */
    amount: number;
    /** ISO */
    paidAt: string | null;
  };
  /** 끝난 환불들(처리 순). 고객 취소로 일부 돌려받은 뒤 무효가 되면 두 건이다(VOID-02) */
  refunds: MyRefund[];
};

const iso = (date: Date | null) => (date ? date.toISOString() : null);

/**
 * 노쇼로 끝난 예약인지. 노쇼로 처리한 뒤 원장님 사정이 확인되면 운영자가 예약을 원장님 사정 취소로 바꾸는데(A-104),
 * 노쇼 기록은 지우지 않는다. 손님은 전액을 돌려받으므로, 취소된 예약은 그 기록이 남아 있어도 노쇼로 보지 않는다(#1244)
 */
function endedAsNoShow(row: { status: string; visitResult: string | null }): boolean {
  return row.visitResult === 'no_show' && row.status !== 'cancelled';
}

/** 그 고객의 한 탭 예약. 예정은 가까운 순, 이용 완료는 최근 이용 순, 취소는 최근 취소 순. now는 합의 후 취소 요청 답 기한 기준 */
export async function selectMyReservations(
  db: DbReader,
  customerId: string,
  tab: ReservationTab,
  now: Date,
): Promise<MyReservationListItem[]> {
  const order =
    tab === 'upcoming'
      ? [asc(slots.startAt)]
      : tab === 'completed'
        ? [desc(slots.startAt)]
        : [desc(reservations.cancelledAt)];

  const rows = await db
    .select({
      reservationId: reservations.id,
      code: reservations.code,
      status: reservations.status,
      visitResult: reservations.visitResult,
      cancelledAt: reservations.cancelledAt,
      voidedAt: reservations.voidedAt,
      requestStatus: latestRequestColumn(agreedCancelRequests.status).mapWith(
        agreedCancelRequests.status,
      ),
      requestExpiresAt: latestRequestColumn(agreedCancelRequests.expiresAt).mapWith(
        agreedCancelRequests.expiresAt,
      ),
      shopName: shops.name,
      menuName: slots.menuName,
      designerName: slots.designerName,
      startAt: slots.startAt,
      endAt: slots.endAt,
      amount: orders.amount,
      extraOptions: orders.extraOptions,
    })
    .from(reservations)
    .innerJoin(slots, eq(slots.id, reservations.slotId))
    .innerJoin(shops, eq(shops.id, slots.shopId))
    .innerJoin(orders, eq(orders.id, reservations.orderId))
    .where(and(eq(reservations.customerId, customerId), eq(reservations.status, statusOfTab(tab))))
    .orderBy(...order, asc(reservations.id));

  return rows.map((row) => ({
    reservationId: row.reservationId,
    code: row.code,
    shopName: row.shopName,
    menuName: row.menuName,
    designerName: row.designerName,
    startAt: row.startAt.toISOString(),
    endAt: row.endAt.toISOString(),
    amount: row.amount,
    extraOptions: row.extraOptions,
    noShow: endedAsNoShow(row),
    voided: row.voidedAt !== null,
    cancelledAt: iso(row.cancelledAt),
    agreedCancelPending: hasPendingAgreedCancel(
      row.requestStatus && row.requestExpiresAt
        ? {
            status: row.requestStatus as AgreedCancelRequestStatus,
            expiresAt: row.requestExpiresAt,
          }
        : null,
      // DB 검사 조건이 정해진 값만 허용한다
      {
        status: row.status as ReservationStatus,
        visitResult: row.visitResult as VisitResult | null,
      },
      now,
    ),
  }));
}

/** 그 고객의 예약 하나. 다른 고객 예약이거나 없으면 null */
export async function selectMyReservationDetail(
  db: DbReader,
  customerId: string,
  reservationId: string,
): Promise<MyReservationDetail | null> {
  const [row] = await db
    .select({
      reservationId: reservations.id,
      code: reservations.code,
      status: reservations.status,
      visitResult: reservations.visitResult,
      cancelledAt: reservations.cancelledAt,
      voidedAt: reservations.voidedAt,
      shopId: shops.id,
      shopName: shops.name,
      roadAddress: shops.roadAddress,
      addressDetail: shops.addressDetail,
      phone: shops.phone,
      lat: sql<number>`ST_Y(${shops.location}::geometry)`.mapWith(Number),
      lng: sql<number>`ST_X(${shops.location}::geometry)`.mapWith(Number),
      menuName: slots.menuName,
      designerName: slots.designerName,
      startAt: slots.startAt,
      durationMinutes: slots.durationMinutes,
      salePrice: orders.salePrice,
      extraOptions: orders.extraOptions,
      skippedOptionIds: reservations.skippedOptionIds,
      couponAmount: orders.couponAmount,
      amount: orders.amount,
      paidAt: orders.paidAt,
      bookerName: customers.name,
      bookerPhone: customers.phone,
    })
    .from(reservations)
    .innerJoin(slots, eq(slots.id, reservations.slotId))
    .innerJoin(shops, eq(shops.id, slots.shopId))
    .innerJoin(orders, eq(orders.id, reservations.orderId))
    .innerJoin(customers, eq(customers.id, reservations.customerId))
    .where(and(eq(reservations.id, reservationId), eq(reservations.customerId, customerId)))
    .limit(1);
  if (!row) return null;

  // 환불은 예약 하나에 보통 하나지만, 고객 취소 뒤 무효면 두 건이다(처리 순으로 모두). 진행 중(requested)인 기록은 아직 환불 내역이 아니다
  const refundRows = await db
    .select({
      reason: refunds.reason,
      refundAmount: refunds.refundAmount,
      penaltyAmount: refunds.penaltyAmount,
      penaltyRate: refunds.penaltyRate,
      processedAt: refunds.processedAt,
    })
    .from(refunds)
    .where(and(eq(refunds.reservationId, row.reservationId), eq(refunds.status, 'done')))
    .orderBy(asc(refunds.processedAt), asc(refunds.id));

  return {
    reservationId: row.reservationId,
    code: row.code,
    status: row.status as MyReservationDetail['status'],
    shopName: row.shopName,
    menuName: row.menuName,
    designerName: row.designerName,
    startAt: row.startAt.toISOString(),
    amount: row.amount,
    noShow: endedAsNoShow(row),
    voided: row.voidedAt !== null,
    cancelledAt: iso(row.cancelledAt),
    shop: {
      shopId: row.shopId,
      name: row.shopName,
      roadAddress: row.roadAddress,
      addressDetail: row.addressDetail,
      phone: row.phone,
      lat: row.lat,
      lng: row.lng,
    },
    durationMinutes: row.durationMinutes,
    booker: { name: row.bookerName, phone: row.bookerPhone },
    payment: {
      salePrice: row.salePrice,
      extraOptions: row.extraOptions,
      skippedOptionIds: row.skippedOptionIds,
      couponAmount: row.couponAmount,
      amount: row.amount,
      paidAt: iso(row.paidAt),
    },
    // 끝난(done) 환불은 DB 검사 조건상 처리 시각이 있다
    refunds: refundRows.flatMap((refund) =>
      refund.processedAt
        ? [
            {
              // DB 검사 조건이 정해진 값만 허용한다
              reason: refund.reason as RefundReason,
              refundAmount: refund.refundAmount,
              penaltyAmount: refund.penaltyAmount,
              penaltyRate: refund.penaltyRate,
              processedAt: refund.processedAt.toISOString(),
            },
          ]
        : [],
    ),
  };
}

/** 화면용: 지금 들어온 고객의 한 탭 예약 */
export async function getMyReservations(
  tab: ReservationTab,
): Promise<Result<MyReservationListItem[]>> {
  const auth = await requireCustomer();
  if (!auth.ok) return auth;
  return ok(await selectMyReservations(getDb(), auth.data.customerId, tab, await getRequestNow()));
}

const reservationIdSchema = z.uuid();

/** 화면용: 지금 들어온 고객의 예약 하나. 주소가 이상하거나 본인 예약이 아니면 NOT_FOUND */
export async function getMyReservationDetail(
  reservationId: string,
): Promise<Result<MyReservationDetail>> {
  const auth = await requireCustomer();
  if (!auth.ok) return auth;
  if (!reservationIdSchema.safeParse(reservationId).success) {
    return fail('NOT_FOUND', '예약을 찾을 수 없어요');
  }
  const detail = await selectMyReservationDetail(getDb(), auth.data.customerId, reservationId);
  return detail ? ok(detail) : fail('NOT_FOUND', '예약을 찾을 수 없어요');
}
