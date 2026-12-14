// 활동이 줄어든 샵(A-112) 화면 문구. 마지막 매물 날짜(한국 날짜)와 며칠 전, 매물이 없을 때 승인 날수를 본다.

import { describe, expect, it } from 'vitest';

import { daysAgoText, lastSlotText } from './format';

const NOW = new Date('2026-12-14T05:00:00Z');

describe('활동이 줄어든 샵 문구 (A-112)', () => {
  it('며칠 전은 24시간 단위이고, 24시간 안이면 오늘이다', () => {
    expect(daysAgoText(NOW, new Date('2026-12-13T05:00:01Z'))).toBe('오늘');
    expect(daysAgoText(NOW, new Date('2026-12-13T05:00:00Z'))).toBe('1일 전');
  });

  it('마지막 매물은 한국 날짜와 며칠 전, 없으면 매물 없음과 승인된 지 며칠', () => {
    // 한국 시간 11/24 오전 1시(UTC로는 11/23)
    const lastSlotAt = new Date('2026-11-23T16:00:00Z');
    expect(lastSlotText(NOW, { lastSlotAt, since: lastSlotAt })).toBe('2026-11-24 · 20일 전');
    expect(lastSlotText(NOW, { lastSlotAt: null, since: new Date('2026-11-24T05:00:00Z') })).toBe(
      '매물 없음 · 승인 20일 전',
    );
  });
});
