// 원장님 상세의 수수료 등급 카드 표시 (A-118, OPS-57)

import { expect, it } from 'vitest';

import {
  BY_SYSTEM,
  FEE_GRADE_BENEFITS,
  gradeText,
  liveRecord,
  periodText,
} from './fee-grade-format';
import type { FeeGradeRecord } from './fee-grade-queries';

const kst = (text: string) => new Date(`${text}+09:00`);
const OCT = kst('2027-10-01T00:00:00');
const FEB = kst('2028-02-01T00:00:00');
const NOW = kst('2028-01-24T13:00:00');

const record = (id: string, values: Partial<FeeGradeRecord> = {}): FeeGradeRecord => ({
  id,
  grade: 'excellent',
  startsAt: OCT,
  endsAt: FEB,
  reason: '이벤트',
  givenBy: '강규민',
  revokedAt: null,
  revokeReason: null,
  revokedBy: null,
  ...values,
});

it('등급마다 다른 것은 한 줄이고, 일반의 비율은 정책 표에서 온다', () => {
  expect(FEE_GRADE_BENEFITS).toEqual({
    partner: '플랫폼 수수료 없음(계속)',
    standard: '플랫폼 수수료 할인율별 6~10%',
    excellent: '플랫폼 수수료 없음(끝나는 날까지)',
  });
  expect(BY_SYSTEM).toBe('저절로');
  expect(gradeText('partner', null)).toBe('파트너');
  expect(gradeText('excellent', '2028-01-31')).toBe('우수(2028-01-31까지)');
});

it('지금 살아 있는 기록은 거두지 않았고, 시작했고, 끝나지 않은 것이다(시작하는 순간은 넣고 끝나는 순간은 뺀다)', () => {
  const revoked = record('revoked', { revokedAt: NOW });
  const live = record('live');
  const partner = record('partner', { grade: 'partner', endsAt: null });
  expect(liveRecord([revoked, live], NOW)?.id).toBe('live');
  expect(liveRecord([live], OCT)?.id).toBe('live');
  expect(liveRecord([live], new Date(OCT.getTime() - 1))).toBeNull();
  expect(liveRecord([live], new Date(FEB.getTime() - 1))?.id).toBe('live');
  expect(liveRecord([live], FEB)).toBeNull();
  expect(liveRecord([partner], kst('2035-01-01T00:00:00'))?.id).toBe('partner');
  expect(liveRecord([revoked], NOW)).toBeNull();
  expect(liveRecord([], NOW)).toBeNull();
});

it('기간은 마지막 날까지이고, 거뒀으면 거둔 날까지, 끝나는 날이 없으면 계속이다', () => {
  expect(periodText(record('a'))).toBe('2027-10-01 ~ 2028-01-31');
  expect(periodText(record('a', { revokedAt: NOW }))).toBe('2027-10-01 ~ 2028-01-24');
  expect(periodText(record('a', { endsAt: null }))).toBe('2027-10-01 ~ 계속');
  expect(periodText(record('a', { endsAt: null, revokedAt: NOW }))).toBe('2027-10-01 ~ 2028-01-24');
});
