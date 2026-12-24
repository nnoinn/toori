// 운영자 첫 화면의 '핵심 지표' 구역(A-106). 최근 7일·30일의 투리 전체 숫자를 카드와 날짜별 그래프로 본다.
// 판매율은 운영자만 본다(11/29). 숫자만 세고 고객 정보는 읽지 않아서 열람 기록은 남기지 않는다. PC 기준

import Link from 'next/link';

import { buttonVariants } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { getDb } from '@/db';
import { getRequestNow } from '@/lib/request-time';
import type { SearchValue } from '@/lib/search-params';
import { cn } from '@/lib/utils';
import { ensureAdminPage } from '@/server/auth';
import { getPlatformMetrics, getSalesMetrics } from '@/server/metrics';

import { DailyCharts } from './daily-chart';
import {
  type MetricCardView,
  METRICS_ANCHOR,
  METRICS_DAYS,
  metricsHref,
  metricsPeriod,
  periodText,
  toMetricCards,
  toMetricsDays,
} from './format';

export async function MetricsSection({
  searchParams,
}: {
  searchParams: Promise<{ days?: SearchValue }>;
}) {
  await ensureAdminPage();
  const days = toMetricsDays((await searchParams).days);
  const period = metricsPeriod(days, await getRequestNow());
  const db = getDb();
  const [sales, platform] = await Promise.all([
    getSalesMetrics(db, period),
    getPlatformMetrics(db, period),
  ]);
  const { top, bottom } = toMetricCards(sales, platform);

  return (
    <section
      id={METRICS_ANCHOR}
      aria-labelledby="metrics-title"
      className="mt-4 flex scroll-mt-6 flex-col gap-4"
    >
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="flex flex-col gap-1">
          <h2 id="metrics-title" className="text-lg font-bold">
            핵심 지표
          </h2>
          <p className="text-sm text-muted-foreground">
            {periodText(period)} 투리 전체 숫자예요. 판매율·노쇼율·취소율·만족도·노출 시간은 서비스
            시작 시각으로 세요
          </p>
        </div>
        <nav aria-label="핵심 지표 기간" className="flex gap-2">
          {METRICS_DAYS.map((option) => (
            <Link
              key={option}
              href={metricsHref(option)}
              scroll={false}
              aria-current={option === days ? 'true' : undefined}
              className={buttonVariants({
                variant: option === days ? 'default' : 'outline',
                size: 'sm',
              })}
            >
              최근 {option}일
            </Link>
          ))}
        </nav>
      </div>
      <MetricCards cards={top} />
      <MetricCards cards={bottom} />
      <Card>
        <CardContent>
          <DailyCharts daily={platform.daily} />
        </CardContent>
      </Card>
    </section>
  );
}

function MetricCards({ cards }: { cards: MetricCardView[] }) {
  return (
    <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
      {cards.map((card) => (
        <MetricCard key={card.title} card={card} />
      ))}
    </div>
  );
}

/** 줄이 많은 카드(판매율)는 두 칸을 쓰고 줄도 두 열로 나눈다 */
const WIDE_ROWS = 6;

function MetricCard({ card: { title, value, how, rows } }: { card: MetricCardView }) {
  const wide = rows.length >= WIDE_ROWS;
  return (
    <Card className={cn(wide && 'xl:col-span-2')}>
      <CardHeader>
        <CardTitle>{title}</CardTitle>
        <p className="text-2xl font-bold">{value}</p>
        <CardDescription>{how}</CardDescription>
      </CardHeader>
      <CardContent className="mt-auto">
        <dl className={cn('grid gap-x-8 gap-y-1', wide && 'xl:grid-cols-2')}>
          {rows.map((row) => (
            <div key={row.label} className="flex justify-between gap-3">
              <dt className="text-muted-foreground">{row.label}</dt>
              <dd className="font-medium tabular-nums">{row.value}</dd>
            </div>
          ))}
        </dl>
      </CardContent>
    </Card>
  );
}

export function MetricsSkeleton() {
  return (
    <div className="flex flex-col gap-4">
      <Skeleton className="h-12 w-full rounded-xl" />
      <Skeleton className="h-96 w-full rounded-xl" />
    </div>
  );
}
