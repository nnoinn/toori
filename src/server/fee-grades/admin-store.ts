// 운영자의 수수료 등급 바꾸기 저장 (A-118, X-210, #1204). 권한과 입력은 admin.ts가 확인하고, 여기서는 지금 등급을 보고 한 트랜잭션에서 저장한다.
// 등급 기록은 고치지 않고 더하기만 한다. 바꿀 때는 살아 있는 기록을 거두고(revoked_*) 새 기록을 더한다. 일반은 기록이 없는 것이라 거두기만 한다.

import 'server-only';

import { and, eq, gt, isNull, lte, or, sql } from 'drizzle-orm';

import type { getDb } from '@/db';
import { shopFeeGrades, shops } from '@/db/schema';
import type { FeeGrade, GrantedFeeGrade } from '@/db/schema/fee-grades';
import { ok, type Result } from '@/lib/result';
import { recordAdminAction } from '@/server/admin/action-store';
import type { FeeGradeChange } from '@/server/notifications/fee-grade-notice-rules';
import { FEE_GRADE_LABELS } from '@/server/policy';
import { adminNoticeText, type FeeGradeEndCode } from '@/server/policy/admin-notice';
import { everApprovedShop } from '@/server/shops/ever-approved';
import { lockShopRow } from '@/server/slots/same-time';

import { feeGradeFail } from './admin-errors';
import { lastDayKey } from './last-day';

type Db = ReturnType<typeof getDb>;
type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];

/** 운영자 작업 기록(admin_actions.action). 주기·바꾸기·끝내기를 하나로 두고 무엇에서 무엇으로 바꿨는지는 메모에 적는다 */
export const FEE_GRADE_ACTION = 'shop.fee_grade';

/** 바꿀 등급. 일반은 등급을 끝내는 것이라 원장님에게 보여 줄 사유 코드를 함께 받는다 */
export type FeeGradeTarget =
  | { grade: 'partner' }
  | { grade: 'excellent'; endsAt: Date }
  | { grade: 'standard'; code: FeeGradeEndCode };

export type SavedFeeGradeChange = {
  /** 바꿀 때마다 다른 값(알림의 dedupe_key에 쓴다) */
  changeKey: string;
  change: FeeGradeChange;
};

/** 지금 살아 있는 등급 기록. 없으면 일반 */
async function readLiveGrade(
  tx: Pick<Db, 'select'>,
  { shopId, now }: { shopId: string; now: Date },
) {
  const [live] = await tx
    .select({ id: shopFeeGrades.id, grade: shopFeeGrades.grade, endsAt: shopFeeGrades.endsAt })
    .from(shopFeeGrades)
    .where(
      and(
        eq(shopFeeGrades.shopId, shopId),
        isNull(shopFeeGrades.revokedAt),
        lte(shopFeeGrades.startsAt, now),
        or(isNull(shopFeeGrades.endsAt), gt(shopFeeGrades.endsAt, now)),
      ),
    );
  // DB의 check 제약이 파트너·우수만 허용한다
  return live ? { ...live, grade: live.grade as GrantedFeeGrade } : null;
}

/** 작업 기록의 메모. 예: "일반 → 우수(2028-01-31까지): 가을 이벤트", "파트너 → 일반, 허위 매물을 올린 것을 확인했어요: 신고 2건 확인" */
function changeMemo(before: FeeGrade, target: FeeGradeTarget, reason: string): string {
  const after = `${FEE_GRADE_LABELS[before]} → ${FEE_GRADE_LABELS[target.grade]}`;
  if (target.grade === 'excellent') return `${after}(${lastDayKey(target.endsAt)}까지): ${reason}`;
  if (target.grade === 'standard') return `${after}, ${endLabel(target.code)}: ${reason}`;
  return `${after}: ${reason}`;
}

const endLabel = (code: FeeGradeEndCode) => adminNoticeText(code, 'fee_grade_end').label;

