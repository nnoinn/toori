'use server';

// 운영자 신고 처리 (A-111, 3단계 3-A). 운영자 화면 /admin/reports에서 부른다. 운영자만(requireAdmin), 사유 필수(#373 공통 규칙).
// [조치함]·[문제 없음]은 그 대상(매물·시간대·샵)의 확인 중 신고 가운데 화면에서 본 것을 모두 같은 결과로 바꾸고 운영자 처리 기록을 남긴다.
// 화면을 연 뒤에 들어온 신고는 운영자가 보지 못했으므로 확인 중으로 남기고 몇 건인지 알려 준다(3-1 점검 79번, #1023)
// 실제 조치(매물 마감, 샵 게시 멈춤)는 운영자 매물·샵 화면의 기존 기능으로 한다(명세 A-111). 처리 결과를 고객·원장님에게 알리지 않는다.

import { z } from 'zod';

import { getDb } from '@/db';
import { getRequestNow } from '@/lib/request-time';
import { recordAdminAction } from '@/server/admin/action-store';
import { toAdminReason } from '@/server/admin/reason';
import { requireAdmin } from '@/server/auth';

import { reportHandleFail, type ReportHandleResult } from './admin-errors';
import {
  countOpenReportsOf,
  markReportsHandled,
  REPORT_OUTCOMES,
  type ReportOutcome,
} from './admin-store';
import { type ReportTargetKind, toReportTarget } from './rules';

const outcomeSchema = z.enum(REPORT_OUTCOMES);
const reportIdsSchema = z.array(z.uuid()).min(1);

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
 * 그 대상의 확인 중 신고 가운데 화면에서 본 것(reportIds)을 처리한다.
 * 바꾼 신고 수(handled)와, 그사이 새로 들어와 확인 중으로 남은 신고 수(left)를 돌려준다.
 * 실패: REASON_REQUIRED·REASON_TOO_LONG(사유), TARGET_NOT_FOUND(대상·결과·신고 번호 모양), NOTHING_OPEN(본 신고가 이미 처리됨)
 */
export async function handleReports(input: {
  target: { kind: string; id: string };
  reportIds: string[];
  outcome: string;
  reason: string;
}): Promise<ReportHandleResult<{ handled: number; left: number }>> {
  const auth = await requireAdmin();
  if (!auth.ok) return auth;
  const target = toReportTarget(input?.target);
  const outcome = outcomeSchema.safeParse(input?.outcome);
  const reportIds = reportIdsSchema.safeParse(input?.reportIds);
  if (!target || !outcome.success || !reportIds.success) {
    return reportHandleFail('TARGET_NOT_FOUND');
  }
  const reason = toAdminReason(input?.reason);
  if (!reason.ok) return reportHandleFail(reason.problem);
  const now = await getRequestNow();

  const { handled, left } = await getDb().transaction(async (tx) => {
    const count = await markReportsHandled(tx, {
      target,
      reportIds: reportIds.data,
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
    return { handled: count, left: count > 0 ? await countOpenReportsOf(tx, target) : 0 };
  });
  if (handled === 0) return reportHandleFail('NOTHING_OPEN');
  return { ok: true, data: { handled, left } };
}
