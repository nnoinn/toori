// 상세 화면이 [신고]를 "신고함"으로 바꿀지 묻는 조회 (C-311, 연결 23 #684). 서버 컴포넌트에서만 부른다.
// 세션 고객으로 확인하고, 로그인하지 않았거나 고객 모드가 아니면 false다(입력에 계정 id를 받지 않는다).

import 'server-only';

import { getDb } from '@/db';
import { getCurrentAccount } from '@/server/auth';

import { type ReportTarget, toReportTarget } from './rules';
import { hasReport } from './store';

/** 지금 고객이 이 대상(매물·시간대·샵)을 신고했는지 */
export async function hasReported(target: ReportTarget): Promise<boolean> {
  const checked = toReportTarget(target);
  if (!checked) return false;
  const account = await getCurrentAccount();
  if (!account || account.mode !== 'customer' || !account.customerId) return false;
  return hasReport(getDb(), { customerId: account.customerId, target: checked });
}
