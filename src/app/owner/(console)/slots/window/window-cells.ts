// 시간대 매물 ① 날짜·시간대의 시간표 계산 (#308, S-201 두 번째 방식). 화면('use client')과 테스트가 같이 쓴다.
// 고른 날의 영업 구간(slot-time.ts openSpans, 입력하지 않은 요일은 하루 전체)을 30분 칸(SLOT_START_STEP_MINUTES)으로 나누고,
// 드래그로 켠 칸의 이어진 묶음을 시간대 하나로 본다(예: 10:00~12:00, 13:00~18:00 → 시간대 두 개).
// 새벽까지 여는 샵(11/11 nnoinn)은 그 날 아래에 다음 날 새벽 칸이 이어지고(18:00 ~ 02:00(익일)을 시간대 하나로 올릴 수 있다),
// 맨 위에는 전날 영업이 이어진 새벽 칸이 온다(그 날짜의 매물이다).
// 지난 시각, 시작까지 20분이 안 남은 시각(#931), 14일 밖, 이미 올린 매물·시간대와 겹치는 칸은 잠그고 켜지 않는다.
// 서버(createSlotWindows)가 저장할 때 다시 확인한다.
// 다음 날 시각은 "02:00(익일)"처럼 쓴다. "24:00"·"다음 날 02:00"은 쓰지 않는다(11/13 nnoinn, 공통 함수 formatEndTime·withNextDayMark).

import type { BusinessHours } from '@/db/schema/shops';
import { formatDuration } from '@/lib/format';
import {
  addMinutes,
  formatEndTime,
  formatKstTime,
  kstDateKey,
  kstToUtc,
  withNextDayMark,
} from '@/lib/time';
import {
  ADVANCE_LISTING_DAYS,
  BOOKING_CLOSE_MINUTES,
  bookingCutoff,
  SLOT_START_STEP_MINUTES,
} from '@/server/policy';

import { partsOfKey } from '../calendar-days';
import { latestStart, type OpenSpan, openSpans, rangesOverlap, type TimeRange } from '../slot-time';

const DAY_MINUTES = 24 * 60;

/** 칸을 고를 수 없는 이유 */
export type CellLock = 'past' | 'soon' | 'tooFar' | 'busy';

export const CELL_LOCK_LABELS: Record<CellLock, string> = {
  past: '지난 시각',
  // 시작까지 20분이 안 남아 손님이 예약할 수 없는 칸(#931). 아직 지나지 않아서 '지난 시각'과 나눈다
  soon: '곧 시작',
  tooFar: `${ADVANCE_LISTING_DAYS}일 밖`,
  busy: '이미 올린 매물',
};

/** 시간표 한 칸(30분). nextDay는 고른 날의 다음 날 새벽 칸(그 날 영업이 자정을 넘겨 이어진 칸) */
export type WindowCell = { start: Date; end: Date; lock: CellLock | null; nextDay: boolean };

/**
 * 그 날 시간표에 놓을 영업 구간(그 날 자정부터 지난 분, 시간 순서). 영업시간을 입력하지 않은 요일은 하루 전체(0~24시),
 * 쉬는 날은 전날에서 이어진 새벽만(없으면 빈 목록). 30분 단위가 아닌 예전 영업시간(예: 10:15~20:45)은 안쪽 30분 칸(10:30~20:30)으로 맞춘다
 */
export function daySpans(dateKey: string, hours: BusinessHours): OpenSpan[] {
  const step = SLOT_START_STEP_MINUTES;
  return (openSpans(dateKey, hours) ?? [{ start: 0, end: DAY_MINUTES }])
    .map((span) => ({
      start: Math.ceil(span.start / step) * step,
      end: Math.floor(span.end / step) * step,
    }))
    .filter((span) => span.start < span.end);
}

/** 자정부터 지난 분을 "HH:MM"으로. 자정이나 그 뒤(다음 날)면 "(익일)". 예: 570 → "09:30", 1440 → "00:00(익일)", 1560 → "02:00(익일)" */
export function minutesLabel(minutes: number): string {
  const pad = (value: number) => String(value).padStart(2, '0');
  if (minutes >= DAY_MINUTES) return withNextDayMark(minutesLabel(minutes - DAY_MINUTES));
  return `${pad(Math.floor(minutes / 60))}:${pad(minutes % 60)}`;
}

/** 영업 구간 이름. 예: "18:00~02:00(익일)" */
export function spanLabel(span: OpenSpan): string {
  return `${minutesLabel(span.start)}~${minutesLabel(span.end)}`;
}

