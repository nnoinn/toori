// 운영자 대시보드의 '등록증 가리기 대기' 카드와 모든 운영자 화면 위 한도 경고(A-115 '가리기 대기', #907 12/22 nnoinn). 서버에서만 부른다.
// 정기 작업이 다시 가리고 있는 새 등록증을 이유와 함께 센다. 입점 신청 직후 AI 심사가 확인하는 중(reviewing)인 것은 곧 끝나서 세지 않는다.
// 그만둔 줄·탈퇴한 샵·낡은 줄은 뺀다(docWaitIsOpen). 권한은 부르는 쪽(ensureAdminPage)이 확인한다. 읽기만 한다.

import 'server-only';

import { and, asc, count, eq, ne } from 'drizzle-orm';

import type { getDb } from '@/db';
import { businessDocWaits, shops } from '@/db/schema';
import type { BusinessDocWaitReason } from '@/db/schema/shops';
import { docWaitDeadline } from '@/server/shops/business-doc-wait-rules';
import { docWaitIsOpen } from '@/server/shops/business-doc-wait-store';

type DbReader = Pick<ReturnType<typeof getDb>, 'select'>;

/** 운영자가 볼 대기 이유. reviewing은 세지 않는다 */
export type CountedDocWaitReason = Exclude<BusinessDocWaitReason, 'reviewing'>;

const counted = () => and(docWaitIsOpen(), ne(businessDocWaits.reason, 'ai_limitx' as 'reviewing'));

/** 이유마다 기다리는 등록증 수 */
export async function countDocWaits(db: DbReader): Promise<Record<CountedDocWaitReason, number>> {
  const rows = await db
    .select({ reason: businessDocWaits.reason, count: count() })
    .from(businessDocWaits)
    .innerJoin(shops, eq(shops.id, businessDocWaits.shopId))
    .where(counted())
    .groupBy(businessDocWaits.reason);
  const of = (reason: CountedDocWaitReason) =>
    rows.find((row) => row.reason === reason)?.count ?? 0;
  return { ai_limit: of('ai_limit'), ai_unavailable: of('ai_unavailable') };
}

export type DocWaitShop = {
  shopId: string;
  name: string;
  reason: CountedDocWaitReason;
  /** 이때까지 가리지 못하면 정기 작업이 새 등록증을 지운다 */
  deadline: Date;
};

/** 기다리는 샵을 기한이 가까운 것부터(먼저 올린 것부터) limit곳 */
export async function selectDocWaitShops(db: DbReader, limit: number): Promise<DocWaitShop[]> {
  const rows = await db
    .select({
      shopId: shops.id,
      name: shops.name,
      reason: businessDocWaits.reason,
      uploadedAt: businessDocWaits.uploadedAt,
    })
    .from(businessDocWaits)
    .innerJoin(shops, eq(shops.id, businessDocWaits.shopId))
    .where(counted())
    .orderBy(asc(businessDocWaits.uploadedAt), asc(shops.id))
    .limit(limit);
  return rows.map(({ uploadedAt, reason, ...row }) => ({
    ...row,
    // counted()가 reviewing을 뺐다
    reason: reason as CountedDocWaitReason,
    deadline: docWaitDeadline(uploadedAt),
  }));
}
