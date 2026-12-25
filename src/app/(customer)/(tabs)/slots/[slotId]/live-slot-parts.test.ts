// 매물 상세의 시간에 따라 바뀌는 조각(손 점검 30·31번). 서버에서 그린 HTML로 본다. 화면을 열어 둔 사이 바뀌는 것은 E2E(time-passing.spec.ts)가 본다

import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import { LiveSlotBadges, NoOtherSlots } from './live-slot-parts';
import type { SlotAvailability } from './types';

const START = '2026-12-26T15:00:00+09:00';
const slot = (availability: SlotAvailability, minutesLeft: number) => ({
  availability,
  startAt: START,
  serverNow: new Date(Date.parse(START) - minutesLeft * 60_000).toISOString(),
});

describe('이 샵에 다른 매물이 없을 때 (손 점검 31번)', () => {
  const html = (availability: SlotAvailability, minutesLeft: number) =>
    renderToStaticMarkup(createElement(NoOtherSlots, slot(availability, minutesLeft)));

  it('예약할 수 없는 매물이면 다른 매물로 갈 수 있게 매물 목록으로 가는 길을 둔다', () => {
    for (const shown of [html('closed', 300), html('tooSoon', 15), html('available', 20)]) {
      expect(shown).toContain('지금 이 샵에 다른 매물이 없어요.');
      expect(shown).toContain('href="/home/list"');
      expect(shown).toContain('매물 목록 보기');
    }
  });

  it('예약할 수 있거나 결제 중인 매물이면 글만 보인다', () => {
    for (const availability of ['available', 'onHold', 'mine'] as const) {
      expect(html(availability, 300)).toContain('지금 이 샵에 다른 매물이 없어요.');
      expect(html(availability, 300)).not.toContain('<a');
    }
  });
});

describe('가격 위 딱지', () => {
  const html = (availability: SlotAvailability, minutesLeft: number) =>
    renderToStaticMarkup(
      createElement(LiveSlotBadges, {
        ...slot(availability, minutesLeft),
        // 서버가 6시간 전에 정한 딱지에는 환불 불가가 없었다
        badges: availability === 'onHold' ? ['onHold'] : [],
      }),
    );

  it('환불 불가는 지금 시각으로 붙이고, 나머지는 서버가 정한 그대로 둔다', () => {
    expect(html('available', 361)).toBe('');
    expect(html('available', 359)).toContain('환불 불가');
    expect(html('onHold', 359)).toMatch(/환불 불가.*다른 고객이 결제 중/);
    expect(html('closed', 359)).toBe('');
  });
});