/** 그 날의 시간표 칸. 지금(서버 시각)과 이미 올린 시간(busy)으로 잠글 칸을 정한다 */
export function dayCells(
  dateKey: string,
  hours: BusinessHours,
  now: Date,
  busy: TimeRange[],
): WindowCell[] {
  const midnight = kstToUtc({ ...partsOfKey(dateKey), hour: 0, minute: 0 });
  const last = latestStart(now);
  const cutoff = bookingCutoff(now);
  const cells: WindowCell[] = [];
  for (const span of daySpans(dateKey, hours)) {
    for (let minute = span.start; minute + SLOT_START_STEP_MINUTES <= span.end;) {
      const start = addMinutes(midnight, minute);
      const nextDay = minute >= DAY_MINUTES;
      minute += SLOT_START_STEP_MINUTES;
      const cell = { start, end: addMinutes(midnight, minute) };
      // 지금과 같은 시각에 시작하는 칸도 지난 것으로, 딱 20분 남은 칸도 곧 시작으로 본다(checkStart와 같다)
      const lock: CellLock | null =
        start.getTime() <= now.getTime()
          ? 'past'
          : start.getTime() <= cutoff.getTime()
            ? 'soon'
            : start.getTime() > last.getTime()
              ? 'tooFar'
              : busy.some((item) => rangesOverlap(cell, item))
                ? 'busy'
                : null;
      cells.push({ ...cell, lock, nextDay });
    }
  }
  return cells;
}

/**
 * 고른 칸을 기억하는 값: 칸이 시작하는 시각(ms). 몇 번째 칸인지로 기억하면, 시간을 고른 채 영업시간을 바꾸고
 * 돌아왔을 때 같은 번호의 다른 시각이 골라진다(여는 시각을 1시간 당기면 12:00~14:00이 11:00~13:00이 됐다, #1034 원-5)
 */
export function cellKey(cell: Pick<WindowCell, 'start'>): number {
  return cell.start.getTime();
}

/** 고른 시간이 영업시간 밖이 됐을 때의 안내(시간대 등록, 부분 마감) */
export const CHOSEN_OUTSIDE_HOURS_MESSAGE =
  '영업시간이 바뀌어서 고른 시간을 비웠어요. 다시 골라 주세요';

/** 고른 칸이 하나라도 시간표에서 없어졌는지(영업시간을 줄였거나 쉬는 날로 바꿨을 때). 잠기기만 한 칸은 시간표에 남아 있다 */
export function chosenOutsideHours(
  cells: readonly WindowCell[],
  selected: ReadonlySet<number>,
): boolean {
  if (selected.size === 0) return false;
  const shown = new Set(cells.map(cellKey));
  return [...selected].some((key) => !shown.has(key));
}

/** 시간표를 열어 둔 사이 고른 시간의 일부가 지났을 때의 안내(시간대 등록, SLOT-27) */
export const CHOSEN_CELLS_PASSED_MESSAGE = `시작 ${BOOKING_CLOSE_MINUTES}분 전이 지난 시간은 뺐어요. 고른 시간을 확인해 주세요`;

/** 고른 시간이 모두 지났을 때의 안내 */
export const CHOSEN_ALL_PASSED_MESSAGE = `시작 ${BOOKING_CLOSE_MINUTES}분 전이 지나서 고른 시간을 비웠어요. 다시 골라 주세요`;

/**
 * 고른 칸에서 이미 지났거나 시작까지 20분이 안 남은 칸을 뺀 것. 뺄 칸이 없으면 null.
 * 그대로 두면 selectedRanges가 그 칸만 말없이 빼서, 고른 것보다 짧은 시간대가 올라간다
 */
export function withoutPassedCells(
  cells: readonly WindowCell[],
  selected: ReadonlySet<number>,
): Set<number> | null {
  const passed = cells
    .filter((cell) => cell.lock === 'past' || cell.lock === 'soon')
    .map(cellKey)
    .filter((key) => selected.has(key));
  if (passed.length === 0) return null;
  const rest = new Set(selected);
  passed.forEach((key) => rest.delete(key));
  return rest;
}

/**
 * 드래그나 Shift+누르기: from 칸부터 to 칸까지(순서 상관없음) 잠기지 않은 칸을 모두 켜거나(on) 끈다.
 * from·to는 칸 번호, base와 돌려주는 값은 켜진 칸의 시작 시각(cellKey)이다. base는 드래그를 시작할 때 켜져 있던 칸이다. 그래서 빨리 끌어서 건너뛴 칸이 있어도, 되돌아가면 원래대로 돌아온다
 */
export function paintCells(
  base: ReadonlySet<number>,
  cells: readonly WindowCell[],
  from: number,
  to: number,
  on: boolean,
): Set<number> {
  const next = new Set(base);
  const [low, high] = from <= to ? [from, to] : [to, from];
  for (let index = low; index <= high; index += 1) {
    if (!cells[index] || cells[index].lock) continue;
    if (on) next.add(cellKey(cells[index]));
    else next.delete(cellKey(cells[index]));
  }
  return next;
}

