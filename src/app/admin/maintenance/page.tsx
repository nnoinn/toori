import { Suspense } from 'react';
import type { Metadata } from 'next';

import { Badge } from '@/components/ui/badge';
import { Pagination } from '@/components/ui/pagination';
import { Skeleton } from '@/components/ui/skeleton';
import { EmptyState } from '@/components/ui/state';
import { getDb } from '@/db';
import type { MaintenanceMode } from '@/db/schema';
import { getRequestNow } from '@/lib/request-time';
import { firstParam, type SearchValue } from '@/lib/search-params';
import { addHours, formatKstDateTime } from '@/lib/time';
import { cn } from '@/lib/utils';
import { ensureAdminPage } from '@/server/auth';
import { maintenanceState } from '@/server/maintenance/admin-rules';
import { switchedMode } from '@/server/maintenance/status';
import { HOLD_MINUTES, MAINTENANCE_REFRESH_SECONDS } from '@/server/policy';

import { toKstInputValue } from '../disputes/format';

import { ChangeEndAction } from './change-end-action';
import { EndMaintenanceAction } from './end-maintenance-action';
import {
  MAINTENANCE_MODE_LABELS,
  MAINTENANCE_STATE_LABELS,
  MAINTENANCE_STATE_VARIANTS,
  maintenanceHref,
  maintenanceMessageLabel,
  maintenancePeriodLabel,
} from './format';
import { NewMaintenanceAction } from './new-maintenance-action';
import {
  type AdminMaintenanceRow,
  selectMaintenanceHistory,
  selectOpenMaintenance,
} from './queries';

export const metadata: Metadata = { title: '서비스 점검' };

type SearchParams = Promise<{ page?: SearchValue }>;

const HEAD_CELL = 'px-4 py-3 font-medium whitespace-nowrap';
const CELL = 'px-4 py-3';

// 서비스 점검 (A-117, #881). 주소: /admin/maintenance?page=
// 위에는 지금 점검(예약됨·점검 중) 하나와 [예약하기]·[지금 시작]·[끝 시각 바꾸기]·[지금 끝내기], 아래에는 지난 점검 기록.
// 켜고 끄는 것은 nnoinn이 한다. 점검 중인지는 시각으로 계산해서 끝 시각이 되면 저절로 열린다
export default function AdminMaintenancePage({ searchParams }: { searchParams: SearchParams }) {
  return (
    <main className="flex flex-1 flex-col gap-6 p-6">
      <div className="flex flex-col gap-1">
        <h1 className="text-xl font-bold">서비스 점검</h1>
        <p className="text-sm text-muted-foreground">
          켜고 끄면 {MAINTENANCE_REFRESH_SECONDS}초 안에 모든 화면에 반영되고, 끝 시각이 되면 저절로
          열려요. 예약한 점검은 시작 {HOLD_MINUTES}분 전부터 새 예약을 막아서 진행 중인 결제가 먼저
          끝나요. 점검은 한 번에 하나만 예약할 수 있어요.
        </p>
      </div>
      <Suspense fallback={<MaintenanceSkeleton />}>
        <Maintenance searchParams={searchParams} />
      </Suspense>
    </main>
  );
}

async function Maintenance({ searchParams }: { searchParams: SearchParams }) {
  await ensureAdminPage();
  const raw = await searchParams;
  const now = await getRequestNow();
  const db = getDb();
  const [open, history] = await Promise.all([
    selectOpenMaintenance(db, now),
    selectMaintenanceHistory(db, { page: Number(firstParam(raw.page) ?? '1') }),
  ]);
  const switched = switchedMode();

  return (
    <div className="flex flex-col gap-8">
      <section className="flex flex-col gap-3">
        <h2 className="font-semibold">지금 점검</h2>
        {switched ? <SwitchNotice mode={switched} /> : null}
        {open ? <OpenMaintenanceCard row={open} now={now} /> : <NoMaintenanceCard now={now} />}
      </section>
      <section className="flex flex-col gap-3">
        <h2 className="font-semibold">점검 기록</h2>
        {history.rows.length > 0 ? (
          <HistoryTable rows={history.rows} now={now} />
        ) : (
          <EmptyState title="아직 점검한 적이 없어요" className="rounded-xl bg-card py-8" />
        )}
        <Pagination
          page={history.page}
          pageCount={history.pageCount}
          href={(page) => maintenanceHref({ page })}
        />
      </section>
    </div>
  );
}

