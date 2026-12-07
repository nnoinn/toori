import { Suspense } from 'react';
import type { Metadata } from 'next';
import Link from 'next/link';
import { ChevronRight, ExternalLink } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { OwnerSignOutButton } from '@/components/ui/owner-nav';
import { LoadingCards } from '@/components/ui/state';
import { PushSwitch } from '@/features/push/push-switch';
import { OWNER_IOS_INSTALL_STEPS, OWNER_PUSH_DESCRIPTION } from '@/features/push/push-texts';
import { getDb } from '@/db';
import { KAKAO_CHANNEL_URL, SITE_NAME } from '@/lib/site';
import { ensureOwnerPage, getCurrentAccount } from '@/server/auth';
import { readShopReviewStatus } from '@/server/shops/review-store';

import { OWNER_INQUIRIES_PATH, OWNER_NEW_INQUIRY_PATH } from '../inquiries/inquiry-paths';
import { OwnerPage } from '../owner-page';
import { checklistFor, isChecklistDone } from '../tutorial/checklist';
import { TutorialResetCard } from '../tutorial/tutorial-reset-card';
import { selectTutorialProgress } from '../tutorial/tutorial-store';
import { WithdrawOwner } from './withdraw-owner';

export const metadata: Metadata = { title: '내 계정' };

const PAGE_PATH = '/owner/account';

// 원장님 내 계정 (#307, O12 원장님 알림 받기 S-404). 고객 화면의 '내 정보'처럼 계정과 설정을 한곳에서 다룬다.
// 로그인 계정, 계정 이력(#374, 메뉴에 두지 않고 여기서 들어간다), 이 기기 푸시 알림(기기에 소리·배너로 뜨는 알림,
// #371 11/13 이름), 고객센터(문의하기 S-413·카카오톡 채널), 로그아웃, 원장님 탈퇴(#154, 로그아웃 옆에 눈에 덜 띄게. 고객 내 정보와 같은 자리).
// 사용 안내(S-412): 건너뛰었거나 이미 본 대시보드 체크 목록·화면별 말풍선을 다시 켠다.
// 계정 바꾸기 버튼은 두지 않는다(11/10 nnoinn): 같은 메일이어도 고객·원장님 계정은 별개라서,
// 다른 계정으로 가려면 로그아웃한 뒤 로그인 화면에서 고른다. PC 기준
export default function OwnerAccountPage() {
  return (
    <OwnerPage
      title="내 계정"
      width="narrow"
      description="로그인한 계정과 이 기기의 푸시 알림을 관리해요."
    >
      <Suspense fallback={<LoadingCards count={3} />}>
        <AccountContent />
      </Suspense>
    </OwnerPage>
  );
}

/** 로그인 확인은 <Suspense> 안에서 한다(기술 가이드 2장). 원장님 가입 전이면 /owner/join 으로 보낸다 */
async function AccountContent() {
  const auth = await ensureOwnerPage(PAGE_PATH);
  const db = getDb();
  const [account, review, progress] = await Promise.all([
    getCurrentAccount(),
    readShopReviewStatus(db, auth.shopId),
    selectTutorialProgress(db, auth.shopId),
  ]);
  const checklistDone = isChecklistDone(checklistFor(review, progress));

  return (
    <div className="flex flex-col gap-4">
      <Card>
        <CardHeader>
          <CardTitle>로그인 계정</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-1 text-sm">
          <p className="font-medium">{account?.email}</p>
          <p className="text-muted-foreground">
            원장님 계정으로 들어와 있어요. 같은 메일의 고객 계정은 따로예요. 고객으로 쓰려면
            로그아웃한 뒤 로그인 화면에서 고객을 골라 주세요.
          </p>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>계정 이력</CardTitle>
          <p className="text-sm text-muted-foreground">
            입점·매물·예약·취소·정산처럼 내 샵에서 있었던 일을 최신 순으로 봐요.
          </p>
        </CardHeader>
        <CardContent>
          <Button asChild variant="outline">
            <Link href="/owner/account/history">
              계정 이력 보기
              <ChevronRight aria-hidden />
            </Link>
          </Button>
        </CardContent>
      </Card>

      <TutorialResetCard shopId={auth.shopId} checklistDone={checklistDone} />

      <Card>
        <CardHeader>
          <CardTitle>푸시 알림</CardTitle>
        </CardHeader>
        <CardContent>
          <PushSwitch description={OWNER_PUSH_DESCRIPTION} installSteps={OWNER_IOS_INSTALL_STEPS} />
        </CardContent>
      </Card>

      {/* 문의는 쓰기 창과 보낸 문의 목록(S-413, 고객 내 정보의 고객센터와 같은 자리). 급한 일은 카카오톡 채널 */}
      <Card role="region" aria-label="고객센터">
        <CardHeader>
          <CardTitle>고객센터</CardTitle>
          <p className="text-sm text-muted-foreground">
            궁금한 점이나 불편한 점을 문의로 보내 주세요. 답변이 오면 알림으로 알려 드려요. 급한
            일은 {SITE_NAME} 카카오톡 채널로 연락해 주세요.
          </p>
        </CardHeader>
        <CardContent className="flex flex-wrap gap-2">
          <Button asChild variant="outline">
            <Link href={OWNER_NEW_INQUIRY_PATH}>새 문의 쓰기</Link>
          </Button>
          <Button asChild variant="outline">
            <Link href={OWNER_INQUIRIES_PATH}>보낸 문의</Link>
          </Button>
          <Button asChild variant="outline">
            <a href={KAKAO_CHANNEL_URL} target="_blank" rel="noopener noreferrer">
              카카오톡 채널 열기
              <ExternalLink aria-hidden />
            </a>
          </Button>
        </CardContent>
      </Card>

      <div className="flex flex-wrap items-start gap-2">
        <OwnerSignOutButton variant="page" />
        <WithdrawOwner hasCustomerAccount={account?.customerId != null} />
      </div>
    </div>
  );
}
