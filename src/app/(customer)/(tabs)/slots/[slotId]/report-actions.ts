'use server';

// 신고하기(C-311) 저장. 매물·시간대 상세와 샵 프로필의 [신고] 창에서 부른다.
// 본인 고객 계정으로만 남긴다(X-102). 입력에 계정 id를 넣어도 쓰지 않는다.
// 함수 모양과 실패 코드는 #684(연결 #23) 제안 그대로다. 저장을 누가 만들지는 #684에서 정한다

import { refresh } from 'next/cache';
import { z } from 'zod';

import { getDb } from '@/db';
import { REPORT_REASONS } from '@/db/schema';
import { getRequestNow } from '@/lib/request-time';
import { fail, ok, type Result } from '@/lib/result';
import { requireCustomer } from '@/server/auth';

import {
  REPORT_ERRORS,
  reportMemoProblem,
  reportMemoValue,
  reportNotFoundMessage,
} from './report-rules';
import { insertReport } from './report-store';

const reportInputSchema = z.object({
  target: z.object({ kind: z.enum(['slot', 'window', 'shop']), id: z.uuid() }),
  reason: z.enum(REPORT_REASONS),
  // 비워도 되는 사유가 있다. 기타는 아래에서 빈칸을 막는다
  memo: z.string().default(''),
});

/**
 * 신고를 남긴다. 같은 대상(매물·시간대·샵)은 한 번만이다(C-311 🟡).
 * 실패: INVALID_INPUT(사유 없음·기타 빈칸·메모 상한), TARGET_NOT_FOUND(없거나 볼 수 없는 대상),
 * ALREADY_REPORTED(이미 신고함), SAVE_FAILED. 로그인 실패는 requireCustomer 그대로다
 */
export async function submitReport(
  input: unknown,
): Promise<Result<{ reportId: string; createdAt: string }>> {
  const auth = await requireCustomer();
  if (!auth.ok) return auth;
  const parsed = reportInputSchema.safeParse(input);
  if (!parsed.success) {
    const reasonIssue = parsed.error.issues.some((issue) => issue.path[0] === 'reason');
    return fail(
      'INVALID_INPUT',
      reasonIssue ? REPORT_ERRORS.REASON_REQUIRED : REPORT_ERRORS.TARGET_INVALID,
    );
  }
  const { target, reason, memo } = parsed.data;
  const problem = reportMemoProblem(reason, memo);
  if (problem) return fail('INVALID_INPUT', REPORT_ERRORS[problem]);

  const now = await getRequestNow();
  let saved: Awaited<ReturnType<typeof insertReport>>;
  try {
    saved = await insertReport(getDb(), {
      customerId: auth.data.customerId,
      target,
      reason,
      memo: reportMemoValue(memo),
      now,
    });
  } catch (error) {
    console.error('[submitReport] 저장 실패:', error instanceof Error ? error.name : 'unknown');
    return fail('SAVE_FAILED', REPORT_ERRORS.SAVE_FAILED);
  }
  if (!saved.ok) {
    return saved.code === 'ALREADY_REPORTED'
      ? fail('ALREADY_REPORTED', REPORT_ERRORS.ALREADY_REPORTED)
      : fail('TARGET_NOT_FOUND', reportNotFoundMessage(target.kind));
  }
  // 상세의 [신고] 자리가 "신고했어요"로 다시 그려지게 한다
  refresh();
  return ok({ reportId: saved.reportId, createdAt: saved.createdAt.toISOString() });
}
