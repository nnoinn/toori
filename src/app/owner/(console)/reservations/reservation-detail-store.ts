// 원장님 예약 상세 조회 (DB, O11, S-403). 이 화면에서만 쓰는 서버 코드라 화면 폴더에 둔다.
// 그 샵 매물의 예약만 읽는다(X-102). 다른 샵 예약이나 모양이 틀린 id는 없는 예약과 같게 null이다.
// 예약자 연락처를 읽으니 값을 로그에 남기지 않는다.
// 이의제기(S-407)는 접수 시각·상태·결론만 읽고, 손님이 고른 종류·쓴 내용과 운영자 결론 메모는 읽지 않는다.
// 손님이 고른 추가 요금 옵션(S-111 ②)은 주문에 복사된 줄과 방문 처리 때 뺀 옵션을 같이 읽는다. 결제액·쿠폰은 읽지 않는다.

import 'server-only';

import { and, eq } from 'drizzle-orm';
import { z } from 'zod';

import { getDb } from '@/db';
import {
  type CancelActor,
  customers,
  type DisputeOutcome,
  disputes,
  orders,
  type ReservationStatus,
  reservations,
  slots,
  type VisitResult,
} from '@/db/schema';

import { ownDesignerCondition } from '@/server/auth';
import { orderBookerName, orderBookerPhone } from '@/server/payments/booker';

import type { ShopScope } from '../shop-scope';
import { type ChosenOption, toChosenOptions } from './reservation-detail';
import type { OwnerReservationDispute } from './reservation-dispute';

type Db = Pick<ReturnType<typeof getDb>, 'select'>;

const reservationIdSchema = z.uuid();

export type OwnerReservation = {
  id: string;
  /** 예약번호(8자리) */
  code: string;
  status: ReservationStatus;
  visitResult: VisitResult | null;
  visitRecordedAt: Date | null;
  cancelledAt: Date | null;
  cancelActor: CancelActor | null;
  /** 예약 확정 시각 */
  createdAt: Date;
  slotId: string;
  startAt: Date;
  endAt: Date;
  serviceType: string;
  menuName: string;
  /** 그 예약의 디자이너 이름(S-110, 12/6 nnoinn #618). 매물에 복사된 값이고 이름이 빈 매물은 null */
  designerName: string | null;
  durationMinutes: number;
  listPrice: number;
  discountRate: number;
  /** 판매가. 쿠폰을 써도 원장님 정산은 이 금액 기준이다 */
  salePrice: number;
  /** 손님이 고른 추가 요금 옵션(S-111 ②, 주문에 복사된 순서). 고르지 않았으면 빈 목록 */
  chosenOptions: ChosenOption[];
  /** 고른 옵션 금액 합(할인 없는 정가). 예약 금액 = 판매가 + 이 값 − 뺀 옵션 금액 */
  optionsAmount: number;
  /** 방문 처리 때 하지 않았다고 뺀 옵션 id. 없으면 빈 목록 */
  skippedOptionIds: string[];
  /** 뺀 옵션 금액 합. 손님에게 돌려주고 정산에서 빠진다 */
  skippedOptionsAmount: number;
  newCustomerOnly: boolean;
  /** 그 예약의 예약자 이름. 계정의 이름과 다를 수 있다(#1248). 샵에는 이름과 휴대폰만 주고 닉네임은 읽지 않는다(#375) */
  customerName: string;
  /** 예약 전에 꼭 받지만 W11 전 시드 예약은 비어 있을 수 있다 */
  customerPhone: string | null;
  /** 그 예약의 이의제기(S-407). 없으면 null */
  dispute: OwnerReservationDispute | null;
};

/**
 * 그 샵 매물의 예약 한 건과 예약자 이름·휴대폰. 없거나 다른 샵 예약이거나 id 모양이 틀리면 null.
 * 디자이너에게는 다른 디자이너나 '정하지 않음' 예약도 null이다(있는지도 알려 주지 않는다, MEMBER-07)
 */
export async function selectOwnerReservation(
  db: Db,
  scope: ShopScope,
  reservationId: string,
): Promise<OwnerReservation | null> {
  if (!reservationIdSchema.safeParse(reservationId).success) return null;
  const [row] = await db
    .select({
      id: reservations.id,
      code: reservations.code,
      status: reservations.status,
      visitResult: reservations.visitResult,
      visitRecordedAt: reservations.visitRecordedAt,
      cancelledAt: reservations.cancelledAt,
      cancelActor: reservations.cancelActor,
      createdAt: reservations.createdAt,
      slotId: slots.id,
      startAt: slots.startAt,
      endAt: slots.endAt,
      serviceType: slots.serviceType,
      menuName: slots.menuName,
      designerName: slots.designerName,
      durationMinutes: slots.durationMinutes,
      listPrice: slots.listPrice,
      discountRate: slots.discountRate,
      salePrice: slots.salePrice,
      chosenOptions: orders.extraOptions,
      optionsAmount: orders.optionsAmount,
      skippedOptionIds: reservations.skippedOptionIds,
      skippedOptionsAmount: reservations.skippedOptionsAmount,
      newCustomerOnly: slots.newCustomerOnly,
      customerName: orderBookerName,
      customerPhone: orderBookerPhone,
      disputeStatus: disputes.status,
      disputeOutcome: disputes.outcome,
      disputeReceivedAt: disputes.receivedAt,
      disputeHandledAt: disputes.handledAt,
    })
    .from(reservations)
    .innerJoin(slots, eq(slots.id, reservations.slotId))
    .innerJoin(customers, eq(customers.id, reservations.customerId))
    .innerJoin(orders, eq(orders.id, reservations.orderId))
    // 한 예약에 이의제기는 하나라(disputes_reservation_id_unique) 줄이 늘지 않는다
    .leftJoin(disputes, eq(disputes.reservationId, reservations.id))
    .where(
      and(
        eq(reservations.id, reservationId),
        eq(slots.shopId, scope.shopId),
        ownDesignerCondition(scope, slots.designerId),
      ),
    );
  if (!row) return null;
  const { disputeStatus, disputeOutcome, disputeReceivedAt, disputeHandledAt, ...rest } = row;
  return {
    ...rest,
    // 세 값은 DB 제약(reservations_*_check)으로 정해진 값만 들어간다
    status: row.status as ReservationStatus,
    visitResult: row.visitResult as VisitResult | null,
    cancelActor: row.cancelActor as CancelActor | null,
    chosenOptions: toChosenOptions(row.chosenOptions),
    dispute: toOwnerDispute({
      status: disputeStatus,
      outcome: disputeOutcome,
      receivedAt: disputeReceivedAt,
      handledAt: disputeHandledAt,
    }),
  };
}

/**
 * 이의제기 칸을 원장님에게 보여줄 값으로. 이의제기가 없으면(left join) null.
 * 결론(resolved)이면 결론 종류가 꼭 있다(disputes_outcome_status_check)
 */
function toOwnerDispute(row: {
  status: string | null;
  outcome: string | null;
  receivedAt: Date | null;
  handledAt: Date | null;
}): OwnerReservationDispute | null {
  if (row.status === null || row.receivedAt === null) return null;
  if (row.status === 'resolved' && row.outcome !== null) {
    return {
      status: 'resolved',
      receivedAt: row.receivedAt,
      // 결론 종류는 DB 제약(disputes_outcome_check)으로 정해진 값만 들어간다
      outcome: row.outcome as DisputeOutcome,
      handledAt: row.handledAt,
    };
  }
  return { status: 'open', receivedAt: row.receivedAt };
}
