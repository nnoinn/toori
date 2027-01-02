// 샵에서 누가 원장님 사정 취소를 눌렀는지 찾기 (S-415, MEMBER-23). 서버에서만 부른다.
// 환불이 늦으면 정리 작업이 취소를 끝내고, 빠진 알림은 예약 작업이 다시 보낸다. 그때는 누가 취소를 눌렀는지 모르므로 샵 작업 기록에서 읽는다.

import 'server-only';

import { and, eq, type SQL, sql } from 'drizzle-orm';
import type { AnyPgColumn } from 'drizzle-orm/pg-core';

import type { getDb } from '@/db';
import { refunds, shopActions } from '@/db/schema';
import type { ShopActionName } from '@/server/shop-actions/names';

import { SHOP_CANCEL_ROLES, type ShopCancelRole } from './booking-alert-keys';

type DbReader = Pick<ReturnType<typeof getDb>, 'select'>;

const OWNER_FAULT_ACTION: ShopActionName = 'reservation.owner_fault_cancel';

/**
 * 이 환불(refunds)을 샵에서 시작했다는 샵 작업 기록(shop_actions)인지. 누가 했는지는 그 기록의 actorRole·actorOwnerId다.
 * 환불이 거절되면 환불은 지워지고 기록만 남는다. 그 뒤 다른 사람이나 운영자가 다시 취소한 것과 헷갈리지 않게 시작한 시각까지 맞춰 본다
 */
export function startedInShop(shopId: AnyPgColumn | string): SQL | undefined {
  return and(
    eq(shopActions.shopId, shopId),
    eq(shopActions.targetId, refunds.reservationId),
    eq(shopActions.action, OWNER_FAULT_ACTION),
    sql`(${shopActions.detail} ->> 'requestedAt')::timestamptz = ${refunds.createdAt}`,
  );
}

/** 이 예약을 원장님 사정으로 취소한 사람(원장님 쪽 계정 id와 역할). 운영자가 했으면 null */
export async function readShopCanceller(
  db: DbReader,
  { reservationId, shopId }: { reservationId: string; shopId: string },
): Promise<{ ownerId: string; role: ShopCancelRole } | null> {
  const [row] = await db
    .select({ ownerId: shopActions.actorOwnerId, role: shopActions.actorRole })
    .from(refunds)
    .innerJoin(shopActions, startedInShop(shopId))
    .where(eq(refunds.reservationId, reservationId));
  const role = SHOP_CANCEL_ROLES.find((each) => each === row?.role);
  return row && role ? { ownerId: row.ownerId, role } : null;
}
