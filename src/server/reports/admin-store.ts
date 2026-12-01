// 운영자 신고 처리(A-111) 저장. 서버에서만 부른다. 운영자 함수(admin.ts)가 트랜잭션 안에서 부른다.

import 'server-only';

import { and, eq } from 'drizzle-orm';

import type { getDb } from '@/db';
import { reports } from '@/db/schema';

import type { ReportTarget } from './rules';
import { reportTargetIs } from './store';

type DbWriter = Pick<ReturnType<typeof getDb>, 'update'>;

/** 처리 결과: 조치함 / 문제 없음 */
export const REPORT_OUTCOMES = ['actioned', 'dismissed'] as const;
export type ReportOutcome = (typeof REPORT_OUTCOMES)[number];

/**
 * 그 대상의 확인 중(open) 신고를 모두 같은 처리 결과로 바꾸고, 바꾼 신고 수를 돌려준다.
 * 이미 처리된 신고는 건드리지 않는다. 처리한 뒤 들어온 새 신고는 다시 확인 중으로 남는다
 */
export async function markReportsHandled(
  db: DbWriter,
  input: { target: ReportTarget; outcome: ReportOutcome; adminId: string; now: Date },
): Promise<number> {
  const rows = await db
    .update(reports)
    .set({ status: input.outcome, handledBy: input.adminId, handledAt: input.now })
    .where(and(reportTargetIs(input.target), eq(reports.status, 'open')))
    .returning({ id: reports.id });
  return rows.length;
}
