// 예약 현황 타임라인 (S-402). 날마다 세로 열 하나(주 보기 7열, 일 보기 1열), 왼쪽에 1시간마다 시각.
// - 디자이너가 할 서비스 일정을 보는 화면이라 예약만 있다(12/21 회의). 색은 예약 상세의 상태 배지와 같다(status-style.ts)
// - 일 보기: 예약마다 칸 하나에 서비스·디자이너·예약자·상태·옵션·금액을 적고, 겹치면 나란히 놓는다. 누르면 예약 상세
// - 주 보기: 시각·서비스·디자이너만 적는다. 겹치는 예약은 몇 건이든 칸 하나로 합치고, 누르면 그날 일 보기로 간다
// - 오늘 열 머리를 강조하고 지금 시각에 선을 긋는다(서버가 화면을 연 시각). 서버에서 그리는 부품이라 상태가 없다. PC 기준

import Link from 'next/link';
import { cn } from 'cn';

import { formatReservationCode } from '@/components/ui/reservation-code';
import { formatDuration, formatWon } from '@/lib/format';
import { formatEndTime, formatKstTime } from '@/lib/time';

import { minutesLabel } from '../slots/window/window-cells';
import { RESERVATION_VIEW_STYLE } from '../status-style';
import {
  bookingHref,
  dayLabel,
  mergedState,
  mergeOverlaps,
  type MinuteRange,
  type Placed,
  SCHEDULE_STATE_LABELS,
  type ScheduleBooking,
  type ScheduleQuery,
  type ScheduleState,
  scheduleHref,
  type WeekBlock,
} from './schedule';

/** 1시간 줄 높이(px). 일 보기는 한 칸에 여러 줄을 적어서 더 높다(30분 예약에 두 줄, 1시간 예약에 네 줄) */
const HOUR_PX: Record<ScheduleQuery['view'], number> = { week: 48, day: 84 };

/** 주 보기에서 이보다 짧은 칸(분)은 시작 시각과 서비스(겹친 칸은 건수)를 한 줄에 적는다 */
const SHORT_MINUTES = 45;

/** 시각(그 날 자정부터 지난 분)을 화면 자리(px)로 */
type ToPx = (minutes: number) => number;

type Column = {
  dateKey: string;
  /** 쉬는 날(그 요일을 쉬는 날로 입력했고 전날 영업이 새벽까지 이어지지도 않음). 머리에 "휴무", 열을 흐리게 */
  closed: boolean;
  bookings: Placed<ScheduleBooking>[];
};

export function ScheduleGrid({
  view,
  columns,
  range,
  todayKey,
  nowMinute,
}: {
  view: ScheduleQuery['view'];
  columns: Column[];
  range: MinuteRange;
  todayKey: string;
  /** 오늘 자정부터 지난 분(지금 시각 선). 오늘이 보는 날에 없으면 무시한다 */
  nowMinute: number;
}) {
  const px: ToPx = (minutes) => ((minutes - range.start) / 60) * HOUR_PX[view];
  const height = px(range.end);
  const hours = Array.from(
    { length: (range.end - range.start) / 60 + 1 },
    (_, index) => range.start + index * 60,
  );
  const template = { gridTemplateColumns: `4.5rem repeat(${columns.length}, minmax(0, 1fr))` };

  return (
    <div className="overflow-hidden rounded-xl bg-card ring-1 ring-foreground/10">
      <div className="grid border-b" style={template}>
        <div />
        {columns.map(({ dateKey, closed }) => {
          const today = dateKey === todayKey;
          return (
            <div
              key={dateKey}
              className="flex flex-col items-center gap-0.5 border-l px-2 py-2 text-center"
            >
              {view === 'week' ? (
                <Link
                  href={scheduleHref({ view: 'day', dateKey })}
                  className={cn(
                    'inline-flex rounded-md px-2 py-0.5 text-sm font-medium hover:bg-muted',
                    today && 'bg-primary text-primary-foreground hover:bg-primary/90',
                  )}
                  aria-label={`${dayLabel(dateKey)}${today ? ', 오늘' : ''} 하루 보기`}
                >
                  {dayLabel(dateKey)}
                </Link>
              ) : (
                <span
                  className={cn(
                    'inline-flex rounded-md px-2 py-0.5 text-sm font-medium',
                    today && 'bg-primary text-primary-foreground',
                  )}
                >
                  {dayLabel(dateKey)}
                  {today ? ' 오늘' : ''}
                </span>
              )}
              {closed ? <span className="text-xs text-muted-foreground">휴무</span> : null}
            </div>
          );
        })}
      </div>

      <div className="grid" style={template}>
        <div className="relative" style={{ height }} aria-hidden>
          {hours.map((minute) => (
            <span
              key={minute}
              className="absolute right-2 -translate-y-1/2 text-xs text-muted-foreground tabular-nums first:translate-y-0 last:-translate-y-full"
              style={{ top: px(minute) }}
            >
              {minutesLabel(minute)}
            </span>
          ))}
        </div>

        {columns.map((column) => (
          <DayColumn
            key={column.dateKey}
            view={view}
            column={column}
            range={range}
            px={px}
            hours={hours}
            height={height}
            nowMinute={column.dateKey === todayKey ? nowMinute : null}
          />
        ))}
      </div>
    </div>
  );
}

