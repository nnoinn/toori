import { Suspense } from 'react';
import type { Metadata } from 'next';
import Link from 'next/link';

import { BackButton } from '@/components/ui/back-button';
import { Button } from '@/components/ui/button';
import { InquiryList, InquiryListSkeleton } from '@/components/ui/inquiry-list';
import { ErrorState } from '@/components/ui/state';
import { ensureCustomerPage } from '@/server/auth';
import { listMyInquiries } from '@/server/inquiries';

import { MY_INQUIRIES_PATH, NEW_INQUIRY_PATH } from './inquiry-paths';

export const metadata: Metadata = { title: '내 문의' };

// 내 문의 (C-109, 연결 31 #719). 주소: /me/inquiries. 내 정보의 '고객센터'에서 연다.
// 보낸 문의를 최근 것부터 상태(접수됨·답변 완료)와 함께 보여 주고, 누르면 상세(/me/inquiries/{문의 id})로 간다.
// 폰은 왼쪽 위에 뒤로 가기, PC는 내 정보와 같은 가운데 폭(쿠폰함과 같다)
export default function MyInquiriesPage() {
  return (
    <section className="flex flex-1 flex-col gap-4 px-4 py-3 md:mx-auto md:w-full md:max-w-xl md:py-10">
      <div className="flex items-center gap-1 max-md:-ml-2">
        <BackButton fallbackHref="/me" className="md:hidden" />
        <h1 className="text-2xl font-bold max-md:text-xl">내 문의</h1>
        <Button asChild variant="outline" className="ml-auto max-md:h-10">
          <Link href={NEW_INQUIRY_PATH}>문의하기</Link>
        </Button>
      </div>
      <Suspense fallback={<InquiryListSkeleton />}>
        <MyInquiriesContent />
      </Suspense>
    </section>
  );
}

async function MyInquiriesContent() {
  // 로그인하지 않았으면 로그인 화면, 고객 계정이 없으면 약관 동의(/join)로 보낸다
  await ensureCustomerPage(MY_INQUIRIES_PATH);
  const result = await listMyInquiries();
  if (!result.ok) return <ErrorState description={result.error.message} />;
  return (
    <InquiryList inquiries={result.data} basePath={MY_INQUIRIES_PATH} newHref={NEW_INQUIRY_PATH} />
  );
}
