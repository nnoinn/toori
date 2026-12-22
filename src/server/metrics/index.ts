// 핵심 지표 계산 (A-106·S-504, 연결 28). 서버 코드용. 예: import { getSalesMetrics } from '@/server/metrics';
// 화면('use client')에서 모양만 필요하면 '@/server/metrics/types'에서 가져온다(이 파일은 server-only 파일을 같이 내보낸다)

export { getPlatformMetrics, type PlatformMetricsPeriod } from './platform-metrics';
export { getSalesMetrics, type MetricsPeriod } from './sales-metrics';
export type { DailyMetrics, PlatformMetrics, SalesMetrics, SlotSales } from './types';
