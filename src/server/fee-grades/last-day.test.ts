// 우수의 마지막 날과 끝나는 때 바꾸기 (X-210, A-118). DB에는 마지막 날의 다음 날 0시(한국 시간)를 저장한다.

import { expect, it } from 'vitest';

import { endsAtFromLastDay, lastDayKey } from './last-day';

it('마지막 날은 그다음 날 0시(한국 시간)에 끝나고, 되돌리면 같은 날이다(달과 해를 넘겨도)', () => {
  for (const [lastDay, endsAt] of [
    ['2028-01-31', '2028-02-01T00:00:00+09:00'],
    ['2028-02-29', '2028-03-01T00:00:00+09:00'],
    ['2027-12-31', '2028-01-01T00:00:00+09:00'],
    ['2028-01-05', '2028-01-06T00:00:00+09:00'],
  ]) {
    expect(endsAtFromLastDay(lastDay)).toEqual(new Date(endsAt));
    expect(lastDayKey(new Date(endsAt))).toBe(lastDay);
  }
});

it('모양이 다르거나 달력에 없는 날은 받지 않는다', () => {
  const bad = [
    '',
    '2028-1-31',
    '2027-02-29',
    '2028-13-01',
    '2028-04-31',
    '2028-01-31T00:00',
    'x2028-01-31',
  ];
  for (const value of [...bad, null, undefined, 20280131]) {
    expect(endsAtFromLastDay(value), String(value)).toBeNull();
  }
});
