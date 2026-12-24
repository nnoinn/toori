// 운영자 샵 상세의 '판매율' 칸(A-106). 그 샵의 판매율을 첫 화면 핵심 지표와 같은 정의와 기간(최근 7일·30일)으로 본다.
// 판매율은 운영자만 본다(11/29). 기간을 고르지 않고 나란히 보여서, 주소에 있는 취소 기록의 기간과 작업 기록의 쪽이 풀리지 않는다

import { Skeleton } from '@/components/ui/skeleton';
import { getDb } from '@/db';
import { getRequestNow } from '@/lib/request-time';
import { ensureAdminPage } from '@/server/auth';
import { getSalesMetrics } from '@/server/metrics';

import { METRICS_DAYS, metricsPeriod, periodText } from '../metrics/format';
import { toSalesRateRows } from './sales-rate-format';

export async function ShopSalesRate({ shopId }: { shopId: string }) {
  await ensureAdminPage();
  const now = await getRequestNow();
  const db = getDb();
  const periods = METRICS_DAYS.map((days) => ({ days, ...metricsPeriod(days, now) }));
  const metrics = await Promise.all(
    periods.map(({ from, to }) => getSalesMetrics(db, { shopId, from, to })),
  );

  return (
    <>
      <p className="text-sm text-muted-foreground">
        매물 중 예약된 비율이에요. 서비스 시작 시각으로 세고, 직접 마감했거나 같은 시간 예약으로
        마감된 매물은 빼요
      </p>
      <table className="w-full text-right text-sm tabular-nums">
        <caption className="sr-only">이 샵의 판매율</caption>
        <thead className="text-muted-foreground">
          <tr className="border-b">
            <th scope="col" className="py-2 text-left font-medium">
              매물
            </th>
            {periods.map((period) => (
              <th key={period.days} scope="col" className="py-2 font-medium">
                최근 {period.days}일{' '}
                <span className="font-normal whitespace-nowrap">({periodText(period)})</span>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {toSalesRateRows(metrics).map((row) => (
            <tr key={row.label} className="border-b last:border-0">
              <th scope="row" className="py-2 text-left font-normal">
                {row.label}
              </th>
              {row.cells.map(({ rate, count }, index) => (
                <td key={periods[index].days} className="py-2">
                  <span className="font-medium">{rate}</span>
                  {count ? <span className="text-muted-foreground"> ({count})</span> : null}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </>
  );
}

export function ShopSalesRateSkeleton() {
  return <Skeleton className="h-72 w-full rounded-xl" aria-label="판매율을 불러오는 중" />;
}
