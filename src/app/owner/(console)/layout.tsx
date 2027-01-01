import { Suspense } from 'react';

import { NoticeBannerSlot } from '@/components/ui/notice-banner-slot';
import { NotificationToaster } from '@/components/ui/notification-toast';
import { OwnerNav } from '@/components/ui/owner-nav';
import { getDb } from '@/db';
import { PushRestorer } from '@/features/push/push-restorer';
import { getCurrentAccount } from '@/server/auth';
import { OWNER_START_PATH } from '@/server/auth/paths';
import { readShopReviewStatus } from '@/server/shops/review-store';

import {
  OWNER_NOTIFICATION_ACCOUNT,
  OWNER_NOTIFICATIONS_PATH,
} from './notifications/owner-notifications';
import { OwnerTopBar } from './owner-top-bar';

// 원장님 화면 레이아웃(PC 기준, 폰에서는 위쪽 메뉴 버튼). 화면은 정민석 담당, 레이아웃 틀은 현동훈 담당(공통 UI).
// 입점 승인 전이면 메뉴의 '매물 등록'을 잠근다(O7 ②, 연결 #13). 매물 등록 화면과 서버 함수도 따로 막는다.
// 접근 보호: proxy가 1차로 막고, 이 레이아웃과 서버 함수에서 requireOwner()로 한 번 더 확인한다(강규민, 로드맵 W3).
// OwnerTopBar: 본문 위 오른쪽 알림 종(#371). NotificationToaster: 원장님 화면을 보고 있을 때 새 알림을 화면 위 가운데에
// 5초 동안 보여준다(화면 안내, #371). 원장님 모드일 때만 확인한다. 그때 샵 연결이 끝난 것을 알면 샵이 없는 화면으로
// 옮긴다(MEMBER-28). PushRestorer: 로그아웃 뒤 같은 사람이 다시 로그인하면 이 기기에서 켜 두었던 푸시 알림을 되살린다(11/23). NoticeBannerSlot: 원장님 대상 공지 띠를 본문 맨 위(알림 종 줄 바로 아래)에 둔다(A-107, #683).
// 닫은 공지 쿠키를 읽어서 <Suspense> 안에 두고, 보일 공지가 없으면 아무것도 그리지 않는다. 틀이 가운데 폭(max-w-6xl)이라
// 넓은 화면에서 띠가 틀 끝에서 잘려 보여서 bleed="right"로 바탕을 화면 오른쪽 끝까지 잇는다(#729)
export default function OwnerLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <div className="mx-auto flex min-h-dvh w-full max-w-6xl flex-col md:flex-row">
      {/* 입점 상태를 읽는 동안은 잠그지 않은 메뉴를 먼저 보여준다(로그인 확인은 <Suspense> 안에서, 기술 가이드 2장) */}
      <Suspense fallback={<OwnerNav />}>
        <OwnerNavWithReview />
      </Suspense>
      <div className="flex min-w-0 flex-1 flex-col">
        <OwnerTopBar />
        <Suspense fallback={null}>
          <NoticeBannerSlot account="owner" bleed="right" />
        </Suspense>
        {children}
      </div>
      <NotificationToaster
        account={OWNER_NOTIFICATION_ACCOUNT}
        inboxHref={OWNER_NOTIFICATIONS_PATH}
        noShopHref={OWNER_START_PATH}
      />
      <PushRestorer />
    </div>
  );
}

/**
 * 입점 상태를 읽어 '매물 등록' 잠금을, 역할을 읽어 보일 메뉴를 정한다(S-415). 레이아웃은 화면을 옮겨도 다시 돌지 않아서,
 * 승인되거나 매니저가 켜지고 꺼진 뒤에는 새로고침하면 바뀐다. 그 전에도 화면과 서버 함수는 지금 역할로 막는다
 */
async function OwnerNavWithReview() {
  const account = await getCurrentAccount();
  if (!account?.shopId) return <OwnerNav />;
  const review = await readShopReviewStatus(getDb(), account.shopId);
  return (
    <OwnerNav canCreateSlot={review?.status === 'approved'} role={account.shopRole ?? undefined} />
  );
}