/**
 * 샵의 등급을 바꾼다. seenGradeId는 운영자가 창을 열 때 본 등급 기록(일반이면 null)이고, 지금과 다르면 GRADE_CHANGED다.
 * 그래서 두 운영자가 같이 누르거나, 답을 못 받고 다시 눌러도 한 번만 바뀐다. 파트너를 저절로 주는 작업과도 샵 줄을 잠가 차례로 돈다.
 * 시작은 저장한 때부터다(1/1 강규민). 그 시각은 샵 줄을 잠근 뒤의 DB 시각으로 잰다. 잠그기 전에 재면, 먼저 저장된 등급의 시작이 내 시각보다
 * 늦어서 아직 시작하지 않은 것으로 보이고 둘 다 저장된다. 이미 확정된 예약은 예약에 남긴 비율을 쓰므로 바뀌지 않는다
 */
export async function changeFeeGradeInTx(
  tx: Tx,
  input: {
    shopId: string;
    seenGradeId: string | null;
    target: FeeGradeTarget;
    reason: string;
    adminId: string;
    /** 테스트에서만 정한다. 비우면 샵 줄을 잠근 뒤의 DB 시각 */
    now?: Date;
  },
): Promise<Result<SavedFeeGradeChange>> {
  const { shopId, target, reason, adminId } = input;
  await lockShopRow(tx, shopId);
  const [shop] = await tx
    .select({
      status: shops.status,
      dbNow: sql<Date>`clock_timestamp()`.mapWith(shops.createdAt),
    })
    .from(shops)
    .where(eq(shops.id, shopId));
  if (!shop) return feeGradeFail('SHOP_NOT_FOUND');
  if (shop.status === 'withdrawn') return feeGradeFail('SHOP_WITHDRAWN');
  const now = input.now ?? shop.dbNow;
  const [approved] = await tx
    .select({ id: shops.id })
    .from(shops)
    .where(and(eq(shops.id, shopId), everApprovedShop(tx)));
  if (!approved) return feeGradeFail('SHOP_NOT_APPROVED');

  const live = await readLiveGrade(tx, { shopId, now });
  if ((live?.id ?? null) !== input.seenGradeId) return feeGradeFail('GRADE_CHANGED');
  const before: FeeGrade = live?.grade ?? 'standard';
  const endsAt = target.grade === 'excellent' ? target.endsAt : null;
  if (before === target.grade && (live?.endsAt?.getTime() ?? null) === (endsAt?.getTime() ?? null))
    return feeGradeFail('SAME_GRADE');
  if (before === 'partner' && target.grade === 'excellent')
    return feeGradeFail('PARTNER_TO_EXCELLENT');

  if (endsAt !== null && endsAt <= now) return feeGradeFail('LAST_DAY_PASSED');

  // 미리 준 다음 기간이 있으면 같이 거둔다. 남겨 두면 새로 준 등급과 겹친다
  await tx
    .update(shopFeeGrades)
    .set({
      revokedAt: now,
      revokedBy: adminId,
      revokeReason: target.grade === 'standard' ? `${endLabel(target.code)}: ${reason}` : reason,
    })
    .where(
      and(
        eq(shopFeeGrades.shopId, shopId),
        isNull(shopFeeGrades.revokedAt),
        or(isNull(shopFeeGrades.endsAt), gt(shopFeeGrades.endsAt, now)),
      ),
    );
  let changeKey = `ended:${live?.id}`;
  if (target.grade !== 'standard') {
    const [given] = await tx
      .insert(shopFeeGrades)
      .values({ shopId, grade: target.grade, startsAt: now, endsAt, reason, grantedBy: adminId })
      .returning({ id: shopFeeGrades.id });
    changeKey = `given:${given.id}`;
  }
  await recordAdminAction(tx, {
    adminId,
    action: FEE_GRADE_ACTION,
    targetType: 'shop',
    targetId: shopId,
    memo: changeMemo(before, target, reason),
  });
  return ok({ changeKey, change: { before, after: target.grade, endsAt } });
}
