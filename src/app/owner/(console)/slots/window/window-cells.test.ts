import { describe, expect, it } from 'vitest';

import type { BusinessHours } from '@/db/schema/shops';
import { formatKstTime } from '@/lib/time';

import {
  CELL_LOCK_LABELS,
  cellKey,
  chosenOutsideHours,
  dayCells,
  daySpans,
  minutesLabel,
  paintCells,
  rangeLabel,
  rangesSummary,
  segmentBars,
  selectedRanges,
  spanLabel,
  timetableSegments,
  withoutPassedCells,
} from './window-cells';

const kst = (iso: string) => new Date(`${iso}+09:00`);
// 2026-11-12는 목요일(4)
const THURSDAY = '2026-11-12';
const hours: BusinessHours = [
  { weekday: 4, open: '10:00', close: '14:00' },
  { weekday: 0, closed: true },
];
// 10:30 칸이 20분 넘게 남아 열려 있는 시각(시작 20분 전 잠금은 아래 '곧 시작' 테스트에서 본다)
const now = kst('2026-11-12T10:05:00');
const starts = (cells: { start: Date }[]) => cells.map((cell) => formatKstTime(cell.start));
/** 켜진 칸(시작 시각)을 읽기 쉽게 칸 번호로 적는다 */
const picked = (cells: { start: Date }[], indexes: number[]) =>
  new Set(indexes.map((index) => cells[index].start.getTime()));

