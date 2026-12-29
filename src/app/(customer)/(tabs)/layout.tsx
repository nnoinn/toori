import { Suspense } from 'react';

import { AccountNotificationBell } from '@/components/ui/account-notification-bell';
import { CustomerBottomNav, CustomerTopNav } from '@/components/ui/customer-nav';
import { NoticeBannerSlot } from '@/components/ui/notice-banner-slot';

import { ConsentNoticeGate } from '../consent-notice-gate';
import { OnboardingGate } from '../onboarding-gate';
import { InterestNavLink } from './home/favorites/interest-nav-link';
import { SlotInterestsProvider } from './home/favorites/slot-interests';
import { HoldChip, HoldPill, HoldProvider } from './hold-bar';
import { RatingPrompt } from './rating-prompt';
import { RecentButton } from './recent/recent-button';
import {
  CUSTOMER_NOTIFICATION_ACCOUNT,
  NOTIFICATIONS_PATH,
} from './notifications/notification-rules';

// 메뉴(홈/내 예약/내 정보)가 붙는 고객 화면: 홈, 매물 상세, 내 예약, 내 정보 (#71).
// 폰은 아래 메뉴(높이만큼 아래를 비운다), PC(md 이상)는 위쪽 메뉴. 화면 안쪽 폭은 각 화면이 정한다(기술 가이드 "PC 화면")
// 결제 중인 매물이 있으면 PC는 위쪽 메뉴의 알림 종 옆 초록 칩(HoldChip), 폰은 화면 위 가운데 초록 알약(HoldPill)이 뜬다
// (#359 1번, 11/23 nnoinn 시안 A). 폰은 알약이 있는 동안 위를 3.5rem 비우고 --hold-top에 그 높이를 넣는다.
// 화면 높이를 직접 정하는 홈과 폰에서 위에 붙는 칸(매물 상세 탭)도 이 값을 쓴다
// 알림 종(#371): PC는 위쪽 메뉴 오른쪽 끝. 폰은 아래 메뉴에 두지 않고 홈 화면(/home) 위 오른쪽에만 둔다(11/15 nnoinn).
// 종은 원장님 화면과 같은 공통 UI(AccountNotificationBell)다
// 관심 하트(C-211, 12/19 회의 C-213): 홈 바로가기의 [관심]을 옮긴 것. PC는 위쪽 메뉴의 알림 종 왼쪽, 폰은 홈 화면 위 종 왼쪽(종과 같은 자리)
// 최근 본 매물(C-212): 오른쪽 아래 둥근 사각형 버튼(폰은 아래 메뉴 위). 지금 주소를 읽어서 <Suspense> 안에 둔다
// 첫 로그인 안내(C-107): 고객 계정으로 처음 들어오면 메뉴가 있는 화면에서 안내 창을 한 번 연다. 로그인 쿠키를 읽어서 <Suspense> 안에 둔다
// 관심 매물(C-211): 매물 카드의 하트와 매물 상세 [관심 매물]이 같은 값을 쓰게 화면 틀에서 내 관심 매물을 한 번 읽는다
// 끝날 즈음 별점 모달(C-508): 메뉴가 있는 화면에서만 뜬다(로그인·결제 같은 (focus) 화면에는 없다). 지금 주소를 읽어서 <Suspense> 안에 둔다
// 가입 직후 동의 안내(#115): 가입 때 고른 선택 동의의 처리 결과를 한 번 보여 준다. 닫을 때까지 화면 아래에 남아서
// 예약 확인의 [결제하기]를 덮었기 때문에(12/29) 메뉴가 있는 화면에만 둔다. 안내 쿠키를 읽어서 <Suspense> 안에 둔다
// 공지 띠(A-107, #683): 위쪽 메뉴 바로 아래(폰은 화면 맨 위, 결제 중 알약이 있으면 그 아래). 닫은 공지 쿠키를 읽어서 <Suspense> 안에 둔다.
// 로그인·결제 같은 (focus) 화면에는 넣지 않는다(11/30 nnoinn). 띠가 있는 동안 --notice-h에 띠 높이(공통 UI NoticeBanner의 h-11)를 넣고,
// 화면 높이를 직접 정하는 홈이 그만큼 뺀다
export default function CustomerTabsLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <HoldProvider>
      <SlotInterestsProvider>
        <CustomerTopNav
          actions={
            <>
              <HoldChip />
              <InterestNavLink />
              <AccountNotificationBell
                account={CUSTOMER_NOTIFICATION_ACCOUNT}
                href={NOTIFICATIONS_PATH}
              />
            </>
          }
        />
        <div className="flex flex-1 flex-col pb-[calc(3.5rem+env(safe-area-inset-bottom))] has-[[data-hold-pill]]:pt-14 has-[[data-hold-pill]]:[--hold-top:3.5rem] has-[[data-notice-banner]]:[--notice-h:2.75rem] md:pb-0 md:has-[[data-hold-pill]]:pt-0 md:has-[[data-hold-pill]]:[--hold-top:0px]">
          <Suspense fallback={null}>
            <NoticeBannerSlot account="customer" />
          </Suspense>
          {children}
          <HoldPill />
          <Suspense fallback={null}>
            <RecentButton />
          </Suspense>
          <Suspense fallback={null}>
            <OnboardingGate />
          </Suspense>
          <Suspense fallback={null}>
            <RatingPrompt />
          </Suspense>
          <Suspense fallback={null}>
            <ConsentNoticeGate />
          </Suspense>
        </div>
        <CustomerBottomNav />
      </SlotInterestsProvider>
    </HoldProvider>
  );
}
