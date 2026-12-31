// 운영자 신고 처리(A-111) 저장. 서버에서만 부른다. 운영자 함수(admin.ts)가 트랜잭션 안에서 부른다.

import 'server-only';

import { and, count, eq, inArray } from 'drizzle-orm';

import type { getDb } from '@/db';
import { reports } from '@/db/schema';

import type { ReportTarget } from './rules';
import { reportTargetIs } from './store';

type Db = ReturnType<typeof getDb>;

/** 처리 결과: 조치함 / 문제 없음 */
export const REPORT_OUTCOMES = ['actioned', 'dismissed'] as const;
export type ReportOutcome = (typeof REPORT_OUTCOMES)[number];

/**
 * 그 대상의 확인 중(open) 신고 가운데 운영자가 화면에서 본 것(reportIds)만 같은 처리 결과로 바꾸고, 바꾼 신고 수를 돌려준다.
 * 이미 처리된 신고와 다른 대상의 신고는 건드리지 않는다. 화면을 연 뒤에 들어온 새 신고는 확인 중으로 남는다
 */
export async function markReportsHandled(
  db: Pick<Db, 'update'>,
  input: {
    target: ReportTarget;
    reportIds: readonly string[];
    outcome: ReportOutcome;
    adminId: string;
    now: Date;
  },
): Promise<number> {
  const rows = await db
    .update(reports)
    .set({ status: input.outcome, handledBy: input.adminId, handledAt: input.now })
    .where(
      and(
        reportTargetIs(input.target),
        inArray(reports.id, [...input.reportIds]),
        eq(reports.status, 'open'),
      ),
    )
    .returning({ id: reports.id });
  return rows.length;
}

/** 그 대상에 남아 있는 확인 중 신고 수 */
export async function countOpenReportsOf(
  db: Pick<Db, 'select'>,
  target: ReportTarget,
): Promise<number> {
  const [row] = await db
    .select({ open: count() })
    .from(reports)
    .where(and(reportTargetIs(target), eq(reports.status, 'open')));
  return row?.open ?? 0;
}
