import { Suspense } from 'react';
import type { Metadata } from 'next';
import { eq } from 'drizzle-orm';

import { Skeleton } from '@/components/ui/skeleton';
import { getDb } from '@/db';
import { customers } from '@/db/schema';
import { ensureCustomerPage, getCurrentAccount } from '@/server/auth';
import { getOptionalConsents } from '@/server/auth/customer-account';
import { getMyCoupons } from '@/server/coupons/coupons';
import { getAlertConditions } from '@/server/notifications/alert-conditions';
import { getInterestAreas } from '@/server/notifications/interest-areas';

import { AccountActions } from './account-actions';
import { MyCoupons } from './my-coupons';
import { selectMyNoShows } from './no-show-history';
import { NoShowRecord } from './no-show-record';
import { NotificationSettings } from './notification-settings';
import { OnboardingReplay } from './onboarding-replay';
import { ProfileForm } from './profile-form';
import { selectSavedAmount } from './saved-amount';
import { SavedAmountCard } from './saved-amount-card';
import { SupportCenter } from './support-center';

export const metadata: Metadata = { title: '내 정보' };

// 내 정보 (J9, C-103), 노쇼 기록(C-105)과 알림 설정(관심 동네·조건 알림 줄·선택 동의, J14 C-601·C-604), 고객센터(C-109), 로그아웃·회원 탈퇴(C-106). 주소: /me
// 로그인하지 않았으면 로그인 화면으로, 고객 계정이 없으면 약관 동의(/join)로 보낸다(ensureCustomerPage).
export default function MyInfoPage() {
  return (
    <Suspense fallback={<MyInfoSkeleton />}>
      <MyInfoContent />
    </Suspense>
  );
}

async function MyInfoContent() {
  const { customerId } = await ensureCustomerPage('/me');
  const [account, [customer], noShows, consents, interest, alertConditions, coupons, saved] =
    await Promise.all([
      getCurrentAccount(),
      getDb()
        .select({ name: customers.name, nickname: customers.nickname, phone: customers.phone })
        .from(customers)
        .where(eq(customers.id, customerId))
        .limit(1),
      selectMyNoShows(getDb(), customerId),
      getOptionalConsents(),
      getInterestAreas(),
      getAlertConditions(),
      getMyCoupons(),
      selectSavedAmount(getDb(), customerId),
    ]);

  return (
    <section className="flex flex-1 flex-col gap-8 px-4 py-6 md:mx-auto md:w-full md:max-w-xl md:py-10">
      <div className="flex flex-col gap-1">
        <h1 className="text-2xl font-bold">내 정보</h1>
        {account?.email ? <p className="text-sm text-muted-foreground">{account.email}</p> : null}
      </div>

      {/* 맨 위에 투리로 아낀 금액(C-108) */}
      <SavedAmountCard saved={saved} />

      <ProfileForm
        name={customer?.name ?? ''}
        nickname={customer?.nickname ?? ''}
        phone={customer?.phone ?? ''}
      />

      <NoShowRecord history={noShows} />

      <MyCoupons coupons={coupons.ok ? coupons.data.coupons : null} />

      <NotificationSettings
        interestAlertAgreed={consents.ok ? consents.data.interest_alert.agreed : false}
        marketingAgreed={consents.ok ? consents.data.marketing.agreed : false}
        interestCodes={interest.ok ? interest.data.sigunguCodes : null}
        alertConditionCount={alertConditions.ok ? alertConditions.data.conditions.length : null}
      />

      <OnboardingReplay />

      {/* 문의하기·내 문의·카카오톡 채널(C-109) */}
      <SupportCenter />

      <AccountActions hasOwnerAccount={Boolean(account?.ownerId)} />
    </section>
  );
}

function MyInfoSkeleton() {
  return (
    <div className="flex flex-col gap-6 px-4 py-6 md:mx-auto md:w-full md:max-w-xl md:py-10">
      <Skeleton className="h-8 w-32" />
      <Skeleton className="h-40 w-full" />
      <Skeleton className="h-20 w-full" />
    </div>
  );
}
