// 원장님 상세의 수수료 등급 카드(A-118) 표시. 화면과 서버 어디서나 가져올 수 있다.

import type { FeeGrade } from '@/db/schema/fee-grades';
import { kstDateKey } from '@/lib/time';
import { lastDayKey } from '@/server/fee-grades/last-day';
import { FEE_GRADE_LABELS, standardFeeRangeLabel } from '@/server/policy';

import type { FeeGradeRecord } from './fee-grade-queries';

/** 등급을 저절로 주거나 거뒀을 때 '누가' 자리에 적는 말 */
export const BY_SYSTEM = '저절로';

/** 등급마다 다른 것 한 줄(A-118) */
export const FEE_GRADE_BENEFITS: Readonly<Record<FeeGrade, string>> = {
  partner: '플랫폼 수수료 없음(계속)',
  standard: `플랫폼 수수료 할인율별 ${standardFeeRangeLabel()}`,
  excellent: '플랫폼 수수료 없음(끝나는 날까지)',
};

/** 지금 살아 있는 기록. 없으면 일반이라 null */
export function liveRecord(records: FeeGradeRecord[], now: Date): FeeGradeRecord | null {
  return (
    records.find(
      (record) =>
        record.revokedAt === null &&
        record.startsAt <= now &&
        (record.endsAt === null || record.endsAt > now),
    ) ?? null
  );
}

/** 등급과 마지막 날. 예: "파트너", "우수(2028-01-31까지)" */
export function gradeText(grade: FeeGrade, lastDay: string | null): string {
  return lastDay ? `${FEE_GRADE_LABELS[grade]}(${lastDay}까지)` : FEE_GRADE_LABELS[grade];
}

/** 그 등급이었던 기간. 거뒀으면 거둔 날까지, 아니면 마지막 날까지, 끝나는 날이 없으면 "계속". 예: "2027-10-01 ~ 2028-01-31" */
export function periodText(
  record: Pick<FeeGradeRecord, 'startsAt' | 'endsAt' | 'revokedAt'>,
): string {
  const end = record.revokedAt
    ? kstDateKey(record.revokedAt)
    : record.endsAt
      ? lastDayKey(record.endsAt)
      : '계속';
  return `${kstDateKey(record.startsAt)} ~ ${end}`;
}
