// 활동이 줄어든 샵(A-112) 서버 함수가 쓰는 DB 읽기. 서버에서만 부른다.

import 'server-only';

import { and, eq } from 'drizzle-orm';

import type { getDb } from '@/db';
import { shops } from '@/db/schema';

type DbReader = Pick<ReturnType<typeof getDb>, 'select'>;

/** 승인된 샵의 원장님(owners.id). 없거나 승인된 샵이 아니면(승인 대기·반려·탈퇴) null */
export async function readApprovedShopOwner(
  db: DbReader,
  shopId: string,
): Promise<{ ownerId: string } | null> {
  const [row] = await db
    .select({ ownerId: shops.ownerId })
    .from(shops)
    .where(and(eq(shops.id, shopId), eq(shops.status, 'approved')))
    .limit(1);
  return row ?? null;
}
