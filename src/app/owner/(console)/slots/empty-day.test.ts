import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import type { BusinessHours } from '@/db/schema/shops';

import { emptyDayMessage } from './empty-day';
import type { SlotMenuOption } from './slot-form';
import { TimeStep } from './slot-form-steps';
import { groupByKstDate, startCandidates, type StartWindow } from './slot-time';

const at = (kst: string) => new Date(`${kst}+09:00`);

/** 매일 10:00~19:00. 1월 13일(수)만 바꿔 볼 수 있다 */
const hoursWith = (wednesday: { open: string; close: string } | { closed: true }): BusinessHours =>
  [0, 1, 2, 3, 4, 5, 6].map((weekday) =>
    weekday === 3 ? { weekday, ...wednesday } : { weekday, open: '10:00', close: '19:00' },
  ) as BusinessHours;
const HOURS = hoursWith({ open: '10:00', close: '19:00' });
const CUT = { name: '여성 커트', durationMinutes: 60 };

/** 지금 고를 수 있는 날짜 가운데 그 날의 후보 시각 */
const startsOf = (dateKey: string, now: Date, window: StartWindow = 'advance') =>
  groupByKstDate(startCandidates(now, window)).find((day) => day.dateKey === dateKey)!.starts;

const HOURS_MESSAGE =
  '이 날은 영업시간 안에 여성 커트를 끝낼 수 있는 시각이 없어요. 다른 날을 골라 주세요.';

describe('고를 시각이 하나도 없는 날의 안내 (SLOT-02, #1034 102번)', () => {
  it('14일째 날을 영업 시작 전에 고르면 영업시간이 아니라 14일 때문이라고 알려 준다', () => {
    const starts = startsOf('2027-01-13', at('2026-12-30T09:10:00'));
    expect(emptyDayMessage(starts, CUT, HOURS, 'advance')).toBe(
      '지금부터 14일 안의 시각만 올릴 수 있어서 이 날은 아직 고를 시각이 없어요. 다른 날을 골라 주세요.',
    );
  });

  it('게시중 매물을 고칠 때는 48시간 때문이라고 알려 준다', () => {
    const starts = startsOf('2027-01-01', at('2026-12-30T09:10:00'), 'published');
    expect(emptyDayMessage(starts, CUT, HOURS, 'published')).toBe(
      '고객에게 이미 보이는 매물은 지금부터 48시간 안의 시각으로만 바꿀 수 있어서 이 날은 고를 시각이 없어요. 다른 날을 골라 주세요.',
    );
  });

  it('마지막 날이어도 영업시간이 짧아 끝낼 수 없으면 영업시간 때문이라고 알려 준다', () => {
    const starts = startsOf('2027-01-13', at('2026-12-30T09:10:00'));
    const short = hoursWith({ open: '10:00', close: '10:30' });
    expect(emptyDayMessage(starts, CUT, short, 'advance')).toBe(HOURS_MESSAGE);
  });

  it('마지막 날이 아니면 영업시간 때문이라고 알려 준다(다음 날의 영업시간은 보지 않는다)', () => {
    // 오늘(12/30 수)은 이미 문을 닫을 때가 됐고, 내일은 10시에 연다
    const starts = startsOf('2026-12-30', at('2026-12-30T18:30:00'));
    expect(emptyDayMessage(starts, CUT, HOURS, 'advance')).toBe(HOURS_MESSAGE);
  });

  it('② 시간 화면에 그 안내가 나오고, 고를 시각이 있는 날에는 나오지 않는다', () => {
    const html = (now: Date) =>
      renderToStaticMarkup(
        createElement(TimeStep, {
          menu: CUT as SlotMenuOption,
          days: groupByKstDate(startCandidates(now)),
          todayKey: '2026-12-30',
          startWindow: 'advance',
          dateKey: '2027-01-13',
          businessHours: HOURS,
          busyRanges: [],
          startIso: null,
          onChooseDate: () => {},
          onChooseStart: () => {},
        }),
      );
    expect(html(at('2026-12-30T09:10:00'))).toContain('이 날은 아직 고를 시각이 없어요');
    // 10시 10분이면 14일째 날의 10:00을 고를 수 있다
    expect(html(at('2026-12-30T10:10:00'))).toContain('>10:00</button>');
    expect(html(at('2026-12-30T10:10:00'))).not.toContain('고를 시각이 없어요');
  });
});
