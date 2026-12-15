// 받지 않은 옵션 환불 신청(S-111 ③, #825)의 쿼리 조건. 서버에서만 쓴다.
// 정산 묶기·원장님 정산 내역(X-206, S-501), 이의제기 접수 기한(C-507), 손님 탈퇴(#154)가 같은 조건을 쓴다.
//
// - 답을 기다리는 신청(원장님 답 기다림·운영자 확인)이 있는 예약은 이의제기 중처럼 정산하지 않는다(12/10·12/13 nnoinn)
// - 거절된 옵션이 있으면 거절된 때부터 영업일 48시간 안에는 이의제기를 받는다(12/11 nnoinn, disputes/rules.ts disputeDeadline)

import 'server-only';

import { and, type AnyColumn, eq, exists, gte, inArray, type SQL, sql } from 'drizzle-orm';
import { QueryBuilder } from 'drizzle-orm/pg-core';

import { optionRefundRequestItems, optionRefundRequests } from '@/db/schema';
import type { OptionRefundRequestStatus } from '@/db/schema/refunds';

// DB 연결 없이 조건 안의 하위 쿼리만 만든다. 실행할 때 바깥 쿼리와 같은 이름 규칙(snake_case)으로 바뀐다(disputes/conditions.ts와 같다)
const queryBuilder = new QueryBuilder({ casing: 'snake_case' });

/** 답을 기다리는 신청의 상태: 원장님 답 기다림·운영자 확인(option-refund-request-rules.ts isOpenOptionRefund와 같다) */
const OPEN_STATUSES = [
  'pending',
  'admin_review',
] as const satisfies readonly OptionRefundRequestStatus[];

/** 답을 기다리는 신청이다 */
export const isOpenOptionRefundRequest = inArray(optionRefundRequests.status, [...OPEN_STATUSES]);

/** 답을 기다리는 신청 중 그 예약(바깥 쿼리의 예약 id 컬럼) 것 */
const openRequestOf = (reservationId: AnyColumn) =>
  and(eq(optionRefundRequests.reservationId, reservationId), isOpenOptionRefundRequest);

/** 그 예약에 답을 기다리는 신청이 있다 = 정산 보류(이의제기 중과 같다) */
export function hasOpenOptionRefund(reservationId: AnyColumn): SQL {
  return exists(
    queryBuilder
      .select({ one: sql`1` })
      .from(optionRefundRequests)
      .where(openRequestOf(reservationId)),
  );
}

/** 그 예약의 답을 기다리는 신청을 받은 시각(답을 기다리는 신청은 예약 하나에 하나). 없으면 null */
export function openOptionRefundRequestedAt(reservationId: AnyColumn): SQL<Date | null> {
  return sql<Date | null>`(${queryBuilder
    .select({ requestedAt: optionRefundRequests.requestedAt })
    .from(optionRefundRequests)
    .where(openRequestOf(reservationId))})`.mapWith(optionRefundRequests.requestedAt);
}

/**
 * 그 예약에 since(지급일 0시) 뒤에 답한 신청이 있다 = 그 지급일 기준 시각에는 아직 답을 기다리고 있었다.
 * 목요일 묶기가 그 지급일에 넣지 않는다(답하면 돌아오는 지급일, 이의제기 결론 disputeHandledSince와 같은 규칙).
 * 시각은 sql`` 안에 직접 넣지 않고 gte로 넘긴다(#346)
 */
export function optionRefundAnsweredSince(reservationId: AnyColumn, since: Date): SQL {
  return exists(
    queryBuilder
      .select({ one: sql`1` })
      .from(optionRefundRequests)
      .where(
        and(
          eq(optionRefundRequests.reservationId, reservationId),
          gte(optionRefundRequests.answeredAt, since),
        ),
      ),
  );
}

/** 그 예약의 옵션 환불 신청에서 옵션이 거절된 시각(여럿이면 가장 늦은 것). 거절된 옵션이 없으면 null. 이의제기 접수 기한에 쓴다 */
export function optionRejectedAt(reservationId: AnyColumn): SQL<Date | null> {
  return sql<Date | null>`(${queryBuilder
    .select({ rejectedAt: sql`max(${optionRefundRequests.answeredAt})` })
    .from(optionRefundRequests)
    .innerJoin(
      optionRefundRequestItems,
      and(
        eq(optionRefundRequestItems.requestId, optionRefundRequests.id),
        eq(optionRefundRequestItems.result, 'rejected'),
      ),
    )
    .where(eq(optionRefundRequests.reservationId, reservationId))})`.mapWith(
    optionRefundRequests.answeredAt,
  );
}
