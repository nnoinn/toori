import { Suspense } from 'react';
import type { Metadata } from 'next';
import Image from 'next/image';

import { Badge } from '@/components/ui/badge';
import { Skeleton } from '@/components/ui/skeleton';
import { EmptyState } from '@/components/ui/state';
import { getDb } from '@/db';
import type { AdPlacement } from '@/db/schema/ads';
import { getRequestNow } from '@/lib/request-time';
import { formatKstDateTime } from '@/lib/time';
import { cn } from '@/lib/utils';
import {
  AD_PLACEMENT_LABELS,
  AD_STATE_LABELS,
  adImageGuide,
  type AdState,
} from '@/server/ads/admin-labels';
import { adStateOf } from '@/server/ads/admin-rules';
import { adImagePublicUrl } from '@/server/ads/read';
import { ensureAdminPage } from '@/server/auth';

import { EditAdAction, NewAdAction } from './ad-form-action';
import { AD_IMAGE_FRAME_CLASSES } from './image-frame';
import { type AdminAdRow, selectAdminAds } from './queries';
import { ToggleAdAction } from './toggle-ad-action';

export const metadata: Metadata = { title: '광고' };

const HEAD_CELL = 'px-3 py-3 font-medium whitespace-nowrap';
const CELL = 'px-3 py-3';
const PLACEMENTS = Object.keys(AD_PLACEMENT_LABELS) as AdPlacement[];

const STATE_BADGES: Record<AdState, 'soft' | 'warning' | 'muted' | 'faded'> = {
  live: 'soft',
  scheduled: 'warning',
  ended: 'muted',
  off: 'faded',
};

// 광고 (A-110 ②). 주소: /admin/ads
// 자리마다 그림 규격과 광고를 순서대로 보여 주고, [새 광고]로 등록, [고치기]로 바꾸고, [켜기]·[끄기]로 켜고 끈다(지우지 않는다).
// 켜 두었고 기간 안인 광고만 그 자리에 보인다. 보인 수·누른 수는 지금까지 합계다(누가 봤는지는 남기지 않는다)
export default function AdminAdsPage() {
  return (
    <main className="flex flex-1 flex-col gap-6 p-6">
      <div className="flex items-start justify-between gap-4">
        <div className="flex flex-col gap-1">
          <h1 className="text-xl font-bold">광고</h1>
          <p className="text-sm text-muted-foreground">
            켜 두었고 기간 안인 광고만 그 자리에 순서대로 보여요. 자리에 광고가 없으면 칸이 보이지
            않아요. 예약·결제 화면에는 광고를 넣지 않아요.
          </p>
        </div>
        <NewAdAction />
      </div>
      <Suspense fallback={<Skeleton className="h-40 w-full rounded-xl" />}>
        <AdSections />
      </Suspense>
    </main>
  );
}

async function AdSections() {
  await ensureAdminPage();
  const now = await getRequestNow();
  const rows = await selectAdminAds(getDb());
  return (
    <div className="flex flex-col gap-6">
      {PLACEMENTS.map((placement) => {
        const list = rows.filter((row) => row.placement === placement);
        return (
          <section key={placement} className="flex flex-col gap-2">
            <h2 className="font-semibold">
              {AD_PLACEMENT_LABELS[placement]}{' '}
              <span className="text-sm font-normal text-muted-foreground">
                {adImageGuide(placement)} · {list.length}개
              </span>
            </h2>
            {list.length > 0 ? (
              <AdsTable rows={list} now={now} />
            ) : (
              <EmptyState
                title="이 자리에 등록한 광고가 없어요"
                className="rounded-xl bg-card py-6"
              />
            )}
          </section>
        );
      })}
    </div>
  );
}

function AdsTable({ rows, now }: { rows: AdminAdRow[]; now: Date }) {
  return (
    <div className="relative overflow-x-auto rounded-xl bg-card ring-1 ring-foreground/10">
      {/* 자리마다 표가 따로라서, 열 너비를 정해 두어 네 표의 열을 맞춘다. 남는 너비는 광고 칸이 쓴다 */}
      <table className="w-full min-w-[60rem] table-fixed text-sm">
        <colgroup>
          <col className="w-42" />
          <col />
          <col className="w-44" />
          <col className="w-14" />
          <col className="w-24" />
          <col className="w-20" />
          <col className="w-20" />
          <col className="w-38" />
        </colgroup>
        <thead className="text-left text-muted-foreground">
          <tr className="border-b">
            <th className={HEAD_CELL}>그림</th>
            <th className={HEAD_CELL}>광고</th>
            <th className={HEAD_CELL}>기간(한국 시간)</th>
            <th className={HEAD_CELL}>순서</th>
            <th className={HEAD_CELL}>상태</th>
            <th className={cn(HEAD_CELL, 'text-right')}>보인 수</th>
            <th className={cn(HEAD_CELL, 'text-right')}>누른 수</th>
            <th className={HEAD_CELL}>
              <span className="sr-only">고치기·켜고 끄기</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => {
            const state = adStateOf(row, now);
            const imageUrl = adImagePublicUrl(row.imagePath);
            return (
              <tr key={row.id} className="border-b align-top last:border-b-0">
                <td className={CELL}>
                  <div
                    className={cn(
                      'relative overflow-hidden rounded-md bg-muted',
                      AD_IMAGE_FRAME_CLASSES[row.placement],
                      row.placement === 'list_card' ? 'w-12' : 'w-36',
                    )}
                  >
                    <Image
                      src={imageUrl}
                      alt={row.title}
                      fill
                      sizes={row.placement === 'list_card' ? '48px' : '144px'}
                      className="object-cover"
                    />
                  </div>
                </td>
                <td className={CELL}>
                  <p className="font-medium break-words">{row.title}</p>
                  {row.description ? (
                    <p className="break-words text-muted-foreground">{row.description}</p>
                  ) : null}
                  <p className="truncate text-xs text-muted-foreground">{row.linkUrl}</p>
                </td>
                <td className={cn(CELL, 'whitespace-nowrap')}>
                  <p>{formatKstDateTime(row.startsAt)} 부터</p>
                  <p>{formatKstDateTime(row.endsAt)} 전까지</p>
                </td>
                <td className={cn(CELL, 'tabular-nums')}>{row.sortOrder}</td>
                <td className={CELL}>
                  <Badge variant={STATE_BADGES[state]}>{AD_STATE_LABELS[state]}</Badge>
                </td>
                <td className={cn(CELL, 'text-right tabular-nums')}>
                  {row.impressions.toLocaleString('ko-KR')}
                </td>
                <td className={cn(CELL, 'text-right tabular-nums')}>
                  {row.clicks.toLocaleString('ko-KR')}
                </td>
                <td className={cn(CELL, 'text-right whitespace-nowrap')}>
                  <span className="inline-flex items-start gap-2">
                    <EditAdAction
                      ad={{
                        adId: row.id,
                        placement: row.placement,
                        imagePath: row.imagePath,
                        imageSourcePath: row.imageSourcePath,
                        imageSourceUrl: row.imageSourcePath
                          ? adImagePublicUrl(row.imageSourcePath)
                          : null,
                        imageCrop: row.imageCrop,
                        imageUrl,
                        title: row.title,
                        description: row.description,
                        linkUrl: row.linkUrl,
                        startsAt: row.startsAt,
                        endsAt: row.endsAt,
                        sortOrder: row.sortOrder,
                        enabled: row.enabled,
                      }}
                    />
                    <ToggleAdAction adId={row.id} enabled={row.enabled} title={row.title} />
                  </span>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
