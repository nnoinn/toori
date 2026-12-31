import { Suspense } from 'react';
import type { Metadata } from 'next';

import { AutoRefresh } from '@/components/ui/auto-refresh';
import { Card } from '@/components/ui/card';
import { EmptyState, LoadingCards } from '@/components/ui/state';
import { getDb } from '@/db';
import { getRequestNow } from '@/lib/request-time';
import { firstParam, type SearchValue } from '@/lib/search-params';
import { ensureMemberPage } from '@/server/auth';
import { getPaymentPauseLabel } from '@/server/maintenance';
import { listLeftDesigners } from '@/server/members/members';
import { readShopReviewStatus } from '@/server/shops/review-store';

import { JoinedNotice } from '../join/joined-notice';
import { startOfKstDay } from '@/lib/time';
import { isReviewedAgain } from './category-review-text';
import { toDashboardSort } from './dashboard/dashboard';
import {
  selectDashboardSlots,
  selectDashboardWindows,
  selectNeedsVisitRecord,
} from './dashboard/dashboard-store';
import { OwnerAdSlot } from './ads/owner-ad-slot';
import { LeftDesignerNotice } from './dashboard/left-designer-notice';
import { OwnerDashboard } from './dashboard/owner-dashboard';
import { OwnerPage } from './owner-page';
import { ReviewStatusCard } from './review-status-card';
import { checklistFor, isChecklistDone } from './tutorial/checklist';
import { TutorialChecklist } from './tutorial/tutorial-checklist';
import { selectTutorialProgress } from './tutorial/tutorial-store';

export const metadata: Metadata = { title: '대시보드' };

const PAGE_PATH = '/owner';

type SearchParams = Promise<{ sort?: SearchValue }>;

// 원장님 대시보드(O9, S-401). 입점 승인 전에는 입점 상태 안내(O7 ②)를 보여준다.
// 입점 신청 직후에는 "입점 신청을 마쳤어요" 안내 상자가 잠깐 뜬다(O7 ①).
// 맨 위에는 튜토리얼 체크 목록(S-412)을 승인 전·후 모두 둔다. 다 마쳤으면 그리지 않는다.
// 그 위에는 계정이 나간 디자이너를 숨길지 묻는 안내(S-415)를 승인 전·후 모두 둔다. 없으면 그리지 않는다.
// 초대받은 디자이너·매니저도 연다(S-415): 디자이너는 자기 디자이너의 매물·예약만, 매니저는 샵 전체.
// 승인 뒤에는 맨 아래에 광고 배너(A-110)를 둔다. 보일 광고가 없으면 그리지 않는다.
// 주소: /owner?sort=start_desc|created_desc (매물 목록 정렬, 없으면 시작 시각 빠른 순, #358 5번). PC 기준
export default function OwnerHomePage({ searchParams }: { searchParams: SearchParams }) {
  return (
    <OwnerPage title="대시보드" width="wide">
      <Suspense fallback={<LoadingCards count={3} />}>
        <OwnerHomeContent searchParams={searchParams} />
      </Suspense>
      <JoinedNotice />
      <AutoRefresh />
    </OwnerPage>
  );
}

/** 입점 승인 전이면 입점 상태 안내, 승인됐으면 오늘 0시 이후 매물·시간대와 처리 필요 예약으로 대시보드를 그린다 */
async function OwnerHomeContent({ searchParams }: { searchParams: SearchParams }) {
  // 로그인하지 않았으면 로그인 화면, 원장님 가입 전이면 /owner/join 으로 보낸다
  const auth = await ensureMemberPage(PAGE_PATH);
  // 체크 목록·나간 디자이너 안내·광고 배너는 원장님에게만 보인다. 디자이너·매니저는 매물과 예약만 본다(S-415)
  const isOwner = auth.role === 'owner';
  const db = getDb();
  const [review, progress, left] = await Promise.all([
    readShopReviewStatus(db, auth.shopId),
    isOwner ? selectTutorialProgress(db, auth.shopId) : null,
    isOwner ? listLeftDesigners(auth.shopId) : null,
  ]);
  // 숨긴 뒤에도 결과 안내를 보여 줄 수 있게, 물을 디자이너가 없어도 그려 둔다(그때는 아무것도 보이지 않는다)
  const leftNotice = isOwner ? (
    <LeftDesignerNotice
      shopId={auth.shopId}
      designers={(left?.ok ? left.data : []).map(({ designerId, designerName, leftAt }) => ({
        designerId,
        designerName,
        leftAt: leftAt.toISOString(),
      }))}
    />
  ) : null;
  const steps = progress && checklistFor(review, progress);
  const checklist =
    !steps || isChecklistDone(steps) ? null : (
      <TutorialChecklist shopId={auth.shopId} steps={steps} />
    );
  if (review && review.status !== 'approved') {
    return (
      <>
        {leftNotice}
        {checklist}
        {isOwner ? (
          <ReviewStatusCard review={review} />
        ) : (
          <Card>
            <EmptyState
              title={
                isReviewedAgain(review)
                  ? '입점 심사를 다시 받고 있는 샵이에요'
                  : '아직 입점 승인 전인 샵이에요'
              }
              description={
                isReviewedAgain(review)
                  ? '원장님이 업종을 바꿨어요. 승인되면 매물을 다시 올릴 수 있고, 지난 예약은 예약 현황에서 볼 수 있어요'
                  : '원장님의 입점 신청이 승인되면 매물과 예약을 볼 수 있어요'
              }
            />
          </Card>
        )}
      </>
    );
  }

  const sort = toDashboardSort(firstParam((await searchParams).sort));
  const now = await getRequestNow();
  const [slots, windows, needsVisit, paymentPause] = await Promise.all([
    selectDashboardSlots(db, auth, startOfKstDay(now)),
    // 어제 시작해 밤 12시를 넘긴 시간대도 끝날 때까지 보인다(WINDOW-11)
    selectDashboardWindows(db, auth, startOfKstDay(now), now, { ongoing: true }),
    selectNeedsVisitRecord(db, auth, now),
    // 결제 점검 중이면 "처리 필요" 줄의 방문 처리 창에서 옵션을 빼는 방문 완료를 잠근다(A-117, #920)
    getPaymentPauseLabel(),
  ]);
  return (
    <>
      {leftNotice}
      {checklist}
      <OwnerDashboard
        shopId={auth.shopId}
        nowIso={now.toISOString()}
        slots={slots}
        windows={windows}
        needsVisit={needsVisit}
        sort={sort}
        paymentPause={paymentPause}
      />
      {isOwner ? <OwnerAdSlot placement="dashboard_banner" /> : null}
    </>
  );
}
