'use server';

// 고객 신고하기 (C-311, 연결 23 #684). 매물 상세·시간대 상세·샵 프로필의 [신고] 창이 부른다. 고객만(requireCustomer).
// 고객은 세션에서 가져오고 입력의 계정 id는 쓰지 않는다. 그 고객이 상세를 볼 수 있는 대상만 신고할 수 있다.
// 같은 고객은 같은 대상을 한 번만 신고한다(처리된 뒤에도, 명세 🟡). 운영자 처리는 A-111이다.

import { getDb } from '@/db';
import { getRequestNow } from '@/lib/request-time';
import { requireCustomer } from '@/server/auth';

import {
  REPORT_INPUT_MESSAGES,
  reportFail,
  type ReportResult,
  TARGET_NOT_FOUND_SHOP,
} from './errors';
import { checkReportInput, toReportTarget } from './rules';
import { insertReport, readReportableTarget } from './store';

/**
 * 신고를 저장한다. target은 { kind: 'slot' | 'window' | 'shop', id }, reason은 사유 5개 중 하나, memo는 기타면 필수.
 * 실패: INVALID_INPUT(사유·메모), TARGET_NOT_FOUND(없거나 볼 수 없는 대상), ALREADY_REPORTED, SAVE_FAILED.
 * 로그인 실패는 requireCustomer 그대로(UNAUTHENTICATED·WRONG_MODE·NO_CUSTOMER_ACCOUNT)
 */
export async function submitReport(input: {
  target: { kind: string; id: string };
  reason: string;
  memo?: string | null;
}): Promise<ReportResult<{ reportId: string; createdAt: Date }>> {
  const auth = await requireCustomer();
  if (!auth.ok) return auth;
  const target = toReportTarget(input?.target);
  if (!target) return reportFail('TARGET_NOT_FOUND');
  const checked = checkReportInput({ reason: input?.reason, memo: input?.memo });
  if (!checked.ok) return reportFail('INVALID_INPUT', REPORT_INPUT_MESSAGES[checked.problem]);

  try {
    const db = getDb();
    const now = await getRequestNow();
    const row = await readReportableTarget(db, { target, customerId: auth.data.customerId, now });
    if (!row) {
      return target.kind === 'shop'
        ? reportFail('TARGET_NOT_FOUND', TARGET_NOT_FOUND_SHOP)
        : reportFail('TARGET_NOT_FOUND');
    }
    const saved = await insertReport(db, {
      ...row,
      customerId: auth.data.customerId,
      ...checked.data,
    });
    if (!saved) return reportFail('ALREADY_REPORTED');
    return { ok: true, data: saved };
  } catch (error) {
    console.error('[reports] 신고를 저장하지 못했어요:', error);
    return reportFail('SAVE_FAILED');
  }
}
