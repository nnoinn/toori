// 예약 확인 화면(J10)에서만 쓰는 조회. 세션 고객 것만 읽는다(X-102).

import 'server-only';

import { and, desc, eq } from 'drizzle-orm';

import type { getDb } from '@/db';
import { reservations } from '@/db/schema';

type DbReader = Pick<ReturnType<typeof getDb>, 'select'>;

/**
 * 이 매물을 이 고객이 예약했으면 그 예약 id, 아니면 null(#1012 37·40번).
 * 예약 확인 주소를 열었는데 홀딩이 없을 때, 이미 예약했으면(다른 탭에서 결제, 결제 뒤 뒤로 가기, 주소를 다시 엶)
 * 다시 예약하라고 하지 않고 그 예약 상세로 보낸다. 다른 고객의 예약은 보지 않는다
 */
export async function selectMyReservationIdForSlot(
  db: DbReader,
  input: { slotId: string; customerId: string },
): Promise<string | null> {
  const [row] = await db
    .select({ id: reservations.id })
    .from(reservations)
    .where(
      and(eq(reservations.slotId, input.slotId), eq(reservations.customerId, input.customerId)),
    )
    .orderBy(desc(reservations.createdAt))
    .limit(1);
  return row?.id ?? null;
}
