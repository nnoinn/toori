import { Suspense } from 'react';
import type { Metadata } from 'next';

import { InquiryForm } from '@/components/ui/inquiry-form';
import { INQUIRY_INTRO, inquiryReservationMissingText } from '@/components/ui/inquiry-rules';
import { Skeleton } from '@/components/ui/skeleton';
import { firstParam, type SearchValue } from '@/lib/search-params';
import { ensureMemberPage } from '@/server/auth';
import { loginPath, OWNER_JOIN_PATH } from '@/server/auth/paths';
import { getInquiryReservation } from '@/server/inquiries';
import { INQUIRY_CATEGORIES } from '@/server/inquiries/rules';

import { OwnerPage } from '../../owner-page';
import {
  OWNER_INQUIRIES_PATH,
  OWNER_INQUIRY_RESERVATION_PARAM,
  ownerNewInquiryPath,
} from '../inquiry-paths';

export const metadata: Metadata = { title: '새 문의 쓰기' };

type SearchParams = Promise<Record<string, SearchValue>>;

// 원장님 문의 쓰기 (S-413, 연결 31 #719). 주소: /owner/inquiries/new, 예약 상세에서 열면 ?reservation={예약 id}가 붙는다.
// 쓰기 창은 고객 문의(C-109)와 같은 공통 부품이고, 유형은 원장님 6가지(입점·가입, 매물 등록, 예약·정산, 오류 신고,
// 의견·제안, 기타)만 넘긴다. 보내면 그 문의 상세로 간다. 붙일 수 없는 예약(없는 예약·남의 샵 예약)이면
// 예약 없이 열고 위에 안내한다(서버 getInquiryReservation이 그 샵 예약인지 본다). 입점 승인 전에도 쓸 수 있다. PC 기준
export default function OwnerNewInquiryPage({ searchParams }: { searchParams: SearchParams }) {
  return (
    <OwnerPage
      title="새 문의 쓰기"
      width="narrow"
      backHref={OWNER_INQUIRIES_PATH}
      description={INQUIRY_INTRO}
    >
      <Suspense fallback={<NewInquirySkeleton />}>
        <OwnerNewInquiryContent searchParams={searchParams} />
      </Suspense>
    </OwnerPage>
  );
}

async function OwnerNewInquiryContent({ searchParams }: { searchParams: SearchParams }) {
  const params = await searchParams;
  const reservationId = firstParam(params[OWNER_INQUIRY_RESERVATION_PARAM]) || null;
  const returnPath = ownerNewInquiryPath(reservationId);
  // 로그인하지 않았으면 로그인 화면, 원장님 가입 전이면 /owner/join 으로 보낸다
  const { ownerId } = await ensureMemberPage(returnPath);
  const found = reservationId ? await getInquiryReservation(reservationId) : null;

  // Next.js는 떠난 화면을 입력 상태 그대로 남겨 둔다(Activity). 다른 계정·다른 예약이면 새 창으로 시작한다
  return (
    <InquiryForm
      key={`${ownerId}:${reservationId ?? ''}`}
      // 쓰는 동안 다른 탭에서 고객 계정으로 바꾸면 서버가 보내지 않는다(ACCOUNT_CHANGED, #719·#733)
      account="owner"
      categories={INQUIRY_CATEGORIES.owner}
      reservation={found?.ok ? found.data : null}
      reservationNotice={
        found && !found.ok ? inquiryReservationMissingText(found.error.message) : null
      }
      detailBasePath={OWNER_INQUIRIES_PATH}
      loginHref={loginPath('owner', returnPath)}
      joinHref={OWNER_JOIN_PATH}
    />
  );
}

function NewInquirySkeleton() {
  return (
    <div className="flex flex-col gap-6" aria-busy="true" aria-label="불러오는 중">
      <div className="flex flex-wrap gap-2">
        {Array.from({ length: 6 }, (_, i) => (
          <Skeleton key={i} className="h-8 w-20 rounded-full" />
        ))}
      </div>
      <Skeleton className="h-44 w-full" />
      <Skeleton className="size-20" />
      <Skeleton className="h-12 w-full" />
    </div>
  );
}
