import { Suspense } from 'react';
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';

import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { EmptyState, ErrorState, LoadingCards } from '@/components/ui/state';
import { getDb } from '@/db';
import { getRequestNow } from '@/lib/request-time';
import { ensureOwnerPage } from '@/server/auth';
import { getShopReviewStatus } from '@/server/shops/review';

import { OwnerPage } from '../../owner-page';
import { designerChoices } from '../designer-filter';
import { selectSlotFormData } from '../slot-form-data';
import { PartialCloseForm } from './partial-close-form';
import { isPartialCloseEnabled } from './partial-close-switch';

export const metadata: Metadata = { title: '부분 마감' };

const PAGE_PATH = '/owner/slots/partial-close';

// 부분 마감 (S-210). 다른 곳에서 예약이 들어온 시간을 투리 매물에서 한 번에 내린다. PC 기준.
// ① 날짜·시간(시간대 매물 시간표와 같은 모양, 고른 칸은 붉은 계열)과 디자이너 → ② 확인(미리보기) → 결과.
// 저장은 아직 가짜 결과라 로컬 스위치(DEV_FAKE_PARTIAL_CLOSE=1)를 켰을 때만 열린다(partial-close-switch.ts)
export default function PartialClosePage() {
  if (!isPartialCloseEnabled()) notFound();
  return (
    <OwnerPage title="부분 마감" width="narrow">
      <Suspense fallback={<LoadingCards count={2} />}>
        <PartialCloseContent />
      </Suspense>
    </OwnerPage>
  );
}

/** 입점 승인을 본 뒤 영업시간과 디자이너 이름(메뉴에 적은 것)으로 화면을 연다 */
async function PartialCloseContent() {
  const auth = await ensureOwnerPage(PAGE_PATH);
  const review = await getShopReviewStatus(auth.shopId);
  if (!review.ok) return <ErrorState description={review.error.message} />;
  if (review.data.status !== 'approved') {
    return (
      <Card>
        <EmptyState
          title="입점 승인 후에 쓸 수 있어요"
          description="부분 마감은 올린 매물을 내리는 기능이에요"
          action={
            <Button asChild variant="outline">
              <Link href="/owner">대시보드로</Link>
            </Button>
          }
        />
      </Card>
    );
  }

  const now = await getRequestNow();
  const data = await selectSlotFormData(getDb(), auth.shopId, now);
  if (!data) return <ErrorState description="샵을 찾을 수 없어요" />;

  return (
    <PartialCloseForm
      shopId={auth.shopId}
      nowIso={now.toISOString()}
      businessHours={data.businessHours}
      designerNames={designerChoices(data.menus)}
    />
  );
}