/** 비상 스위치가 켜져 있으면 아래에서 무엇을 해도 점검이 끝나지 않는다 */
function SwitchNotice({ mode }: { mode: MaintenanceMode }) {
  return (
    <p role="alert" className="rounded-xl bg-warning/25 p-4 text-sm text-warning-foreground">
      비상 스위치(MAINTENANCE_MODE)로 &apos;{MAINTENANCE_MODE_LABELS[mode]}&apos; 점검이 켜져
      있어요. 이 화면에서는 끝낼 수 없고, Vercel에서 값을 비우고 다시 배포해야 열려요.
    </p>
  );
}

function NoMaintenanceCard({ now }: { now: Date }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl bg-card p-5 ring-1 ring-foreground/10">
      <p className="text-sm text-muted-foreground">예약했거나 하고 있는 점검이 없어요.</p>
      <div className="flex gap-2">
        <NewMaintenanceAction kind="schedule" defaultEndsAt="" />
        {/* 끝 시각을 바로 정하기 어려울 때를 위해 1시간 뒤를 넣어 둔다. 켠 뒤에도 바꿀 수 있다 */}
        <NewMaintenanceAction kind="now" defaultEndsAt={toKstInputValue(addHours(now, 1))} />
      </div>
    </div>
  );
}

function OpenMaintenanceCard({ row, now }: { row: AdminMaintenanceRow; now: Date }) {
  const state = maintenanceState(row, now);
  return (
    <div className="flex flex-wrap items-start justify-between gap-4 rounded-xl bg-card p-5 ring-1 ring-foreground/10">
      <div className="flex flex-col gap-2">
        <p className="flex items-center gap-2 font-medium">
          <Badge variant={MAINTENANCE_STATE_VARIANTS[state]}>
            {MAINTENANCE_STATE_LABELS[state]}
          </Badge>
          {MAINTENANCE_MODE_LABELS[row.mode]}
        </p>
        <p className="text-lg font-bold tabular-nums">{maintenancePeriodLabel(row)}</p>
        <p className="text-sm text-muted-foreground">
          안내 문구: {maintenanceMessageLabel(row)} · 만든 운영자: {row.creatorName ?? '-'}
        </p>
      </div>
      <div className="flex gap-2">
        <ChangeEndAction
          maintenanceId={row.id}
          period={maintenancePeriodLabel(row)}
          defaultEndsAt={toKstInputValue(row.endsAt)}
        />
        <EndMaintenanceAction maintenanceId={row.id} started={state === 'running'} />
      </div>
    </div>
  );
}

function HistoryTable({ rows, now }: { rows: AdminMaintenanceRow[]; now: Date }) {
  return (
    <div className="relative overflow-x-auto rounded-xl bg-card ring-1 ring-foreground/10">
      <table className="w-full text-sm">
        <thead className="text-left text-muted-foreground">
          <tr className="border-b">
            <th className={HEAD_CELL}>점검 시각</th>
            <th className={HEAD_CELL}>종류</th>
            <th className={HEAD_CELL}>상태</th>
            <th className={HEAD_CELL}>안내 문구</th>
            <th className={HEAD_CELL}>만든 운영자</th>
            <th className={HEAD_CELL}>끝낸 운영자</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => {
            const state = maintenanceState(row, now);
            return (
              <tr key={row.id} className="border-b align-top last:border-b-0">
                <td className={cn(CELL, 'whitespace-nowrap tabular-nums')}>
                  {maintenancePeriodLabel(row)}
                </td>
                <td className={cn(CELL, 'whitespace-nowrap')}>
                  {MAINTENANCE_MODE_LABELS[row.mode]}
                </td>
                <td className={cn(CELL, 'whitespace-nowrap')}>
                  <Badge variant={MAINTENANCE_STATE_VARIANTS[state]}>
                    {MAINTENANCE_STATE_LABELS[state]}
                  </Badge>
                  {row.endedBy && row.endedAt ? (
                    <p className="pt-1 text-xs text-muted-foreground">
                      {formatKstDateTime(row.endedAt)}
                    </p>
                  ) : null}
                </td>
                <td className={CELL}>{maintenanceMessageLabel(row)}</td>
                <td className={cn(CELL, 'whitespace-nowrap')}>{row.creatorName ?? '-'}</td>
                <td className={cn(CELL, 'whitespace-nowrap')}>{row.enderName ?? '-'}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function MaintenanceSkeleton() {
  return (
    <div className="flex flex-col gap-8">
      <Skeleton className="h-28 w-full rounded-xl" />
      <Skeleton className="h-40 w-full rounded-xl" />
    </div>
  );
}
