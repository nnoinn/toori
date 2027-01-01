'use server';

// 운영자의 수수료 등급 바꾸기 (A-118, X-210, #1204). 회원의 원장님 상세(강규민)에서 부른다.
// 운영자만(requireAdmin) 할 수 있고 사유가 필수다. 등급 기록과 운영자 작업 기록은 같은 트랜잭션에서 남긴다(admin-store.ts).
// 성공하면 원장님에게만 알림이 간다. 운영자가 쓴 사유는 원장님에게 보이지 않고, 끝낼 때 목록에서 고른 사유만 보인다(#489와 같다, 1/1 강규민).

import { z } from 'zod';

import { getDb } from '@/db';
import type { FeeGrade } from '@/db/schema/fee-grades';
import { getRequestNow } from '@/lib/request-time';
import { ok, type Result } from '@/lib/result';
import { toAdminReason } from '@/server/admin/reason';
import { requireAdmin } from '@/server/auth';
import { notifyFeeGradeChanged } from '@/server/notifications/alerts';
import { isAdminNoticeCodeFor } from '@/server/policy/admin-notice';

import { feeGradeFail } from './admin-errors';
import { changeFeeGradeInTx, type FeeGradeTarget } from './admin-store';
import { endsAtFromLastDay } from './last-day';

const targetSchema = z.object({
  shopId: z.uuid(),
  // 창을 열 때 본 등급 기록. 일반(기록 없음)이면 null
  seenGradeId: z.uuid().nullable(),
});

/** 고른 등급과 그 등급에 꼭 있어야 하는 값(우수는 마지막 날, 일반은 원장님에게 보여 줄 사유) */
function readTarget(
  input: { grade: unknown; lastDay?: unknown; code?: unknown },
  now: Date,
): Result<FeeGradeTarget> {
  switch (input.grade) {
    case 'partner':
      return ok({ grade: 'partner' });
    case 'excellent': {
      const endsAt = endsAtFromLastDay(input.lastDay);
      if (endsAt === null) return feeGradeFail('LAST_DAY_REQUIRED');
      return endsAt > now ? ok({ grade: 'excellent', endsAt }) : feeGradeFail('LAST_DAY_PASSED');
    }
    case 'standard':
      return isAdminNoticeCodeFor('fee_grade_end', input.code)
        ? ok({ grade: 'standard', code: input.code })
        : feeGradeFail('CODE_REQUIRED');
    default:
      return feeGradeFail('GRADE_REQUIRED');
  }
}

/**
 * 샵의 수수료 등급을 바꾼다. 저장한 때부터 확정되는 예약에 적용하고, 이미 확정된 예약은 그대로다.
 * - grade: partner(파트너), excellent(우수, lastDay 'YYYY-MM-DD'까지), standard(등급을 끝내고 일반으로, code는 FEE_GRADE_END_CODES)
 * - seenGradeId: 창을 열 때 본 등급 기록. 그 사이 바뀌었으면 GRADE_CHANGED로 아무것도 하지 않는다
 * 실패 코드와 문구는 admin-errors.ts
 */
export async function changeShopFeeGrade(input: {
  shopId: string;
  seenGradeId: string | null;
  grade: FeeGrade | '';
  lastDay?: string;
  code?: string;
  reason: string;
}): Promise<Result<{ shopId: string }>> {
  const auth = await requireAdmin();
  if (!auth.ok) return auth;
  const parsed = targetSchema.safeParse(input);
  if (!parsed.success) return feeGradeFail('SHOP_NOT_FOUND');
  const now = await getRequestNow();
  const target = readTarget(input, now);
  if (!target.ok) return target;
  const reason = toAdminReason(input.reason);
  if (!reason.ok) return feeGradeFail(reason.problem);

  const { shopId, seenGradeId } = parsed.data;
  const saved = await getDb().transaction((tx) =>
    changeFeeGradeInTx(tx, {
      shopId,
      seenGradeId,
      target: target.data,
      reason: reason.reason,
      adminId: auth.data.userId,
      now,
    }),
  );
  if (!saved.ok) return saved;
  notifyFeeGradeChanged(getDb(), {
    shopId,
    ...saved.data,
    code: target.data.grade === 'standard' ? target.data.code : null,
    now,
  });
  return ok({ shopId });
}
