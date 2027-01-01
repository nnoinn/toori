import { and, count, eq, gte, isNull } from 'drizzle-orm';

import type { getDb } from '@/db';
import { shopMembers, shops } from '@/db/schema';

type Db = Pick<ReturnType<typeof getDb>, 'select'>;

/** 내 계정의 역할 표시에 쓰는 샵 이름. 부르는 쪽이 세션의 샵 id를 넘긴다 */
export async function selectShopName(db: Db, shopId: string): Promise<string> {
  const [shop] = await db.select({ name: shops.name }).from(shops).where(eq(shops.id, shopId));
  if (!shop) throw new Error('연결된 샵을 찾지 못했어요');
  return shop.name;
}

/** 이 샵에 지금 연결된 디자이너·매니저 계정이 있는지(탈퇴 안내, S-415). 부르는 쪽이 세션의 샵 id를 넘긴다 */
export async function hasConnectedStaff(db: Db, shopId: string): Promise<boolean> {
  const [staff] = await db
    .select({ count: count() })
    .from(shopMembers)
    .where(
      and(
        eq(shopMembers.shopId, shopId),
        eq(shopMembers.role, 'staff'),
        isNull(shopMembers.endedAt),
      ),
    );
  return staff.count > 0;
}

/**
 * 원장님이 이번에 탈퇴하면서 끝난 디자이너·매니저 연결이 있는지(되살리기 안내, S-415). 지난 탈퇴 때 끝난 연결은 보지 않는다.
 * 부르는 쪽이 세션의 사람이 탈퇴한 기록에서 꺼낸 원장님 계정 id와 탈퇴한 시각을 넘긴다
 */
export async function hadStaffAtWithdrawal(
  db: Db,
  input: { ownerId: string; withdrawnAt: Date },
): Promise<boolean> {
  const [staff] = await db
    .select({ count: count() })
    .from(shopMembers)
    .innerJoin(shops, eq(shops.id, shopMembers.shopId))
    .where(
      and(
        eq(shops.ownerId, input.ownerId),
        eq(shopMembers.role, 'staff'),
        eq(shopMembers.endReason, 'shop_closed'),
        gte(shopMembers.endedAt, input.withdrawnAt),
      ),
    );
  return staff.count > 0;
}
