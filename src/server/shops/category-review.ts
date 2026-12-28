// 업종을 바꾼 샵의 입점 심사를 다시 하기 (A-115 '업종을 바꾸면 다시 심사', AIREVIEW-13, 12/25 nnoinn, #1023). 서버에서만 부른다.
// - reviewAgainForCategory: 업종을 바꾸는 저장(원장님 샵 정보)과 같은 트랜잭션에서 샵을 승인 대기로 돌리고 기록을 남긴다
// - categoryBeforeReview: 처음 신청인지, 승인된 뒤 업종을 바꿔서 다시 심사받는지 가른다. 샵 작업 기록으로 보고 따로 저장하지 않는다
// 권한은 부르는 쪽이 확인한다(업종은 원장님만 바꾼다, S-415).

import 'server-only';

import { and, desc, eq, inArray, type SQL, sql } from 'drizzle-orm';

import type { getDb } from '@/db';
import { businessDocWaits, shopActions, shops } from '@/db/schema';
import type { ShopCategory } from '@/server/policy';
import { recordShopActions, type ShopActor } from '@/server/shop-actions';
import type { ShopActionName } from '@/server/shop-actions/names';

type Db = Pick<ReturnType<typeof getDb>, 'select' | 'insert' | 'update'>;

const CATEGORY_CHANGE = 'shop.category_change' satisfies ShopActionName;

/**
 * 업종을 from에서 to로 바꾼 샵을 다시 심사하게 한다. 업종을 저장하는 트랜잭션 안에서 부른다(저장 앞뒤 어디든 된다).
 * - 승인된 샵·승인 대기인 샵: 승인 대기로 두고 신청 시각을 새로 쓴다. 손님에게 보이지 않고 매물을 올릴 수 없다.
 *   true를 돌려주므로 부른 쪽은 트랜잭션이 끝난 뒤 scheduleShopReview(shopId)를 부른다
 * - 반려된 샵: 그대로 두고 false. 지금처럼 [고쳐서 다시 신청하기]를 누를 때 심사한다
 * 업종이 그대로거나 탈퇴한 샵이면 아무것도 하지 않고 false.
 * 누가 어떤 업종으로 바꿨는지는 샵 작업 기록에 남긴다(반려된 샵도 남긴다)
 */
export async function reviewAgainForCategory(
  tx: Db,
  actor: ShopActor,
  { from, to }: { from: ShopCategory; to: ShopCategory },
): Promise<boolean> {
  if (from === to) return false;
  const { shopId } = actor;
  // 먼저 잠근다. 운영자 승인·반려나 AI 심사 저장이 끝난 뒤의 상태를 보고 정한다
  const [shop] = await tx
    .select({ status: shops.status })
    .from(shops)
    .where(eq(shops.id, shopId))
    .for('update');
  if (!shop || shop.status === 'withdrawn') return false;

  const wasApproved = shop.status === 'approved';
  await recordShopActions(tx, actor, [
    { action: CATEGORY_CHANGE, targetId: shopId, detail: { from, to, wasApproved } },
  ]);
  if (shop.status === 'rejected') return false;

  const newDocPath = wasApproved ? await waitingDocPath(tx, shopId) : null;
  await tx
    .update(shops)
    .set({
      status: 'pending',
      appliedAt: sql`now()`,
      rejectionReason: null,
      reviewedAt: null,
      reviewedBy: null,
      ...(newDocPath !== null && { businessDocPath: newDocPath }),
    })
    .where(eq(shops.id, shopId));
  return true;
}

/**
 * 승인된 샵이 '가리기 대기'(A-115, #907)로 받은 새 등록증. 승인된 동안에는 예전 등록증을 쓰다가 가린 뒤에 바꾸는데,
 * 승인 대기인 샵에서는 지금 등록증이 아닌 대기 줄을 낡은 것으로 보고 지운다. 새 등록증을 잃지 않게 지금 등록증으로 옮긴다.
 * 그 뒤는 처음 신청과 같다: 가릴 때까지 승인되지 않고, 다시 하는 심사가 이 등록증을 읽는다.
 * 끝내 가리지 못해 그만둔 줄은 경로가 비어 있어서 null이고, 예전 등록증을 그대로 쓴다
 */
async function waitingDocPath(tx: Pick<Db, 'select'>, shopId: string): Promise<string | null> {
  const [wait] = await tx
    .select({ path: businessDocWaits.path })
    .from(businessDocWaits)
    .where(eq(businessDocWaits.shopId, shopId))
    .for('update');
  return wait?.path ?? null;
}

/**
 * 승인된 뒤 업종을 바꿔서 다시 심사받는 샵이면 바꾸기 전(승인됐을 때) 업종, 처음 신청이거나 승인된 샵이면 null.
 * shops를 읽는 문장의 칸으로 쓴다. 심사 중에 업종을 또 바꾸거나 반려된 뒤 다시 신청해도 승인됐을 때의 업종을 준다
 */
export function categoryBeforeReview(db: Pick<Db, 'select'>): SQL<ShopCategory | null> {
  // 하위 질의는 쿼리 빌더로 만든다(고르는 칸의 sql 글자 안에서는 열 이름에 표 이름이 붙지 않는다)
  const lastChange = db
    .select({ from: sql`${shopActions.detail} ->> 'from'` })
    .from(shopActions)
    .where(
      and(
        eq(shopActions.shopId, shops.id),
        eq(shopActions.action, CATEGORY_CHANGE),
        sql`${shopActions.detail} ->> 'wasApproved' = 'true'`,
        inArray(shops.status, ['pending', 'rejected']),
      ),
    )
    .orderBy(desc(shopActions.createdAt))
    .limit(1);
  return sql<ShopCategory | null>`(${lastChange})`;
}
