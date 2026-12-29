import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import type { BusinessHours } from '@/db/schema/shops';

import type { SlotMenuOption } from './slot-form';
import { TimeStep } from './slot-form-steps';
import { groupByKstDate, hoursEnteredOn, NO_HOURS_DAY_NOTE, startCandidates } from './slot-time';

const NOW = new Date('2026-12-30T09:10:00+09:00');
// 목요일(12/31)은 10:00~19:00, 금요일(1/1)은 쉬는 날. 토요일(1/2)은 적지 않았다
const HOURS: BusinessHours = [
  { weekday: 4, open: '10:00', close: '19:00' },
  { weekday: 5, closed: true },
];
const HOURS_NOTE = '매장 설정의 영업시간 안에 끝나는 시각만 보여요.';

const timeStep = (dateKey: string) =>
  renderToStaticMarkup(
    createElement(TimeStep, {
      menu: { name: '여성 커트', durationMinutes: 60 } as SlotMenuOption,
      days: groupByKstDate(startCandidates(NOW)),
      todayKey: '2026-12-30',
      startWindow: 'advance',
      dateKey,
      businessHours: HOURS,
      busyRanges: [],
      startIso: null,
      onChooseDate: () => {},
      onChooseStart: () => {},
    }),
  );

describe('영업시간을 적지 않은 요일의 안내 (SLOT-04, #1034 103번)', () => {
  it('그 요일을 적었는지 본다. 쉬는 날도 적은 것이다', () => {
    expect(hoursEnteredOn('2026-12-31', HOURS)).toBe(true);
    expect(hoursEnteredOn('2027-01-01', HOURS)).toBe(true);
    expect(hoursEnteredOn('2027-01-02', HOURS)).toBe(false);
  });

  it('한 시술 ② 시간: 적지 않은 요일은 새벽도 보여 주고, 영업시간 안이라고 하지 않는다', () => {
    const html = timeStep('2027-01-02');
    expect(html).toContain('>03:00</button>');
    expect(html).toContain(NO_HOURS_DAY_NOTE);
    expect(html).not.toContain(HOURS_NOTE);
  });

  it('한 시술 ② 시간: 적은 요일은 영업시간 안의 시각만 보여 준다고 알려 준다', () => {
    const html = timeStep('2026-12-31');
    expect(html).not.toContain('>03:00</button>');
    expect(html).toContain(HOURS_NOTE);
    expect(html).not.toContain(NO_HOURS_DAY_NOTE);
  });
});
