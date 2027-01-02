// 이의제기로 시작한 뒤에 바뀐 원장님 사정 취소 찾기 (A-104). 서버에서만 부른다.
// 정리 작업이 취소를 끝내거나 빠진 알림을 예약 작업이 다시 보낼 때도 샵에 알려야 해서, 부른 쪽이 넘기지 않고 이의제기 결론에서 읽는다.

import 'server-only';

import { and, eq, type SQL } from 'drizzle-orm';
import type { AnyPgColumn } from 'drizzle-orm/pg-core';

import type { getDb } from '@/db';
import { disputes } from '@/db/schema';

type DbReader = Pick<ReturnType<typeof getDb>, 'select'>;

/** 이 예약의 이의제기(disputes) 결론이 '원장님 사정 취소로 바꿈'이다 */
export function changedToOwnerFault(reservationId: AnyPgColumn | string): SQL | undefined {
  return and(eq(disputes.reservationId, reservationId), eq(disputes.outcome, 'owner_fault_cancel'));
}

/** 이 예약이 이의제기로 원장님 사정 취소가 됐는지. 원장님·매니저·운영자가 시작 전에 취소했으면 false */
export async function isChangedToOwnerFault(db: DbReader, reservationId: string): Promise<boolean> {
  const rows = await db
    .select({ id: disputes.id })
    .from(disputes)
    .where(changedToOwnerFault(reservationId));
  return rows.length > 0;
}
