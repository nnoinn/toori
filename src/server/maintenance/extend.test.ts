// 점검으로 막힌 시간만큼 기한 늦추기 (A-117, OPS-33, 12/23 nnoinn). 계산만 본다.

import { describe, expect, it } from 'vitest';

import { elapsedCutoff, extendDeadline } from './extend';

const kst = (time: string, day = 20) => new Date(`2026-12-${day}T${time}:00+09:00`);
const pause = (from: string, to: string, day = 20) => ({
  startsAt: kst(from, day),
  endsAt: kst(to, day),
});
const NIGHT = pause('02:00', '04:00');

describe('extendDeadline', () => {
  it.each([
    ['점검이 없으면 그대로다', [], '03:00', '03:00'],
    ['기한이 점검 중에 있으면 남은 1시간을 점검이 끝난 뒤에 준다', [NIGHT], '03:00', '05:00'],
    ['기한이 점검 뒤여도 막힌 2시간만큼 늦춘다', [NIGHT], '10:00', '12:00'],
    ['기한이 먼저 지났으면 늦추지 않는다', [NIGHT], '01:30', '01:30'],
    ['기한과 점검 시작이 같으면 다 쓴 것이라 늦추지 않는다', [NIGHT], '02:00', '02:00'],
    [
      '늦춘 기한에 다음 점검이 걸리면 그만큼 더 늦춘다(순서가 섞여 있어도)',
      [pause('04:30', '05:30'), NIGHT],
      '03:00',
      '06:00',
    ],
    ['겹친 점검은 한 번만 센다', [NIGHT, pause('03:00', '05:00')], '03:00', '06:00'],
    ['큰 점검 안에 든 점검은 더 세지 않는다', [NIGHT, pause('02:30', '03:00')], '03:00', '05:00'],
  ])('%s', (_, periods, due, expected) => {
    expect(extendDeadline(kst('00:00'), kst(due), periods)).toEqual(kst(expected));
  });

  it('시간을 세기 시작하기 전의 점검은 빼지 않고, 점검 중에 시작했으면 그때부터만 뺀다', () => {
    expect(extendDeadline(kst('04:00'), kst('10:00'), [NIGHT])).toEqual(kst('10:00'));
    expect(extendDeadline(kst('03:30'), kst('10:00'), [NIGHT])).toEqual(kst('10:30'));
  });
});

describe('elapsedCutoff', () => {
  it('점검 시간을 빼고 세어서, 시작한 때가 이 시각 이하면 기한이 지났다', () => {
    expect(elapsedCutoff(kst('12:00'), 24, [])).toEqual(kst('12:00', 19));
    expect(elapsedCutoff(kst('12:00'), 24, [NIGHT])).toEqual(kst('10:00', 19));
    // 지금 하고 있는 점검은 지금까지만, 예약해 둔 점검은 빼지 않는다
    expect(elapsedCutoff(kst('03:00'), 24, [NIGHT])).toEqual(kst('02:00', 19));
    expect(elapsedCutoff(kst('01:00'), 24, [NIGHT])).toEqual(kst('01:00', 19));
  });

  it('점검이 여럿이거나 겹쳐도 extendDeadline과 같은 답을 준다', () => {
    const periods = [
      pause('23:00', '23:59', 19),
      NIGHT,
      pause('03:00', '04:30'),
      pause('09:15', '10:00'),
    ];
    const at = (minutes: number) => new Date(kst('12:00', 19).getTime() + minutes * 60_000);
    let expired = 0;
    for (let from = 0; from < 24 * 60; from += 17) {
      for (let now = from; now < 48 * 60; now += 23) {
        const due = extendDeadline(at(from), at(from + 6 * 60), periods);
        const passed = due <= at(now);
        expect(at(from) <= elapsedCutoff(at(now), 6, periods)).toBe(passed);
        if (passed) expired += 1;
      }
    }
    expect(expired).toBeGreaterThan(1000);
  });
});
