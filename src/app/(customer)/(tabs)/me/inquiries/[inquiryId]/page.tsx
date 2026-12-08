import { Suspense } from 'react';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';

import { BackButton } from '@/components/ui/back-button';
import { InquiryDetail, InquiryDetailSkeleton } from '@/components/ui/inquiry-detail';
import { ErrorState } from '@/components/ui/state';
import { ensureCustomerPage } from '@/server/auth';
import { getMyInquiry } from '@/server/inquiries';

import { MY_INQUIRIES_PATH, myInquiryPath, NEW_INQUIRY_PATH } from '../inquiry-paths';

export const metadata: Metadata = { title: '문의 상세' };

type Params = Promise<{ inquiryId: string }>;

// 내 문의 상세 (C-109, 연결 31 #719). 주소: /me/inquiries/{문의 id}. 내 문의 목록, 보낸 직후, 답변 알림(#734)이 연다.
// 없는 문의·남의 문의는 있는지도 알려 주지 않고 '찾을 수 없어요'를 보여 준다(X-102, not-found.tsx).
// 관련 예약을 누르면 내 예약 상세로 간다
export default function MyInquiryPage({ params }: { params: Params }) {
  return (
    <section className="flex flex-1 flex-col gap-4 px-4 py-3 md:mx-auto md:w-full md:max-w-xl md:py-10">
      <div className="-ml-2 flex items-center gap-1">
        <BackButton fallbackHref={MY_INQUIRIES_PATH} />
        <h1 className="text-2xl font-bold max-md:text-xl">문의 상세</h1>
      </div>
      <Suspense fallback={<InquiryDetailSkeleton />}>
        <MyInquiryContent params={params} />
      </Suspense>
    </section>
  );
}

async function MyInquiryContent({ params }: { params: Params }) {
  const { inquiryId } = await params;
  await ensureCustomerPage(myInquiryPath(inquiryId));
  const result = await getMyInquiry(inquiryId);
  if (!result.ok) {
    if (result.error.code === 'INQUIRY_NOT_FOUND') notFound();
    return <ErrorState description={result.error.message} />;
  }
  return (
    <InquiryDetail
      inquiry={result.data}
      newHref={NEW_INQUIRY_PATH}
      reservationBasePath="/reservations"
    />
  );
}