describe('시간대 매물 ① 시간표 (#308)', () => {
  it('영업시간을 30분 칸으로, 입력하지 않은 요일은 하루 전체, 쉬는 날은 없음', () => {
    expect(daySpans(THURSDAY, hours)).toEqual([{ start: 600, end: 840 }]);
    // 금요일은 입력하지 않았다
    expect(daySpans('2026-11-13', hours)).toEqual([{ start: 0, end: 1440 }]);
    expect(daySpans('2026-11-15', hours)).toEqual([]);
    expect(minutesLabel(570)).toBe('09:30');
    expect(minutesLabel(1440)).toBe('00:00(익일)');
    expect(minutesLabel(1560)).toBe('02:00(익일)');
    // 30분 단위가 아닌 예전 값은 안쪽 칸으로
    expect(daySpans(THURSDAY, [{ weekday: 4, open: '10:15', close: '13:45' }])).toEqual([
      { start: 630, end: 810 },
    ]);
  });

  it('새벽까지 영업(11/11): 전날에서 이어진 새벽은 맨 위, 그 날 영업은 다음 날 새벽 칸까지', () => {
    // 수 18:00 ~ 목 02:00, 목 20:00 ~ 금 01:00
    const night: BusinessHours = [
      { weekday: 3, open: '18:00', close: '02:00' },
      { weekday: 4, open: '20:00', close: '01:00' },
    ];
    const spans = daySpans(THURSDAY, night);
    expect(spans.map(spanLabel)).toEqual(['00:00~02:00', '20:00~01:00(익일)']);
    const cells = dayCells(THURSDAY, night, now, []);
    expect(starts(cells)).toEqual([
      '00:00',
      '00:30',
      '01:00',
      '01:30',
      '20:00',
      '20:30',
      '21:00',
      '21:30',
      '22:00',
      '22:30',
      '23:00',
      '23:30',
      '00:00',
      '00:30',
    ]);
    expect(cells.map((cell) => cell.nextDay)).toEqual([...Array(12).fill(false), true, true]);
    // 새벽 칸은 지금(목 10:05)보다 이르니 지난 시각
    expect(cells.slice(0, 4).every((cell) => cell.lock === 'past')).toBe(true);
    // 자정을 넘겨도 이어진 칸은 시간대 하나
    const ranges = selectedRanges(cells, picked(cells, [10, 11, 12, 13]));
    expect(ranges.map((range) => rangeLabel(range, THURSDAY))).toEqual(['23:00~01:00(익일)']);
    // 다음 날에 시작하는 묶음은 시작·끝 모두 "(익일)"
    expect(rangesSummary(selectedRanges(cells, picked(cells, [13])), THURSDAY)).toBe(
      '00:30(익일)~01:00(익일) (총 30분)',
    );
    // 쉬는 날이어도 전날에서 이어진 새벽은 남는다
    expect(daySpans(THURSDAY, [night[0], { weekday: 4, closed: true }]).map(spanLabel)).toEqual([
      '00:00~02:00',
    ]);
  });

  it('칸: 지난 시각(지금과 같은 시작 포함), 이미 올린 시간과 겹치는 칸은 잠근다', () => {
    const busy = [{ start: kst('2026-11-12T12:00:00'), end: kst('2026-11-12T13:00:00') }];
    const cells = dayCells(THURSDAY, hours, now, busy);
    expect(starts(cells)).toEqual([
      '10:00',
      '10:30',
      '11:00',
      '11:30',
      '12:00',
      '12:30',
      '13:00',
      '13:30',
    ]);
    expect(cells.map((cell) => cell.lock)).toEqual([
      'past',
      null,
      null,
      null,
      'busy',
      'busy',
      null,
      null,
    ]);
    const atStart = dayCells(THURSDAY, hours, kst('2026-11-12T10:30:00'), []);
    expect(atStart[1].lock).toBe('past');
    expect(dayCells('2026-11-15', hours, now, [])).toEqual([]);
  });

  it('칸: 시작까지 20분이 안 남은 칸은 곧 시작으로 잠근다. 딱 20분 남아도 잠근다(#931)', () => {
    const lockAt = (time: string) =>
      dayCells(THURSDAY, hours, kst(`2026-11-12T${time}`), [])
        .slice(0, 3)
        .map((cell) => cell.lock);
    // 10:30 칸이 20분 1초 남음 → 열림
    expect(lockAt('10:09:59')).toEqual(['past', null, null]);
    // 10:30 칸이 딱 20분 남음 → 곧 시작
    expect(lockAt('10:10:00')).toEqual(['past', 'soon', null]);
    // 10:30 칸은 지났고, 11:00 칸은 15분 남음
    expect(lockAt('10:45:00')).toEqual(['past', 'past', 'soon']);
    expect(CELL_LOCK_LABELS.soon).toBe('곧 시작');
  });

  it('14일 밖에서 시작하는 칸은 잠근다', () => {
    // 지금부터 14일 뒤 = 11/26 10:10. 그 뒤에 시작하는 칸은 잠긴다
    const cells = dayCells('2026-11-26', hours, now, []);
    expect(cells[0].lock).toBeNull();
    expect(cells[1].lock).toBe('tooFar');
    // 딱 14일 뒤(11/12 10:00 → 11/26 10:00)에 시작하는 칸은 올릴 수 있다
    const exact = dayCells('2026-11-26', hours, kst('2026-11-12T10:00:00'), []);
    expect(exact[0].lock).toBeNull();
    expect(exact[1].lock).toBe('tooFar');
  });

  it('번호가 이어져도 시각이 끊긴 칸(전날 새벽과 그 날 영업 사이)은 다른 묶음', () => {
    // 수 18:00 ~ 목 02:00, 목 20:00 ~ 금 01:00. 목 01:30 칸(3번)과 20:00 칸(4번)은 번호만 이어진다
    const night: BusinessHours = [
      { weekday: 3, open: '18:00', close: '02:00' },
      { weekday: 4, open: '20:00', close: '01:00' },
    ];
    const cells = dayCells(THURSDAY, night, kst('2026-11-11T12:00:00'), []);
    const ranges = selectedRanges(cells, picked(cells, [3, 4]));
    expect(ranges.map((range) => rangeLabel(range))).toEqual(['01:30~02:00', '20:00~20:30']);
  });

  it('30분 칸으로 맞추고 나서 남는 시간이 없는 구간은 시간표에서 뺀다', () => {
    // 10:15 ~ 10:45는 안쪽 30분 칸으로 맞추면 10:30 ~ 10:30
    expect(daySpans(THURSDAY, [{ weekday: 4, open: '10:15', close: '10:45' }])).toEqual([]);
  });

  it('하루 전체 시간표의 마지막 칸은 자정에 끝나고 "00:00(익일)"로 보인다', () => {
    const cells = dayCells('2026-11-13', hours, now, []);
    expect(cells).toHaveLength(48);
    expect(rangeLabel(cells[47])).toBe('23:30~00:00(익일)');
  });

  it('드래그: 시작한 칸부터 지금 칸까지 잠기지 않은 칸을 켜고, 되돌아가면 시작할 때 값으로', () => {
    const busy = [{ start: kst('2026-11-12T12:00:00'), end: kst('2026-11-12T13:00:00') }];
    const cells = dayCells(THURSDAY, hours, now, busy);
    // 10:30부터 아래로 13:30까지 끌기. 잠긴 12:00·12:30과 지난 10:00은 켜지지 않는다
    const painted = paintCells(new Set(), cells, 1, 7, true);
    expect(painted).toEqual(picked(cells, [1, 2, 3, 6, 7]));
    // 거꾸로 끌어도 같다
    expect(paintCells(new Set(), cells, 7, 1, true)).toEqual(painted);
    // 켜진 칸에서 시작하면 끈다
    expect(paintCells(painted, cells, 2, 3, false)).toEqual(picked(cells, [1, 6, 7]));
    // 시작할 때 값(base)은 그대로 둔다
    expect(paintCells(painted, cells, 1, 1, true)).toEqual(painted);
  });

  it('켜진 칸의 이어진 묶음이 시간대 하나. 요약은 묶음과 총 시간', () => {
    const cells = dayCells(THURSDAY, hours, now, []);
    const ranges = selectedRanges(cells, picked(cells, [1, 2, 3, 6, 7]));
    expect(ranges.map((range) => rangeLabel(range))).toEqual(['10:30~12:00', '13:00~14:00']);
    expect(rangesSummary(ranges)).toBe('10:30~12:00, 13:00~14:00 (총 2시간 30분)');
    expect(rangesSummary([])).toBeNull();
  });

  it('고른 칸이 그 사이 잠겼으면(시간이 지나 지난 시각) 그 칸만 빼고 묶는다', () => {
    // 지금 10:10이라 10:00 칸(0번)은 지난 시각이다
    const cells = dayCells(THURSDAY, hours, now, []);
    const ranges = selectedRanges(cells, picked(cells, [0, 1, 2]));
    expect(ranges.map((range) => rangeLabel(range))).toEqual(['10:30~11:30']);
  });
});

