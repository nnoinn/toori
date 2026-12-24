// 방문 처리를 하지 않은 예약의 자동 처리와 처리 알림 (DB, S-405 ②, #829 12/10 nnoinn). 서버에서만 부른다.
// 예약 작업(/api/cron/reminders)이 5분마다 auto-visit.ts를 거쳐 부른다. 규칙(시각·문구)은 auto-visit-rules.ts에 있다.

import 'server-only';

import { and, asc, eq, gt, inArray, isNull, lte, notExists, sql } from 'drizzle-orm';

import type { getDb } from '@/db';
import {
  agreedCancelRequests,
  notifications,
  owners,
  refunds,
  reservations,
  shops,
  slots,
} from '@/db/schema';
import type { PausedPeriod } from '@/server/maintenance/extend';
import { CANCEL_REFUND_REASONS } from '@/server/refunds/refund-store';

import { autoVisitStartCutoff, VISIT_PROMPT_DEDUPE_PREFIX } from './auto-visit-rules';
import { recordVisitInTx } from './visit-store';

type Db = ReturnType<typeof getDb>;
type DbReader = Pick<Db, 'select'>;
type DbWriter = Pick<Db, 'select' | 'update' | 'insert'>;

/** 방문 처리 알림 한 건에 쓰는 값. 손님 이름·전화번호는 읽지 않는다 */
export type DueVisitPrompt = {
  reservationId: string;
  shopId: string;
  designerId: string | null;
  menuName: string;
  startAt: Date;
};

/** 손님 답을 기다리는 합의 후 취소 요청(X-208)이 있다. 그동안은 알리지도 자동 처리하지도 않는다(🟡 #829) */
function agreedCancelPending(db: DbReader) {
  return db
    .select({ one: sql`1` })
    .from(agreedCancelRequests)
    .where(
      and(
        eq(agreedCancelRequests.reservationId, reservations.id),
        eq(agreedCancelRequests.status, 'requested'),
      ),
    );
}

/** 취소·무효 환불이 진행 중이다. 방문 처리 저장(recordVisitInTx)도 막으므로 자동 처리 차례에서 뺀다 */
function cancelRefundPending(db: DbReader) {
  return db
    .select({ one: sql`1` })
    .from(refunds)
    .where(
      and(
        eq(refunds.reservationId, reservations.id),
        inArray(refunds.reason, [...CANCEL_REFUND_REASONS, 'void']),
        eq(refunds.status, 'requested'),
      ),
    );
}

/**
 * 지금 방문 처리 알림을 보낼 예약(받는 사람은 그 매물의 디자이너·원장님·매니저, 연결 35). 서비스가 일찍 끝난 것부터.
 * - 예정(아직 방문 완료·노쇼로 처리하지 않음)이고 무효가 아님
 * - 서비스가 끝났고(끝나는 시각 ≤ 지금) 아직 자동 처리 시각 전(시작 + AUTO_VISIT_AFTER_HOURS > 지금).
 *   작업이 멈췄다 돌아와도 이미 자동 처리할 예약에는 보내지 않는다
 * - 손님 답을 기다리는 합의 후 취소 요청이 없고, 원장님에게 아직 보내지 않음(디자이너만 받고 멈췄으면 다음에 다시 보내고, 받은 사람에게는 또 가지 않는다). 탈퇴한 원장님 계정은 뺀다
 */
export async function readDueVisitPrompts(
  db: DbReader,
  input: { now: Date; limit: number; periods?: readonly PausedPeriod[] },
): Promise<DueVisitPrompt[]> {
  const { now, limit, periods } = input;
  const sent = db
    .select({ one: sql`1` })
    .from(notifications)
    .where(
      and(
        eq(notifications.dedupeKey, sql`${VISIT_PROMPT_DEDUPE_PREFIX} || ${reservations.id}::text`),
        eq(notifications.userId, owners.userId),
        eq(notifications.accountType, 'owner'),
      ),
    );
  return db
    .select({
      reservationId: reservations.id,
      shopId: slots.shopId,
      designerId: slots.designerId,
      menuName: slots.menuName,
      startAt: slots.startAt,
    })
    .from(reservations)
    .innerJoin(slots, eq(slots.id, reservations.slotId))
    .innerJoin(shops, eq(shops.id, slots.shopId))
    .innerJoin(owners, eq(owners.id, shops.ownerId))
    .where(
      and(
        eq(reservations.status, 'confirmed'),
        isNull(reservations.visitResult),
        isNull(reservations.voidedAt),
        isNull(owners.withdrawnAt),
        lte(slots.endAt, now),
        gt(slots.startAt, autoVisitStartCutoff(now, periods)),
        notExists(agreedCancelPending(db)),
        notExists(sent),
      ),
    )
    .orderBy(asc(slots.endAt), asc(reservations.id))
    .limit(limit);
}