function DayColumn({
  view,
  column,
  range,
  px,
  hours,
  height,
  nowMinute,
}: {
  view: ScheduleQuery['view'];
  column: Column;
  range: MinuteRange;
  px: ToPx;
  hours: number[];
  height: number;
  nowMinute: number | null;
}) {
  return (
    <section
      aria-label={`${dayLabel(column.dateKey)}${column.closed ? ', 휴무' : ''}`}
      className={cn('relative border-l', column.closed && 'bg-muted/50')}
      style={{ height }}
    >
      {hours.slice(1, -1).map((minute) => (
        <div
          key={minute}
          aria-hidden
          className="absolute inset-x-0 border-t border-border/70"
          style={{ top: px(minute) }}
        />
      ))}

      {view === 'day'
        ? column.bookings.map((placed) => <DayBlock key={placed.item.id} placed={placed} px={px} />)
        : mergeOverlaps(column.bookings).map((block) => (
            <WeekBox key={block.items[0].id} dateKey={column.dateKey} block={block} px={px} />
          ))}

      {nowMinute !== null && nowMinute >= range.start && nowMinute <= range.end ? (
        <div
          aria-hidden
          className="pointer-events-none absolute inset-x-0 z-20 border-t-2 border-destructive"
          style={{ top: px(nowMinute) }}
        />
      ) : null}
    </section>
  );
}

/** 일 보기 칸. 겹치면 폭을 나눠 나란히 놓는다. 짧은 예약은 아랫줄부터 가려져서 중요한 것을 위에 적는다 */
function DayBlock({ placed, px }: { placed: Placed<ScheduleBooking>; px: ToPx }) {
  const booking = placed.item;
  const time = timeRange(booking.startAt, booking.endAt);
  const state = SCHEDULE_STATE_LABELS[booking.state];
  // 메뉴 뒤에 디자이너 이름을 적은 그대로 붙인다(매물 등록과 같은 '메뉴 · 이름' 모양, 12/6 nnoinn #618). 빈 매물은 붙이지 않는다.
  // 칸 설명에는 예약자 이름과 헷갈리지 않게 '디자이너'를 앞에 적는다
  const booker = booking.customerName ? `예약자 ${booking.customerName}` : null;
  const options = booking.options.length > 0 ? `옵션 ${booking.options.join(', ')}` : null;
  const details = [
    formatDuration(placed.bottom - placed.top),
    `예약 금액 ${formatWon(booking.amount)}`,
    `예약번호 ${formatReservationCode(booking.code)}`,
  ].join(' · ');
  return (
    <BlockLink
      href={bookingHref(booking)}
      state={booking.state}
      label={[time, booking.menuName, designerText(booking), booker, state, options, details]
        .filter(Boolean)
        .join(', ')}
      style={{
        top: px(placed.top) + 1,
        height: blockHeight(placed, px),
        left: `calc(${(placed.lane / placed.lanes) * 100}% + 4px)`,
        width: `calc(${100 / placed.lanes}% - 8px)`,
      }}
      className="gap-0.5 px-2 py-1.5"
    >
      <span className="truncate">
        <span className="font-medium tabular-nums">{time}</span>{' '}
        <span className="font-semibold">{withDesigner(booking)}</span>
      </span>
      <span className="truncate">{[booker, state].filter(Boolean).join(' · ')}</span>
      {options ? <span className="truncate">{options}</span> : null}
      <span className="truncate opacity-80">{details}</span>
    </BlockLink>
  );
}

