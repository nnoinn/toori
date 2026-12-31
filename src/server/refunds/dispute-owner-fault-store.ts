// 시작한 뒤에 확인된 원장님 사정 취소(이의제기 결론 [원장님 사정 취소로 바꿈], A-104)의 DB 읽기·시작 저장. 서버에서만 부른다.
// 무효(void-store.ts)와 같은 방식이다: 포트원을 부르기 전에 진행 중(requested, reason owner_fault) 기록과 운영자 처리 기록을 한 트랜잭션에서
// 남긴다. 끝내기는 원장님 사정 취소와 같은 함수(finish-cancel.ts finishCancel)이고, 이의제기 결론은 거기서 같이 기록한다(owner-fault-store.ts).

import 'server-only';

import { eq, sql } from 'drizzle-orm';

import type { getDb } from '@/db';
import { disputes, refunds, reservations, settlementItems } from '@/db/schema';
import type { DisputeStatus } from '@/db/schema/admin';
import type { CancelActor } from '@/db/schema/payments';
import { recordAdminAction } from '@/server/admin/action-store';

import {
  ownerFaultChangeBlock,
  type OwnerFaultChangeBlock,
  ownerFaultChangeRequest,
  type OwnerFaultChangeState,
} from './owner-fault-rules';
import { OWNER_FAULT_CHANGE_ACTION } from './owner-fault-store';
import {
  readRefundTargetById,
  type RefundTarget,
  type RequestedCancel,
  requestCancelRefund,
} from './refund-store';

type Db = ReturnType<typeof getDb>;
type DbReader = Pick<Db, 'select'>;

/** 원장님 사정 취소로 바꿀 이의제기와 그 예약 */
export type OwnerFaultChange = {
  disputeId: string;
  /** 환불 진행(cancel-flow.ts)에 넘길 예약 값. requested는 진행 중인 원장님 사정 취소만 넣는다 */
  target: RefundTarget;
  state: OwnerFaultChangeState;
};

/** 이의제기와 예약을 읽는다. 없으면 null */
export async function readOwnerFaultChange(
  db: DbReader,
  disputeId: string,
): Promise<OwnerFaultChange | null> {
  const [row] = await db
    .select({
      disputeStatus: disputes.status,
      reservationId: reservations.id,
      cancelActor: reservations.cancelActor,
      voidedAt: reservations.voidedAt,
      settlementBundled: sql<boolean>`exists (select 1 from ${settlementItems} s where s.order_id = ${reservations.orderId} and s.settlement_id is not null)`,
      otherRefundInProgress: sql<boolean>`exists (select 1 from ${refunds} r where r.reservation_id = ${reservations.id} and r.status = 'requested' and r.reason <> 'owner_fault')`,
    })
    .from(disputes)
    .innerJoin(reservations, eq(reservations.id, disputes.reservationId))
    .where(eq(disputes.id, disputeId));
  if (!row) return null;
  const target = await readRefundTargetById(row.reservationId, db);
  if (!target) return null;
  return {
    disputeId,
    target: { ...target, requested: ownRequest(target.requested) },
    // DB의 check 제약이 정해 둔 값만 허용한다
    state: {
      disputeStatus: row.disputeStatus as DisputeStatus,
      status: target.status,
      cancelActor: row.cancelActor as CancelActor | null,
      voidedAt: row.voidedAt,
      settlementBundled: row.settlementBundled,
      otherRefundInProgress: row.otherRefundInProgress,
    },
  };
}

const ownRequest = (requested: RequestedCancel | null) =>
  requested?.reason === 'owner_fault' ? requested : null;

/**
 * 바꾸기를 시작한다: 예약 줄을 잠그고 다시 확인한 뒤 진행 중 환불 기록과 운영자 처리 기록(메모 = 결론 메모)을 같은 트랜잭션에서 남긴다.
 * 이 기록을 보고 정리 작업이 마무리하므로 처리 기록은 시작할 때 남긴다(무효와 같다). 막히면 그 이유, 시작했으면 저장한 환불
 */
export async function startOwnerFaultChange(
  db: Db,
  input: {
    disputeId: string;
    reservationId: string;
    memo: string;
    adminId: string;
    now: Date;
  },
): Promise<RequestedCancel | OwnerFaultChangeBlock> {
  return db.transaction(async (tx) => {
    // 방문·노쇼 처리, 무효 시작, 다른 결론 기록도 예약 줄을 잠근다. 잠근 뒤에 읽어야 그쪽이 방금 바꾼 것이 보인다
    await tx
      .select({ id: reservations.id })
      .from(reservations)
      .where(eq(reservations.id, input.reservationId))
      .for('update');
    const change = await readOwnerFaultChange(tx, input.disputeId);
    if (!change) throw new Error(`원장님 사정 취소로 바꿀 이의제기가 없어요: ${input.disputeId}`);
    const blocked = ownerFaultChangeBlock(change.state);
    if (blocked) return blocked;
    // 다른 운영자가 먼저 시작했다
    if (change.target.requested) return 'REFUND_IN_PROGRESS';
    const requested = ownerFaultChangeRequest(change.target, input.now);
    const started = await requestCancelRefund(tx, {
      reservationId: change.target.reservationId,
      orderId: change.target.orderId,
      processedBy: input.adminId,
      ...requested,
    });
    // 예약 줄을 잠그지 않는 고객 취소·옵션 환불이 그 사이 진행 중 기록을 넣었다
    if (!started) return 'REFUND_IN_PROGRESS';
    await recordAdminAction(tx, {
      adminId: input.adminId,
      action: OWNER_FAULT_CHANGE_ACTION,
      targetType: 'dispute',
      targetId: input.disputeId,
      memo: input.memo,
    });
    return requested;
  });
}
