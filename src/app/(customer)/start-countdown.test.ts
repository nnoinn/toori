// 상세의 남은 시간 줄(손 점검 30번). 서버에서 그린 HTML로 본다. 공통 타이머(Countdown)와 글자가 달라지면 여기서 알 수 있다

import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import { Countdown } from '@/components/ui/countdown';

import { StartCountdown } from './start-countdown';

const START = '2026-12-26T15:00:00+09:00';
const MINUTE = 60_000;

/** 시작까지 left(ms) 남았을 때 그린 HTML */
function html(left: number, nonRefundable = false) {
  const serverNow = new Date(Date.parse(START) - left).toISOString();
  return {
    line: renderToStaticMarkup(
      createElement(StartCountdown, { startAt: START, serverNow, nonRefundable }),
    ),
    common: renderToStaticMarkup(createElement(Countdown, { targetAt: START, serverNow })),
  };
}

const text = (markup: string) => markup.replace(/<[^>]+>/g, '');

describe('상세의 남은 시간 줄', () => {
  it('공통 타이머와 같은 글자를 보여 준다', () => {
    const shown = [47 * 60 * MINUTE, 363 * MINUTE, 17 * MINUTE, MINUTE - 1, 0].map((left) => {
      const { line, common } = html(left);
      expect(text(line)).toBe(text(common));
      return text(line);
    });
    expect(shown).toEqual([
      '1일 23시간 남음',
      '6시간 3분 남음',
      '17분 남음',
      '1분 미만 남음',
      '시작 시간이 지났어요',
    ]);
  });

  it('환불 불가 구간이면 빨간 굵은 글씨다 (C-308)', () => {
    expect(html(300 * MINUTE, true).line).toContain('font-semibold text-destructive');
    expect(html(363 * MINUTE, false).line).not.toContain('text-destructive');
  });
});