/** 주 보기 칸. 예약 하나면 시각·서비스·디자이너, 겹치는 예약이 여러 건이면 칸 하나에 건수와 디자이너 */
function WeekBox({
  dateKey,
  block,
  px,
}: {
  dateKey: string;
  block: WeekBlock<ScheduleBooking>;
  px: ToPx;
}) {
  const style = {
    top: px(block.top) + 1,
    height: blockHeight(block, px),
    left: '4px',
    width: 'calc(100% - 8px)',
  };
  const [first] = block.items;
  const short = block.bottom - block.top < SHORT_MINUTES;
  const startTime = formatKstTime(new Date(first.startAt));
  if (block.items.length === 1) {
    const time = timeRange(first.startAt, first.endAt);
    const label = [time, first.menuName, designerText(first), SCHEDULE_STATE_LABELS[first.state]]
      .filter(Boolean)
      .join(', ');
    return (
      <BlockLink
        href={bookingHref(first)}
        state={first.state}
        label={label}
        style={style}
        className="px-1.5 py-1"
      >
        {short ? (
          <span className="truncate">
            <span className="tabular-nums">{startTime}</span>{' '}
            <span className="font-semibold">{withDesigner(first)}</span>
          </span>
        ) : (
          <>
            <span className="truncate tabular-nums">{time}</span>
            <span className="truncate font-semibold">{withDesigner(first)}</span>
          </>
        )}
      </BlockLink>
    );
  }

  const lastEnd = block.items.map(({ endAt }) => endAt).reduce((a, b) => (a > b ? a : b));
  const time = timeRange(first.startAt, lastEnd);
  const count = `예약 ${block.items.length}건`;
  const waiting = block.items.filter(({ state }) => state === 'needsVisit').length;
  const designers = [...new Set(block.items.flatMap((item) => item.designerName ?? []))].join(', ');
  return (
    <BlockLink
      href={scheduleHref({ view: 'day', dateKey })}
      state={mergedState(block.items)}
      label={[
        time,
        count,
        designers ? `디자이너 ${designers}` : null,
        waiting > 0 ? `${SCHEDULE_STATE_LABELS.needsVisit} ${waiting}건` : null,
        '하루 보기',
      ]
        .filter(Boolean)
        .join(', ')}
      style={style}
      className="px-1.5 py-1"
    >
      {short ? (
        <span className="truncate">
          <span className="tabular-nums">{startTime}</span>{' '}
          <span className="font-semibold">{count}</span>
          {designers ? ` · ${designers}` : null}
        </span>
      ) : (
        <>
          <span className="truncate tabular-nums">{time}</span>
          <span className="truncate font-semibold">{count}</span>
          {designers ? <span className="truncate">{designers}</span> : null}
        </>
      )}
    </BlockLink>
  );
}

/**
 * 예약 칸의 틀. 상태 색 중에 반투명한 것이 있어서, 뒤의 시간 줄이 비치지 않게 바탕(bg-card) 위에 색을 얹는다.
 * 칸이 짧아 줄이 다 들어가지 않으면 줄을 눌러 줄이지 않고(shrink-0) 아랫줄부터 가린다
 */
function BlockLink({
  href,
  state,
  label,
  style,
  className,
  children,
}: {
  href: string;
  state: ScheduleState;
  /** 화면 읽기와 마우스를 올렸을 때 보이는 설명. 칸이 좁아 가려진 것도 여기서 읽는다 */
  label: string;
  style: React.CSSProperties;
  className: string;
  children: React.ReactNode;
}) {
  return (
    <Link
      href={href}
      title={label}
      aria-label={label}
      style={style}
      className="absolute z-10 block overflow-hidden rounded-md bg-card text-left text-xs leading-tight shadow-xs ring-1 ring-foreground/10 hover:brightness-95 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
    >
      <span
        className={cn(
          'flex size-full flex-col *:shrink-0',
          className,
          RESERVATION_VIEW_STYLE[state],
        )}
      >
        {children}
      </span>
    </Link>
  );
}

/** 예: "10:00~11:30". 자정을 넘기면 끝 시각에 (익일)이 붙는다 */
function timeRange(startAt: string, endAt: string): string {
  return `${formatKstTime(new Date(startAt))}~${formatEndTime(startAt, endAt)}`;
}

function withDesigner({ menuName, designerName }: ScheduleBooking): string {
  return designerName ? `${menuName} · ${designerName}` : menuName;
}

function designerText({ designerName }: ScheduleBooking): string | null {
  return designerName ? `디자이너 ${designerName}` : null;
}

function blockHeight({ top, bottom }: { top: number; bottom: number }, px: ToPx): number {
  return Math.max(px(bottom) - px(top) - 2, 18);
}
