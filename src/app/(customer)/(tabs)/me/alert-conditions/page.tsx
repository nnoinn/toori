import { Suspense } from 'react';
import type { Metadata } from 'next';

import { BackButton } from '@/components/ui/back-button';
import { Skeleton } from '@/components/ui/skeleton';
import { ErrorState } from '@/components/ui/state';
import { ensureCustomerPage } from '@/server/auth';
import { getOptionalConsents } from '@/server/auth/customer-account';
import { getAlertConditions } from '@/server/notifications/alert-conditions';

import { ALERT_CONDITIONS_PATH } from './alert-condition-rules';
import { AlertConditionsView } from './alert-conditions-view';

export const metadata: Metadata = { title: '조건 알림' };

// 조건 알림 설정 (C-604, #721, 연결 26 #750). 주소: /me/alert-conditions. 내 정보 > 알림의 '조건 알림' 줄을 누르면 열린다.
// 손님이 정한 조건(요일·시간대·가격·동네·업종·할인율)에 맞는 매물이 게시되면 바로 알린다(보내기는 강규민).
// 폰은 왼쪽 위에 뒤로 가기, PC는 내 정보와 같은 가운데 폭(쿠폰함과 같다)
export default function AlertConditionsPage() {
  return (
    <section className="flex flex-1 flex-col gap-5 px-4 py-3 md:mx-auto md:w-full md:max-w-xl md:py-10">
      <div className="flex items-center gap-1 max-md:-ml-2">
        <BackButton fallbackHref="/me" className="md:hidden" />
        <h1 className="text-2xl font-bold max-md:text-xl">조건 알림</h1>
      </div>
      <Suspense fallback={<AlertConditionsSkeleton />}>
        <AlertConditionsContent />
      </Suspense>
    </section>
  );
}

async function AlertConditionsContent() {
  // 로그인하지 않았으면 로그인 화면, 고객 계정이 없으면 약관 동의(/join)로 보낸다
  await ensureCustomerPage(ALERT_CONDITIONS_PATH);
  const [result, consents] = await Promise.all([getAlertConditions(), getOptionalConsents()]);
  if (!result.ok) return <ErrorState description={result.error.message} />;

  return (
    <AlertConditionsView
      initialConditions={result.data.conditions}
      maxCount={result.data.maxCount}
      interestAlertAgreed={consents.ok ? consents.data.interest_alert.agreed : false}
      nightAlertAgreed={consents.ok ? consents.data.night_alert.agreed : false}
    />
  );
}

function AlertConditionsSkeleton() {
  return (
    <div className="flex flex-col gap-2.5">
      <Skeleton className="h-4 w-64" />
      <Skeleton className="h-20 w-full rounded-2xl" />
      <Skeleton className="h-11 w-full" />
    </div>
  );
}
