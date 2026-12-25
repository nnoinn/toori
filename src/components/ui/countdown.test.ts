// 공통 타이머의 글자(C-203, C-404). 서버에서 그린 HTML로 본다. 1초마다 줄어드는 것과 다른 화면에 갔다가 돌아온 뒤는 E2E(time-passing.spec.ts)가 본다

import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import { Countdown } from './countdown';

const TARGET = '2026-12-26T15:00:00+09:00';
const SECOND = 1000;
const MINUTE = 60 * SECOND;

/** 목표까지 left(ms) 남았을 때 보이는 글자 */
function text(left: number, variant?: 'remaining' | 'clock') {
  const serverNow = new Date(Date.parse(TARGET) - left).toISOString();
  return renderToStaticMarkup(
    createElement(Countdown, { targetAt: TARGET, serverNow, variant }),
  ).replace(/<[^>]+>/g, '');
}

describe('공통 타이머', () => {
  it('시작까지 남은 시간을 말로 보여 주고, 지나면 지났다고 한다', () => {
    const shown = [47 * 60 * MINUTE, 363 * MINUTE, 17 * MINUTE, MINUTE - 1, 0, -MINUTE];
    expect(shown.map((left) => text(left))).toEqual([
      '1일 23시간 남음',
      '6시간 3분 남음',
      '17분 남음',
      '1분 미만 남음',
      '시작 시간이 지났어요',
      '시작 시간이 지났어요',
    ]);
  });

  it('홀딩 타이머는 분:초로 보여 주고, 다 되면 00:00에서 멈춘다', () => {
    const shown = [10 * MINUTE, 9 * MINUTE + 41 * SECOND, SECOND, 0, -MINUTE];
    expect(shown.map((left) => text(left, 'clock'))).toEqual([
      '10:00',
      '09:41',
      '00:01',
      '00:00',
      '00:00',
    ]);
  });
});
