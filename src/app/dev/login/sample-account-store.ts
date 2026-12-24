// 샘플 계정의 지금 상태를 개발 DB에서 읽는다 (/dev/login). 이름·전화번호는 읽지 않는다.

import 'server-only';

import { and, eq, inArray, isNull } from 'drizzle-orm';

import type { getDb } from '@/db';
import { customers, designers, owners, profiles, shopMembers, shops } from '@/db/schema';

import type { SampleAccountState } from './sample-accounts';

type DbReader = Pick<ReturnType<typeof getDb>, 'select'>;

/** 이메일 → 지금 상태. 개발 DB에 없는 계정은 결과에 없다. 계정마다 끝나지 않은 연결은 하나라 늘 한 줄이다 */
export async function readSampleAccountStates(
  db: DbReader,
  emails: readonly string[],
): Promise<Map<string, SampleAccountState>> {
  const rows = await db
    .select({
      email: profiles.email,
      customerId: customers.id,
      ownerId: owners.id,
      memberRole: shopMembers.role,
      isManager: shopMembers.isManager,
      shopName: shops.name,
      shopStatus: shops.status,
      designerId: designers.id,
      designerName: designers.name,
    })
    .from(profiles)
    .leftJoin(customers, and(eq(customers.userId, profiles.id), isNull(customers.withdrawnAt)))
    .leftJoin(owners, and(eq(owners.userId, profiles.id), isNull(owners.withdrawnAt)))
    .leftJoin(shopMembers, and(eq(shopMembers.ownerId, owners.id), isNull(shopMembers.endedAt)))
    .leftJoin(shops, eq(shops.id, shopMembers.shopId))
    .leftJoin(designers, eq(designers.id, shopMembers.designerId))
    .where(inArray(profiles.email, [...emails]));

  const states = new Map<string, SampleAccountState>();
  for (const row of rows) {
    if (row.email === null) continue;
    const { shopName, shopStatus, designerId, designerName } = row;
    states.set(row.email, {
      hasCustomer: row.customerId !== null,
      hasOwner: row.ownerId !== null,
      shop:
        shopName === null || shopStatus === null
          ? null
          : {
              name: shopName,
              status: shopStatus as NonNullable<SampleAccountState['shop']>['status'],
              isShopOwner: row.memberRole === 'owner',
              isManager: row.isManager ?? false,
              designer:
                designerId === null || designerName === null
                  ? null
                  : { id: designerId, name: designerName },
            },
    });
  }
  return states;
}
