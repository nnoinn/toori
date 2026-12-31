// 정산할 금액이 없어진 예약(무효 A-108, 시작한 뒤의 원장님 사정 취소 A-104)의 정산 줄 치우기. 서버에서만 부른다. 끝내는 트랜잭션 안에서 부른다.

import 'server-only';

import { and, eq, isNotNull, isNull } from 'drizzle-orm';

import type { getDb } from '@/db';
import { settlementItems } from '@/db/schema';

type Tx = Pick<ReturnType<typeof getDb>, 'select' | 'delete'>;

/**
 * 아직 묶이지 않은 정산 줄을 지운다(기준 금액 0이라 줄이 없어야 한다). 묶인 줄은 지우지 않고 true를 준다.
 * 시작할 때 막지만 정산 묶기와 겹치면 생길 수 있어서, 부른 쪽이 로그로 알린다
 */
export async function removeUnbundledSettlementItems(tx: Tx, orderId: string): Promise<boolean> {
  await tx
    .delete(settlementItems)
    .where(and(eq(settlementItems.orderId, orderId), isNull(settlementItems.settlementId)));
  const [bundled] = await tx
    .select({ id: settlementItems.id })
    .from(settlementItems)
    .where(and(eq(settlementItems.orderId, orderId), isNotNull(settlementItems.settlementId)))
    .limit(1);
  return bundled !== undefined;
}