/**
 * 지금 방문 완료로 자동 처리할 예약 id. 서비스가 일찍 시작한 것부터.
 * 예정(아직 처리하지 않음)이고 무효가 아니고, 시작 + AUTO_VISIT_AFTER_HOURS ≤ 지금이고,
 * 손님 답을 기다리는 합의 후 취소 요청과 진행 중인 취소·무효 환불이 없는 예약
 */
export async function readDueAutoVisits(
  db: DbReader,
  input: { now: Date; limit: number; periods?: readonly PausedPeriod[] },
): Promise<string[]> {
  const rows = await db
    .select({ reservationId: reservations.id })
    .from(reservations)
    .innerJoin(slots, eq(slots.id, reservations.slotId))
    .where(
      and(
        eq(reservations.status, 'confirmed'),
        isNull(reservations.visitResult),
        isNull(reservations.voidedAt),
        lte(slots.startAt, autoVisitStartCutoff(input.now, input.periods)),
        notExists(agreedCancelPending(db)),
        notExists(cancelRefundPending(db)),
      ),
    )
    .orderBy(asc(slots.startAt), asc(reservations.id))
    .limit(input.limit);
  return rows.map((row) => row.reservationId);
}

/** 자동 처리 한 건의 결과. skipped는 그사이 처리·취소됐거나 합의 후 취소 요청·환불이 생겨서 바꾸지 않음 */
export type AutoVisitOutcome = 'recorded' | 'skipped';

/**
 * 예약 하나를 방문 완료로 자동 처리한다. 트랜잭션 안에서 부른다.
 * 예약 줄을 잠근 뒤 다시 본다: 합의 후 취소 요청은 같은 줄을 잠근 뒤 넣으므로, 잠근 지금 요청이 없으면 겹치지 않는다.
 * 저장은 원장님 처리와 같은 recordVisitInTx라 시작 전·이미 처리함·취소 환불 진행 중 막기가 같다. 처리한 사람은 비운다(자동).
 * 하지 않은 옵션은 빼지 않는다(손님 신청 S-111 ③이나 이의제기로 돌려준다)
 */
export async function autoRecordVisitInTx(
  tx: DbWriter,
  input: { reservationId: string; now: Date; periods?: readonly PausedPeriod[] },
): Promise<AutoVisitOutcome> {
  const [target] = await tx
    .select({
      shopId: slots.shopId,
      status: reservations.status,
      visitResult: reservations.visitResult,
      voidedAt: reservations.voidedAt,
      startAt: slots.startAt,
    })
    .from(reservations)
    .innerJoin(slots, eq(slots.id, reservations.slotId))
    .where(eq(reservations.id, input.reservationId))
    .for('update', { of: reservations });
  if (
    !target ||
    target.status !== 'confirmed' ||
    target.visitResult !== null ||
    target.voidedAt !== null ||
    target.startAt > autoVisitStartCutoff(input.now, input.periods)
  ) {
    return 'skipped';
  }
  const [pending] = await tx
    .select({ id: agreedCancelRequests.id })
    .from(agreedCancelRequests)
    .where(
      and(
        eq(agreedCancelRequests.reservationId, input.reservationId),
        eq(agreedCancelRequests.status, 'requested'),
      ),
    )
    .limit(1);
  if (pending) return 'skipped';

  const recorded = await recordVisitInTx(tx, {
    shopId: target.shopId,
    reservationId: input.reservationId,
    result: 'visited',
    recordedBy: null,
    now: input.now,
  });
  return recorded.ok ? 'recorded' : 'skipped';
}
