import { Suspense } from 'react';
import type { Metadata } from 'next';

import { BackButton } from '@/components/ui/back-button';
import { InquiryForm } from '@/components/ui/inquiry-form';
import { INQUIRY_INTRO, inquiryReservationMissingText } from '@/components/ui/inquiry-rules';
import { Skeleton } from '@/components/ui/skeleton';
import { firstParam, type SearchValue } from '@/lib/search-params';
import { ensureCustomerPage } from '@/server/auth';
import { customerJoinPath, loginPath } from '@/server/auth/paths';
import { getInquiryReservation } from '@/server/inquiries';
import { INQUIRY_CATEGORIES } from '@/server/inquiries/rules';

import {
  INQUIRY_RESERVATION_PARAM,
  MY_INQUIRIES_PATH,
  newInquiryPath,
} from '@/app/(customer)/(tabs)/me/inquiries/inquiry-paths';

export const metadata: Metadata = { title: '문의하기' };

type SearchParams = Promise<Record<string, SearchValue>>;

// 문의 쓰기 (C-109, 연결 31 #719). 주소: /me/inquiries/new, 내 예약 상세에서 열면 ?reservation={예약 id}가 붙는다.
// 메뉴 없이 한 가지 일을 끝내는 화면이라 (focus)에 둔다(폰은 화면 전체, PC는 가운데 흰 카드). 보내면 그 문의 상세로 간다.
// 로그인하지 않았으면 로그인 화면, 고객 계정이 없으면 약관 동의로 보냈다가 이 창으로 돌아온다.
// 붙일 수 없는 예약(없는 예약·남의 예약)이면 예약 없이 열고 위에 안내한다
export default function NewInquiryPage({ searchParams }: { searchParams: SearchParams }) {
  return (
    <section className="flex flex-1 flex-col gap-6 px-4 pt-2 pb-8">
      <BackButton fallbackHref="/me" className="-ml-2 self-start max-md:size-10" />
      <div className="flex flex-col gap-1.5">
        <h1 className="text-2xl font-bold">문의하기</h1>
        <p className="text-sm text-muted-foreground">{INQUIRY_INTRO}</p>
      </div>
      <Suspense fallback={<NewInquirySkeleton />}>
        <NewInquiryContent searchParams={searchParams} />
      </Suspense>
    </section>
  );
}

async function NewInquiryContent({ searchParams }: { searchParams: SearchParams }) {
  const params = await searchParams;
  const reservationId = firstParam(params[INQUIRY_RESERVATION_PARAM]) || null;
  const returnPath = newInquiryPath(reservationId);
  const { customerId } = await ensureCustomerPage(returnPath);
  const found = reservationId ? await getInquiryReservation(reservationId) : null;

  // Next.js는 떠난 화면을 입력 상태 그대로 남겨 둔다(Activity). 다른 계정·다른 예약이면 새 창으로 시작한다
  return (
    <InquiryForm
      key={`${customerId}:${reservationId ?? ''}`}
      account="customer"
      categories={INQUIRY_CATEGORIES.customer}
      reservation={found?.ok ? found.data : null}
      reservationNotice={
        found && !found.ok ? inquiryReservationMissingText(found.error.message) : null
      }
      detailBasePath={MY_INQUIRIES_PATH}
      loginHref={loginPath('customer', returnPath)}
      joinHref={customerJoinPath(returnPath)}
    />
  );
}

function NewInquirySkeleton() {
  return (
    <div className="flex flex-col gap-6" aria-busy="true" aria-label="불러오는 중">
      <div className="flex flex-wrap gap-2">
        {Array.from({ length: 5 }, (_, i) => (
          <Skeleton key={i} className="h-8 w-20 rounded-full" />
        ))}
      </div>
      <Skeleton className="h-44 w-full" />
      <Skeleton className="size-20" />
      <Skeleton className="h-12 w-full" />
    </div>
  );
}
