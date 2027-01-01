// 운영자의 고객 이름 고치기(#1248) 저장. 서버에서만 부른다.

import 'server-only';

import { and, eq, isNull } from 'drizzle-orm';

import type { getDb } from '@/db';
import { customers } from '@/db/schema';

import { recordAdminAction } from './action-store';
import { CUSTOMER_NAME_ACTION, CUSTOMER_TARGET_TYPE } from './customer-name-rules';

type Db = Pick<ReturnType<typeof getDb>, 'transaction'>;

export type CustomerNameChange = {
  adminId: string;
  customerId: string;
  /** 운영자가 화면에서 본 지금 이름 */
  seenName: string;
  name: string;
  reason: string;
};

/**
 * 이름을 고치고 처리 기록을 한 트랜잭션에 남긴다. 기록에는 사유만 남기고 이름은 남기지 않는다.
 * 운영자가 본 이름이 지금 이름일 때만 고친다. 둘이 같은 순간에 고쳐도 먼저 저장한 이름이 덮이지 않는다
 */
export async function saveCustomerName(
  db: Db,
  input: CustomerNameChange,
): Promise<'saved' | 'CUSTOMER_NOT_FOUND' | 'WITHDRAWN' | 'NAME_CHANGED'> {
  return db.transaction(async (tx) => {
    const saved = await tx
      .update(customers)
      .set({ name: input.name })
      .where(
        and(
          eq(customers.id, input.customerId),
          eq(customers.name, input.seenName),
          isNull(customers.withdrawnAt),
        ),
      )
      .returning({ id: customers.id });
    if (saved.length > 0) {
      await recordAdminAction(tx, {
        adminId: input.adminId,
        action: CUSTOMER_NAME_ACTION,
        targetType: CUSTOMER_TARGET_TYPE,
        targetId: input.customerId,
        memo: input.reason,
      });
      return 'saved';
    }

    const [customer] = await tx
      .select({ withdrawnAt: customers.withdrawnAt })
      .from(customers)
      .where(eq(customers.id, input.customerId));
    if (!customer) return 'CUSTOMER_NOT_FOUND';
    return customer.withdrawnAt ? 'WITHDRAWN' : 'NAME_CHANGED';
  });
}
