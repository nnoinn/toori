import { Suspense } from 'react';
import type { Metadata } from 'next';
import Link from 'next/link';

import { Skeleton } from '@/components/ui/skeleton';
import { EmptyState } from '@/components/ui/state';
import { getDb } from '@/db';
import { firstParam, type SearchValue } from '@/lib/search-params';
import { formatKstDateTime } from '@/lib/time';
import { isUuid } from '@/lib/uuid';
import { ensureAdminPage } from '@/server/auth';
import { TARGET_NOTIFY_ACTION, type TargetAudience } from '@/server/target-notify/rules';

import { logsHref } from '../logs/format';
import { NotificationHeader } from '../notifications/notification-header';
import { readTargetAccount, selectRecentTargetSends, selectRegionOptions } from './queries';
import { TargetNotifyForm } from './target-notify-form';

export const metadata: Metadata = { title: '알림 보내기' };

type SearchParams = Promise<{ customer?: SearchValue; owner?: SearchValue }>;

/** 최근 보낸 기록 줄 수 */
const RECENT_LIMIT = 10;

const HEAD_CELL = 'px-4 py-3 font-medium whitespace-nowrap';
const CELL = 'px-4 py-3';

// 알림 보내기 (A-109 대상 지정 알림). '알림' 메뉴의 첫 탭(#1075 ⑥). 주소: /admin/notify, 한 사람에게: ?customer=고객 id 또는 ?owner=원장님 id
// 고객·원장님 중에서 지역·업종(원장님만)으로 받을 사람을 골라 알림함과 푸시로 보낸다. 광고성은 광고 동의한 고객에게만 낮에 보낸다.
// 보낸 기록(보낸 운영자·대상 조건·받은 수·제목)은 운영자 기록에 남고, 아래에 최근 것을 보여 준다
export default function AdminNotifyPage({ searchParams }: { searchParams: SearchParams }) {
  return (
    <main className="flex flex-1 flex-col gap-6 p-6">
      <NotificationHeader section="send">
        고른 고객이나 원장님에게 알림을 보내요. 알림함에 들어가고, 푸시 알림을 켜 둔 기기에는
        푸시로도 가요. 모두에게 알릴 일은 공지를 써 주세요.
      </NotificationHeader>
      <div className="w-full max-w-4xl">
        <Suspense fallback={<Skeleton className="h-96 rounded-xl" />}>
          <Content searchParams={searchParams} />
        </Suspense>
      </div>
    </main>
  );
}

async function Content({ searchParams }: { searchParams: SearchParams }) {
  await ensureAdminPage();
  const raw = await searchParams;
  const customer = firstParam(raw.customer);
  const owner = firstParam(raw.owner);
  const to: { audience: TargetAudience; id: string } | null = customer
    ? { audience: 'customer', id: customer }
    : owner
      ? { audience: 'owner', id: owner }
      : null;
  const db = getDb();
  const [regions, account, recent] = await Promise.all([
    selectRegionOptions(db),
    to && isUuid(to.id) ? readTargetAccount(db, to) : null,
    selectRecentTargetSends(db, RECENT_LIMIT),
  ]);

  return (
    <div className="flex flex-col gap-6">
      {to && !account ? (
        <p role="alert" className="text-sm text-destructive">
          받을 계정을 찾을 수 없어요. 탈퇴했는지 확인해 주세요. 아래에서 조건으로 골라 보낼 수
          있어요.
        </p>
      ) : null}
      <TargetNotifyForm key={account?.id ?? 'all'} regions={regions} account={account} />
      <section className="flex flex-col gap-3">
        <div className="flex items-center justify-between gap-4">
          <h2 className="font-semibold">최근 보낸 알림</h2>
          <Link
            href={logsHref({ tab: 'actions', kind: TARGET_NOTIFY_ACTION })}
            className="text-sm text-muted-foreground underline"
          >
            운영자 기록에서 모두 보기
          </Link>
        </div>
        {recent.length > 0 ? (
          <div className="relative overflow-x-auto rounded-xl bg-card ring-1 ring-foreground/10">
            <table className="w-full text-sm">
              <thead className="text-left text-muted-foreground">
                <tr className="border-b">
                  <th className={HEAD_CELL}>보낸 시각</th>
                  <th className={HEAD_CELL}>보낸 운영자</th>
                  <th className={HEAD_CELL}>받는 사람·종류·받은 수: 제목</th>
                </tr>
              </thead>
              <tbody>
                {recent.map((row) => (
                  <tr key={row.id} className="border-b align-top last:border-b-0">
                    <td className={`${CELL} whitespace-nowrap`}>
                      {formatKstDateTime(row.createdAt)}
                    </td>
                    <td className={`${CELL} whitespace-nowrap`}>{row.adminName ?? '-'}</td>
                    <td className={CELL}>{row.memo ?? '-'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <EmptyState title="아직 보낸 알림이 없어요" className="rounded-xl bg-card py-8" />
        )}
      </section>
    </div>
  );
}
