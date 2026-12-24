// 핵심 지표의 날짜별 그래프(A-106). 게시 매물과 예약은 수의 크기가 많이 달라서 한 그래프에 겹치지 않고 위아래로 나눈다.
// 막대에 마우스를 올리면 그날의 수가 모두 보이고, 같은 수를 아래 표로도 볼 수 있다. 자바스크립트 없이 CSS로만 움직인다

import type { DailyMetrics } from '@/server/metrics/types';
import { cn } from '@/lib/utils';

import { chartTop, postedOn, shortDate, showsDateLabel } from './format';

export function DailyCharts({ daily }: { daily: DailyMetrics[] }) {
  return (
    <div className="flex flex-col gap-6">
      <DailyBars title="게시 매물" unit="개" daily={daily} valueOf={postedOn} />
      <DailyBars title="예약" unit="건" daily={daily} valueOf={(day) => day.reservations} />
      <DailyTable daily={daily} />
    </div>
  );
}

function DailyBars({
  title,
  unit,
  daily,
  valueOf,
}: {
  title: string;
  unit: string;
  daily: DailyMetrics[];
  valueOf: (day: DailyMetrics) => number;
}) {
  const max = Math.max(0, ...daily.map(valueOf));
  const top = chartTop(max);
  // 숫자는 가장 많은 날 하나에만 적는다. 나머지는 마우스를 올리거나 표에서 본다
  const peak = max > 0 ? daily.findIndex((day) => valueOf(day) === max) : -1;
  const total = daily.reduce((sum, day) => sum + valueOf(day), 0);

  return (
    <figure className="flex flex-col gap-5">
      <figcaption className="text-sm font-medium">
        날짜별 {title}{' '}
        <span className="font-normal text-muted-foreground">
          모두 {total.toLocaleString('ko-KR')}
          {unit}
        </span>
      </figcaption>
      {/* 화면 낭독기는 아래 표를 읽는다 */}
      <div aria-hidden className="flex gap-2">
        <div className="flex h-32 w-8 flex-col justify-between text-right text-xs text-muted-foreground tabular-nums">
          {[top, top / 2, 0].map((tick) => (
            <span key={tick} className="-my-2 leading-4">
              {tick.toLocaleString('ko-KR')}
            </span>
          ))}
        </div>
        <div className="relative flex-1 pb-6">
          <div className="absolute inset-x-0 top-0 flex h-32 flex-col justify-between">
            {[top, top / 2, 0].map((tick) => (
              <div key={tick} className="h-px bg-border" />
            ))}
          </div>
          <div className="relative flex h-32">
            {daily.map((day, index) => (
              <div
                key={day.date}
                className="group relative flex h-full flex-1 items-end justify-center hover:bg-muted/60"
              >
                <div
                  className="relative w-3/5 max-w-6 rounded-t bg-primary"
                  style={{ height: `${(valueOf(day) / top) * 100}%` }}
                >
                  {index === peak ? (
                    <span className="absolute bottom-full left-1/2 -translate-x-1/2 text-xs group-hover:invisible">
                      {max.toLocaleString('ko-KR')}
                    </span>
                  ) : null}
                </div>
                {showsDateLabel(index, daily.length) ? (
                  <span className="absolute top-full left-1/2 mt-1.5 -translate-x-1/2 text-xs whitespace-nowrap text-muted-foreground tabular-nums">
                    {shortDate(day.date)}
                  </span>
                ) : null}
                <DayTooltip day={day} toLeft={index >= daily.length / 2} />
              </div>
            ))}
          </div>
        </div>
      </div>
    </figure>
  );
}

/** 막대 옆에 뜨는 그날의 수. 그래프 밖으로 나가지 않게 오른쪽 절반에서는 왼쪽에 뜬다 */
function DayTooltip({ day, toLeft }: { day: DailyMetrics; toLeft: boolean }) {
  return (
    <div
      className={cn(
        'pointer-events-none absolute top-0 z-10 hidden rounded-md border bg-card px-3 py-2 text-xs whitespace-nowrap shadow-md group-hover:block',
        toLeft ? 'right-full mr-1' : 'left-full ml-1',
      )}
    >
      <p className="mb-1 text-muted-foreground">{shortDate(day.date)}</p>
      <dl className="grid grid-cols-[auto_auto] gap-x-3 gap-y-0.5">
        {dayRows(day).map(({ label, value }) => (
          <div key={label} className="contents">
            <dt className="text-muted-foreground">{label}</dt>
            <dd className="text-right font-semibold tabular-nums">{value}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

const dayRows = (day: DailyMetrics) => [
  { label: '한 시술 매물', value: `${day.slots.toLocaleString('ko-KR')}개` },
  { label: '시간대 매물', value: `${day.windows.toLocaleString('ko-KR')}개` },
  { label: '예약', value: `${day.reservations.toLocaleString('ko-KR')}건` },
];

function DailyTable({ daily }: { daily: DailyMetrics[] }) {
  return (
    <details className="text-sm">
      <summary className="w-fit cursor-pointer text-muted-foreground hover:text-foreground">
        표로 보기
      </summary>
      <table className="mt-3 w-full max-w-xl text-right tabular-nums">
        <caption className="sr-only">날짜별 게시 매물과 예약</caption>
        <thead className="text-muted-foreground">
          <tr className="border-b">
            <th scope="col" className="py-2 text-left font-medium">
              날짜
            </th>
            {['한 시술 매물', '시간대 매물', '예약'].map((label) => (
              <th key={label} scope="col" className="py-2 font-medium">
                {label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {/* 가장 가까운 날부터 */}
          {daily.toReversed().map((day) => (
            <tr key={day.date} className="border-b last:border-0">
              <th scope="row" className="py-1.5 text-left font-normal">
                {shortDate(day.date)}
              </th>
              {dayRows(day).map(({ label, value }) => (
                <td key={label} className="py-1.5">
                  {value}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </details>
  );
}
