'use server';

// 운영자 신고 처리 (A-111, 3단계 3-A). 운영자 화면 /admin/reports에서 부른다. 운영자만(requireAdmin), 사유 필수(#373 공통 규칙).
// [조치함]·[문제 없음]은 그 대상(매물·시간대·샵)의 확인 중 신고를 모두 같은 결과로 바꾸고 운영자 처리 기록을 남긴다.
// 실제 조치(매물 마감, 샵 게시 멈춤)는 운영자 매물·샵 화면의 기존 기능으로 한다(명세 A-111). 처리 결과를 고객·원장님에게 알리지 않는다.

import { z } from 'zod';

import { getDb } from '@/db';
import { getRequestNow } from '@/lib/request-time';
import { recordAdminAction } from '@/server/admin/action-store';
import { toAdminReason } from '@/server/admin/reason';
import { requireAdmin } from '@/server/auth';

import { reportHandleFail, type ReportHandleResult } from './admin-errors';
import { markReportsHandled, REPORT_OUTCOMES, type ReportOutcome } from './admin-store';
import { type ReportTargetKind, toReportTarget } from './rules';

const outcomeSchema = z.enum(REPORT_OUTCOMES);

/** 처리 기록의 대상 종류(운영자 기록 화면에서 눌러 대상으로 간다) */
const ACTION_TARGET_TYPES: Record<ReportTargetKind, string> = {
  slot: 'slot',
  window: 'slot_window',
  shop: 'shop',
};

/** 처리 기록의 한 일 */
const ACTIONS: Record<ReportOutcome, string> = {
  actioned: 'report.action',
  dismissed: 'report.dismiss',
};

/**
 * 그 대상의 확인 중 신고를 처리한다. 바꾼 신고 수를 돌려준다.
 * 실패: REASON_REQUIRED·REASON_TOO_LONG(사유), TARGET_NOT_FOUND(대상·결과 모양), NOTHING_OPEN(확인 중 신고 없음)
 */
export async function handleReports(input: {
  target: { kind: string; id: string };
  outcome: string;
  reason: string;
}): Promise<ReportHandleResult<{ handled: number }>> {
  const auth = await requireAdmin();
  if (!auth.ok) return auth;
  const target = toReportTarget(input?.target);
  const outcome = outcomeSchema.safeParse(input?.outcome);
  if (!target || !outcome.success) return reportHandleFail('TARGET_NOT_FOUND');
  const reason = toAdminReason(input?.reason);
  if (!reason.ok) return reportHandleFail(reason.problem);
  const now = await getRequestNow();

  const handled = await getDb().transaction(async (tx) => {
    const count = await markReportsHandled(tx, {
      target,
      outcome: outcome.data,
      adminId: auth.data.userId,
      now,
    });
    if (count > 0) {
      await recordAdminAction(tx, {
        adminId: auth.data.userId,
        action: ACTIONS[outcome.data],
        targetType: ACTION_TARGET_TYPES[target.kind],
        targetId: target.id,
        memo: `신고 ${count}건: ${reason.reason}`,
      });
    }
    return count;
  });
  if (handled === 0) return reportHandleFail('NOTHING_OPEN');
  return { ok: true, data: { handled } };
}