/** 켜진 칸의 이어진 묶음. 꺼진 칸이나 잠긴 칸에서 끊긴다. 묶음 하나가 시간대 하나다 */
export function selectedRanges(
  cells: readonly WindowCell[],
  selected: ReadonlySet<number>,
): TimeRange[] {
  const ranges: TimeRange[] = [];
  cells.forEach((cell) => {
    if (!selected.has(cellKey(cell)) || cell.lock) return;
    const previous = ranges.at(-1);
    if (previous?.end.getTime() === cell.start.getTime()) {
      previous.end = cell.end;
    } else {
      ranges.push({ start: cell.start, end: cell.end });
    }
  });
  return ranges;
}

/**
 * 묶음 하나. 예: "13:00~18:00", "22:00~02:00(익일)", 자정에 끝나면 "23:30~00:00(익일)".
 * dateKey(고른 날)를 주면 그 다음 날 새벽에 시작하는 묶음은 시작·끝 모두 "(익일)"이다(예: "00:30(익일)~02:00(익일)")
 */
export function rangeLabel(range: TimeRange, dateKey?: string): string {
  if (dateKey && kstDateKey(range.start) !== dateKey) {
    return `${withNextDayMark(formatKstTime(range.start))}~${withNextDayMark(formatKstTime(range.end))}`;
  }
  return `${formatKstTime(range.start)}~${formatEndTime(range.start, range.end)}`;
}

/** 고른 시간 요약. 예: "10:00~12:00, 13:00~18:00 (총 7시간)". 아무것도 안 켰으면 null */
export function rangesSummary(ranges: readonly TimeRange[], dateKey?: string): string | null {
  if (ranges.length === 0) return null;
  const minutes = ranges.reduce(
    (sum, range) => sum + (range.end.getTime() - range.start.getTime()) / 60_000,
    0,
  );
  return `${ranges.map((range) => rangeLabel(range, dateKey)).join(', ')} (총 ${formatDuration(minutes)})`;
}

// ── 시간표 모양(11/22 정민석) ──
// 칸 묶음(덩어리)마다 둥근 카드 하나를 그리고, 고른 시간·잠긴 시간은 칸 위에 둥근 막대로 그린다.

/** 시간표 덩어리(둥근 카드 하나): first~last 칸 */
export type TimetableSegment = { first: number; last: number };

/**
 * 칸을 덩어리로 나눈다. 줄의 첫 칸(rowsPerColumn마다 다음 줄), 앞 칸과 시간이 이어지지 않는 칸(전날에서 이어진 새벽과
 * 그 날 영업 사이), 다음 날 새벽이 시작하는 칸에서 끊는다
 */
export function timetableSegments(
  cells: readonly WindowCell[],
  rowsPerColumn: number,
): TimetableSegment[] {
  const segments: TimetableSegment[] = [];
  cells.forEach((cell, index) => {
    const previous = cells[index - 1];
    const current = segments.at(-1);
    const breaks =
      !previous ||
      !current ||
      index % rowsPerColumn === 0 ||
      previous.end.getTime() !== cell.start.getTime() ||
      (cell.nextDay && !previous.nextDay);
    if (breaks) segments.push({ first: index, last: index });
    else current.last = index;
  });
  return segments;
}

/**
 * 덩어리 안 막대 하나. from은 덩어리 첫 칸부터 센 위치, cells는 칸 수.
 * label은 막대에 적는 글: 고른 시간은 묶음 시간(예: "13:00~18:00"), 잠긴 시간은 이유. 고른 묶음이 앞 덩어리에서 이어지면 null
 */
export type TimetableBar = {
  kind: 'selected' | 'locked';
  from: number;
  cells: number;
  label: string | null;
};

/** 덩어리 안의 막대: 켜진 칸이 이어진 묶음(고른 시간)과 같은 이유로 잠긴 칸이 이어진 묶음 */
export function segmentBars(
  cells: readonly WindowCell[],
  selected: ReadonlySet<number>,
  segment: TimetableSegment,
  dateKey?: string,
): TimetableBar[] {
  const ranges = selectedRanges(cells, selected);
  const kindOf = (index: number) =>
    cells[index].lock ? cells[index].lock : selected.has(cellKey(cells[index])) ? 'selected' : null;
  const bars: TimetableBar[] = [];
  let index = segment.first;
  while (index <= segment.last) {
    const kind = kindOf(index);
    let end = index;
    while (kind && end < segment.last && kindOf(end + 1) === kind) end += 1;
    if (kind === 'selected') {
      const start = cells[index].start.getTime();
      const range = ranges.find((item) => item.start.getTime() === start);
      bars.push({
        kind: 'selected',
        from: index - segment.first,
        cells: end - index + 1,
        label: range ? rangeLabel(range, dateKey) : null,
      });
    } else if (kind) {
      bars.push({
        kind: 'locked',
        from: index - segment.first,
        cells: end - index + 1,
        label: CELL_LOCK_LABELS[kind],
      });
    }
    index = end + 1;
  }
  return bars;
}
