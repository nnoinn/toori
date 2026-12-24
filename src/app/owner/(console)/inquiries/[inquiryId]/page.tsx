import { Suspense } from 'react';
import type { Metadata } from 'next';
import Link from 'next/link';

import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { InquiryDetail, InquiryDetailSkeleton } from '@/components/ui/inquiry-detail';
import { EmptyState, ErrorState } from '@/components/ui/state';
import { ensureMemberPage } from '@/server/auth';
import { getMyInquiry, INQUIRY_ERRORS } from '@/server/inquiries';

import { OwnerPage } from '../../owner-page';
import { OWNER_INQUIRIES_PATH, OWNER_NEW_INQUIRY_PATH, ownerInquiryPath } from '../inquiry-paths';

export const metadata: Metadata = { title: '문의 상세' };

type Params = Promise<{ inquiryId: string }>;

// 원장님 문의 상세 (S-413, 연결 31 #719). 주소: /owner/inquiries/{문의 id}. 문의 목록, 보낸 직후, 답변 알림(#734)이 연다.
// 본문·사진·답변은 고객 문의 상세(C-109)와 같은 공통 부품이고, 관련 예약을 누르면 원장님 예약 상세로 간다.
// 없는 문의·다른 계정의 문의는 있는지도 알려 주지 않고 같은 '찾을 수 없어요'를 보여 준다(X-102, 예약 상세와 같다). PC 기준
export default function OwnerInquiryPage({ params }: { params: Params }) {
  return (
    <OwnerPage title="문의 상세" width="narrow" backHref={OWNER_INQUIRIES_PATH}>
      <Suspense fallback={<InquiryDetailSkeleton />}>
        <OwnerInquiryContent params={params} />
      </Suspense>
    </OwnerPage>
  );
}

async function OwnerInquiryContent({ params }: { params: Params }) {
  const { inquiryId } = await params;
  await ensureMemberPage(ownerInquiryPath(inquiryId));
  const result = await getMyInquiry(inquiryId);
  if (!result.ok) {
    if (result.error.code === 'INQUIRY_NOT_FOUND') return <InquiryNotFound />;
    return <ErrorState description={result.error.message} />;
  }
  return (
    <InquiryDetail
      inquiry={result.data}
      newHref={OWNER_NEW_INQUIRY_PATH}
      reservationBasePath="/owner/reservations"
    />
  );
}

function InquiryNotFound() {
  return (
    <Card>
      <EmptyState
        title={INQUIRY_ERRORS.INQUIRY_NOT_FOUND}
        description="주소를 다시 확인하거나 문의하기에서 찾아 주세요."
        action={
          <Button asChild variant="outline">
            <Link href={OWNER_INQUIRIES_PATH}>문의하기로</Link>
          </Button>
        }
      />
    </Card>
  );
}
