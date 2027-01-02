// 한 번이라도 입점 승인을 받은 샵인지 (X-210, A-118). 서버에서만 부른다.
// 업종을 바꿔 다시 심사받는 샵(승인 대기)과 탈퇴한 샵은 승인된 적이 있으므로 지금 상태만으로는 알 수 없다.
// 승인할 때마다 남기는 운영자 작업 기록으로 본다(고치거나 지울 수 없다, 0016 트리거).

import 'server-only';

import { and, eq, exists, inArray, or, type SQL } from 'drizzle-orm';

import type { getDb } from '@/db';
import { adminActions, shops } from '@/db/schema';
import { SHOP_AUTO_APPROVE_ACTION } from '@/db/schema/admin';

/** shops를 읽는 조회에 붙이는 조건: 지금 승인된 샵이거나 승인한 기록이 있는 샵 */
export function everApprovedShop(db: Pick<ReturnType<typeof getDb>, 'select'>): SQL | undefined {
  return or(
    eq(shops.status, 'approved'),
    exists(
      db
        .select({ id: adminActions.id })
        .from(adminActions)
        .where(
          and(
            eq(adminActions.targetType, 'shop'),
            eq(adminActions.targetId, shops.id),
            inArray(adminActions.action, ['shop.approve', SHOP_AUTO_APPROVE_ACTION]),
          ),
        ),
    ),
  );
}
