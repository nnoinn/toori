// AI 호출 기록의 이번 달 시작(한국 시간) 계산 테스트. DB가 필요한 세기는 ai-calls-store.db.test.ts에 있다.

import { describe, expect, it } from 'vitest';

import { startOfKstMonth } from './ai-calls-store';

describe('startOfKstMonth 이번 달 시작', () => {
  it('한국 시간으로 이번 달 1일 0시다', () => {
    expect(startOfKstMonth(new Date('2026-12-08T12:00:00+09:00'))).toEqual(
      new Date('2026-12-01T00:00:00+09:00'),
    );
  });

  it('UTC로는 아직 지난달이어도 한국 시간으로 1일이면 그 달이다', () => {
    expect(startOfKstMonth(new Date('2027-01-01T00:00:00+09:00'))).toEqual(
      new Date('2027-01-01T00:00:00+09:00'),
    );
    expect(startOfKstMonth(new Date('2026-12-31T23:59:59+09:00'))).toEqual(
      new Date('2026-12-01T00:00:00+09:00'),
    );
  });
});
