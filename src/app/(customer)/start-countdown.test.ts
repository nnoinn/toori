// 상세의 남은 시간 줄(C-203·C-308). 서버에서 그린 HTML로 본다. 글자는 공통 타이머(countdown.test.ts)가 본다

import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import { StartCountdown } from './start-countdown';

const line = (nonRefundable: boolean) =>
  renderToStaticMarkup(
    createElement(StartCountdown, {
      startAt: '2026-12-26T15:00:00+09:00',
      serverNow: '2026-12-26T10:00:00+09:00',
      nonRefundable,
    }),
  );

describe('상세의 남은 시간 줄', () => {
  it('환불 불가 구간이면 빨간 굵은 글씨다 (C-308)', () => {
    expect(line(true)).toContain('font-semibold text-destructive');
    expect(line(true)).toContain('5시간 남음');
    expect(line(false)).not.toContain('text-destructive');
  });
});
