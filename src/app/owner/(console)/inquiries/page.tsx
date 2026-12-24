import { Suspense } from 'react';
import type { Metadata } from 'next';
import Link from 'next/link';
import { PenLine } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { InquiryList, InquiryListSkeleton } from '@/components/ui/inquiry-list';
import { ErrorState } from '@/components/ui/state';
import { ensureMemberPage } from '@/server/auth';
import { listMyInquiries } from '@/server/inquiries';

import { OwnerPage } from '../owner-page';
import { OWNER_INQUIRIES_PATH, OWNER_NEW_INQUIRY_PATH } from './inquiry-paths';

export const metadata: Metadata = { title: '문의하기' };

// 원장님 문의하기 (S-413, 연결 31 #719). 주소: /owner/inquiries. 왼쪽 메뉴 아래 [문의하기]와 내 계정의 '고객센터'가 연다.
// 제목 줄 오른쪽 [새 문의 쓰기], 아래에 이 원장님 계정이 보낸 문의를 최근 것부터 상태(접수됨·답변 완료)와 함께 보여 주고,
// 누르면 상세(/owner/inquiries/{문의 id})로 간다. 목록·빈 화면은 고객 내 문의(C-109)와 같은 공통 부품이다.
// 입점 승인 전 원장님도 쓸 수 있다(입점·가입 문의, #719). PC 기준
export default function OwnerInquiriesPage() {
  return (
    <OwnerPage
      title="문의하기"
      width="narrow"
      description="투리 이용 중 궁금한 점이나 불편한 점을 보내 주세요. 답변이 오면 알림으로 알려 드려요."
      action={
        <Button asChild>
          <Link href={OWNER_NEW_INQUIRY_PATH}>
            <PenLine aria-hidden />새 문의 쓰기
          </Link>
        </Button>
      }
    >
      <Suspense fallback={<InquiryListSkeleton />}>
        <OwnerInquiriesContent />
      </Suspense>
    </OwnerPage>
  );
}

async function OwnerInquiriesContent() {
  // 로그인하지 않았으면 로그인 화면, 원장님 가입 전이면 /owner/join 으로 보낸다
  await ensureMemberPage(OWNER_INQUIRIES_PATH);
  const result = await listMyInquiries();
  if (!result.ok) return <ErrorState description={result.error.message} />;
  return (
    <InquiryList
      inquiries={result.data}
      basePath={OWNER_INQUIRIES_PATH}
      newHref={OWNER_NEW_INQUIRY_PATH}
    />
  );
}