describe('시간을 고른 채 영업시간을 바꾸고 돌아왔을 때 (#1034 원-5)', () => {
  const opensAt = (open: string): BusinessHours => [{ weekday: 5, open, close: '20:00' }];
  const FRIDAY = '2026-11-13';
  const before = dayCells(FRIDAY, opensAt('10:00'), now, []);
  // 12:00~14:00
  const chosen = paintCells(new Set(), before, 4, 7, true);
  const labels = (cells: ReturnType<typeof dayCells>) =>
    selectedRanges(cells, chosen).map((range) => rangeLabel(range));

  it('여는 시각을 앞당기거나 늦춰도 고른 시간은 그대로다', () => {
    expect(labels(before)).toEqual(['12:00~14:00']);
    for (const open of ['09:00', '11:30', '12:00']) {
      const after = dayCells(FRIDAY, opensAt(open), now, []);
      expect(labels(after), open).toEqual(['12:00~14:00']);
      expect(chosenOutsideHours(after, chosen), open).toBe(false);
    }
  });

  it('고른 시간이 하나라도 영업시간 밖이 되면 알려 준다. 쉬는 날로 바꿔도 같다', () => {
    expect(chosenOutsideHours(dayCells(FRIDAY, opensAt('12:30'), now, []), chosen)).toBe(true);
    const closed: BusinessHours = [{ weekday: 5, closed: true }];
    expect(chosenOutsideHours(dayCells(FRIDAY, closed, now, []), chosen)).toBe(true);
  });

  it('고른 칸이 없거나, 고른 칸이 잠기기만 했으면 영업시간 밖으로 보지 않는다', () => {
    expect(chosenOutsideHours([], new Set())).toBe(false);
    const busy = [{ start: kst('2026-11-13T12:00:00'), end: kst('2026-11-13T13:00:00') }];
    const locked = dayCells(FRIDAY, opensAt('10:00'), now, busy);
    expect(chosenOutsideHours(locked, chosen)).toBe(false);
    expect(labels(locked)).toEqual(['13:00~14:00']);
  });
});

describe('시간표를 열어 둔 사이 고른 시간이 지났을 때 (SLOT-27, #1034 101번)', () => {
  const at = (time: string) => dayCells(THURSDAY, hours, kst(`2026-11-12T${time}`), []);
  // 10:30~12:00을 고른다
  const chosen = new Set(
    at('10:05:00')
      .slice(1, 4)
      .map((cell) => cellKey(cell)),
  );
  const rest = (time: string) => {
    const kept = withoutPassedCells(at(time), chosen);
    return kept && rangesSummary(selectedRanges(at(time), kept));
  };

  it('고른 칸이 시작 20분 안으로 들어오면 그 칸만 빼고 나머지는 둔다', () => {
    expect(rest('10:09:59')).toBeNull();
    expect(rest('10:10:00')).toBe('11:00~12:00 (총 1시간)');
    expect(rest('10:45:00')).toBe('11:30~12:00 (총 30분)');
  });

  it('고른 칸이 모두 지나면 하나도 남기지 않는다', () => {
    expect(withoutPassedCells(at('13:00:00'), chosen)).toEqual(new Set());
  });

  it('고르지 않은 칸이 지났거나 고른 칸이 다른 매물로 잠겼으면 그대로 둔다', () => {
    const later = new Set([...chosen].slice(1));
    expect(withoutPassedCells(at('10:10:00'), later)).toBeNull();
    const busy = [{ start: kst('2026-11-12T11:00:00'), end: kst('2026-11-12T11:30:00') }];
    const locked = dayCells(THURSDAY, hours, kst('2026-11-12T10:05:00'), busy);
    expect(withoutPassedCells(locked, chosen)).toBeNull();
    expect(withoutPassedCells([], new Set())).toBeNull();
  });
});

