import { cache, Suspense } from 'react';
import type { Metadata } from 'next';
import { notFound, redirect } from 'next/navigation';

import { Card } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { isUuid } from '@/lib/uuid';

import { getDb } from '@/db';
import { EMPTY_FILTERS } from '@/features/map/filters';
import { selectSlotPage } from '@/features/map/slot-list/queries';
import { getRequestNow } from '@/lib/request-time';
import { getCurrentAccount } from '@/server/auth';
import { getOptionalConsents } from '@/server/auth/customer-account';
import { getHoldPauseLabel } from '@/server/maintenance';
import { hasReported } from '@/server/reports';

import { isSlotInterested } from '../../home/favorites/slot-interest-store';
import { isFavoriteShop } from '../../home/favorites/store';
import { HoldWatcher } from '../../hold-watcher';
import { RecentRecorder } from '../../recent/recent-recorder';
import { checkSlotHold } from './actions';
import { otherShopItems } from './detail-format';
import { slotReportTarget } from './report-rules';
import { slotShareText, slotShareTitle } from './share-rules';
import { selectReopenedWindow, selectSlotDetail } from './queries';
import { SlotDetailView } from './slot-detail-view';

type Params = Promise<{ slotId: string }>;

// 매물 상세 (J7). 주소: /slots/[slotId]
// 승인되지 않은 샵, 이력 있는 고객의 신규 고객 전용, 게시 전 매물은 주소로 바로 들어와도 404다(queries.ts).
export default function SlotDetailPage({ params }: { params: Params }) {
  return (
    <Suspense fallback={<DetailSkeleton />}>
      <DetailContent params={params} />
    </Suspense>
  );
}

/** 고객 모드로 로그인한 고객 계정만. 원장님 모드로 둘러보면 null(#49 3장) */
async function currentCustomerId(): Promise<string | null> {
  const account = await getCurrentAccount();
  return account?.mode === 'customer' ? account.customerId : null;
}

/** 상세 조회. 화면과 탭 제목(generateMetadata)이 같이 써서 한 요청에 한 번만 조회한다. 볼 수 없으면 null */
const loadSlot = cache(async (slotId: string) => {
  // 매물 ID 모양이 아니면 DB에 묻지 않고 없는 매물로 본다
  if (!isUuid(slotId)) return null;
  const [customerId, now] = await Promise.all([currentCustomerId(), getRequestNow()]);
  const slot = await selectSlotDetail(getDb(), { slotId, customerId, now });
  return slot ? { slot, customerId, now } : null;
});

/**
 * 탭 제목: "여성 커트 · 샘플 헤어 중앙역점 | 투리".
 * 링크 미리보기(C-310)의 제목·설명도 같은 값이다. 미리보기 그림은 같은 폴더의 opengraph-image.tsx가 붙인다
 */
export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const loaded = await loadSlot((await params).slotId);
  if (!loaded) return { title: '매물을 찾을 수 없어요' };
  const title = slotShareTitle(loaded.slot);
  const description = slotShareText(loaded.slot);
  return { title, description, openGraph: { title, description, type: 'website' } };
}

async function DetailContent({ params }: { params: Params }) {
  const loaded = await loadSlot((await params).slotId);
  if (!loaded) notFound();
  const { slot, customerId, now } = loaded;
  const db = getDb();
  // 시간대에서 고른 칸을 결제하지 않고 끝냈으면 그 시간대로 돌아간다(#1012). 예약 확인의 [취소], 10분이 끝난 뒤의 [매물 다시 보기],
  // 최근 본 매물이 모두 이 주소로 온다. 결제 중인 동안(mine·onHold)은 이 화면 그대로다
  if (slot.windowId && (slot.availability === 'closed' || slot.availability === 'available')) {
    const windowId = await selectReopenedWindow(db, { slotId: slot.slotId, customerId, now });
    if (windowId) redirect(`/windows/${windowId}`);
  }
  const [[favorite, consents, slotInterested, reported], others, holdPauseLabel] =
    await Promise.all([
      customerId
        ? Promise.all([
            isFavoriteShop(db, customerId, slot.shop.shopId),
            getOptionalConsents(),
            isSlotInterested(db, customerId, slot.slotId),
            hasReported(slotReportTarget(slot)),
          ])
        : Promise.resolve([false, null, false, false] as const),
      // 이 샵의 다른 매물: 매물 목록과 같은 조건(게시중·신규 고객 전용·시간대 포함)으로 그 샵 것만 빠른 시간순
      selectSlotPage(db, {
        sigunguCode: slot.sigunguCode,
        filters: EMPTY_FILTERS,
        customerId,
        now,
        origin: { lat: slot.shop.lat, lng: slot.shop.lng },
        sort: 'imminent',
        cursor: null,
        shopId: slot.shop.shopId,
      }),
      // 서비스 점검으로 새 홀딩을 막는 동안 [예약하기] 자리에 보일 문구(A-117, #919)
      getHoldPauseLabel(),
    ]);
  const otherItems = otherShopItems(others.items, slot.slotId);
  return (
    <>
      {/* 이 기기의 최근 본 매물에 남긴다(C-212) */}
      <RecentRecorder kind="slot" id={slot.slotId} />
      {/* 다른 손님이 결제 중인 동안에만 풀렸는지 본다. 풀리면 저절로 [예약하기]로 바뀐다(#1012) */}
      {slot.availability === 'onHold' && slot.windowId ? (
        <HoldWatcher ask={checkSlotHold.bind(null, slot.slotId)} />
      ) : null}
      <SlotDetailView
        slot={slot}
        serverNow={now.toISOString()}
        favorite={favorite}
        interestAlertAgreed={consents?.ok ? consents.data.interest_alert.agreed : false}
        slotInterested={slotInterested}
        reported={reported}
        customer={customerId !== null}
        otherItems={otherItems}
        holdPauseLabel={holdPauseLabel}
      />
    </>
  );
}

function DetailSkeleton() {
  return (
    <div className="flex flex-col gap-3">
      <Skeleton className="aspect-[4/3] w-full rounded-none" />
      <Card className="mx-4 gap-3 px-4">
        <Skeleton className="h-4 w-24" />
        <Skeleton className="h-7 w-48" />
        <Skeleton className="h-16 w-full" />
      </Card>
    </div>
  );
}