describe('시간표 모양: 덩어리·막대 (11/22, 둥근 카드와 막대)', () => {
  const night: BusinessHours = [
    { weekday: 3, open: '18:00', close: '02:00' },
    { weekday: 4, open: '20:00', close: '01:00' },
  ];

  it('덩어리는 줄의 첫 칸, 시간이 끊긴 곳, 다음 날 새벽이 시작하는 곳에서 나눈다', () => {
    expect(timetableSegments(dayCells(THURSDAY, hours, now, []), 8)).toEqual([
      { first: 0, last: 7 },
    ]);
    // 목 00:00~02:00(전날에서 이어짐) / 20:00~24:00 / 금 00:00~01:00
    expect(timetableSegments(dayCells(THURSDAY, night, now, []), 14)).toEqual([
      { first: 0, last: 3 },
      { first: 4, last: 11 },
      { first: 12, last: 13 },
    ]);
    // 하루 전체 48칸을 두 줄(24칸씩)로
    expect(timetableSegments(dayCells('2026-11-13', hours, now, []), 24)).toEqual([
      { first: 0, last: 23 },
      { first: 24, last: 47 },
    ]);
    expect(timetableSegments([], 24)).toEqual([]);
  });

  it('막대: 켜진 칸 묶음은 묶음 시간을, 잠긴 칸 묶음은 이유를 적는다. 잠긴 칸은 켜져 있어도 잠긴 막대', () => {
    const busy = [{ start: kst('2026-11-12T12:00:00'), end: kst('2026-11-12T13:00:00') }];
    const cells = dayCells(THURSDAY, hours, now, busy);
    // 10:00(지난 시각)도 켜져 있지만 잠긴 막대로 그린다
    expect(
      segmentBars(cells, picked(cells, [0, 1, 2, 6]), { first: 0, last: 7 }, THURSDAY),
    ).toEqual([
      { kind: 'locked', from: 0, cells: 1, label: '지난 시각' },
      { kind: 'selected', from: 1, cells: 2, label: '10:30~11:30' },
      { kind: 'locked', from: 4, cells: 2, label: '이미 올린 매물' },
      { kind: 'selected', from: 6, cells: 1, label: '13:00~13:30' },
    ]);
    expect(segmentBars(cells, new Set(), { first: 1, last: 3 })).toEqual([]);
  });

  it('막대: 두 덩어리에 걸친 묶음은 앞 덩어리 막대에만 시각을 적는다(자정을 넘기면 "(익일)")', () => {
    // 하루 전체: 11:00~13:00이 두 줄(24번 칸)에 걸친다
    const day = dayCells('2026-11-13', hours, now, []);
    const selected = picked(day, [22, 23, 24, 25]);
    expect(segmentBars(day, selected, { first: 0, last: 23 }, '2026-11-13')).toEqual([
      { kind: 'selected', from: 22, cells: 2, label: '11:00~13:00' },
    ]);
    expect(segmentBars(day, selected, { first: 24, last: 47 }, '2026-11-13')).toEqual([
      { kind: 'selected', from: 0, cells: 2, label: null },
    ]);
    // 목 23:00 ~ 금 01:00
    const cells = dayCells(THURSDAY, night, kst('2026-11-11T12:00:00'), []);
    const late = picked(cells, [10, 11, 12, 13]);
    expect(segmentBars(cells, late, { first: 4, last: 11 }, THURSDAY)).toEqual([
      { kind: 'selected', from: 6, cells: 2, label: '23:00~01:00(익일)' },
    ]);
    expect(segmentBars(cells, late, { first: 12, last: 13 }, THURSDAY)).toEqual([
      { kind: 'selected', from: 0, cells: 2, label: null },
    ]);
  });

  it('막대: 뒤 덩어리의 잠긴 막대도 그 덩어리 첫 칸부터 세고, 덩어리 마지막 한 칸도 막대가 된다', () => {
    // 금요일 하루 전체(두 줄): 12:00~13:00과 23:30~24:00에 이미 올린 매물, 23:00 한 칸을 켰다
    const busy = [
      { start: kst('2026-11-13T12:00:00'), end: kst('2026-11-13T13:00:00') },
      { start: kst('2026-11-13T23:30:00'), end: kst('2026-11-14T00:00:00') },
    ];
    const day = dayCells('2026-11-13', hours, now, busy);
    expect(segmentBars(day, picked(day, [46]), { first: 24, last: 47 }, '2026-11-13')).toEqual([
      { kind: 'locked', from: 0, cells: 2, label: '이미 올린 매물' },
      { kind: 'selected', from: 22, cells: 1, label: '23:00~23:30' },
      { kind: 'locked', from: 23, cells: 1, label: '이미 올린 매물' },
    ]);
  });
});
