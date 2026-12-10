import { Suspense } from 'react';

import { AdBanner } from '@/components/ui/ad-banner';
import type { LiveAd } from '@/server/ads';

import { liveOwnerAdsOrNone, OWNER_BENEFIT_HEADING, type OwnerAdPlacement } from './owner-ads';

// 원장님 화면의 광고 칸(A-110, 12/10 정민석). 자리마다 3:1 배너 하나이고, 광고가 여러 개면 돌아가며 보인다(공통 UI AdBanner).
// - 대시보드 배너(dashboard_banner): 대시보드 맨 아래. 처리 필요 예약과 오늘 매물을 밀어내지 않게 목록 뒤에 둔다(🟡)
// - 사장님 혜택(owner_benefit): 통계·정산 내역 화면 맨 아래, 제목 '사장님 혜택'
// 보일 광고가 없거나 읽다 실패하면 칸을 그리지 않는다. 요청 시각을 쓰므로 자기 <Suspense> 안에서 읽고, 기다리는 동안도 비워 둔다

/** 원장님 화면 폭(OwnerPage wide, max-w-4xl에서 좌우 여백을 뺀 848px)에 맞춘 그림 크기 */
const OWNER_AD_SIZES = '(min-width: 896px) 848px, 100vw';

export function OwnerAdSlot({ placement }: { placement: OwnerAdPlacement }) {
  return (
    <Suspense fallback={null}>
      <OwnerAdSlotContent placement={placement} />
    </Suspense>
  );
}

async function OwnerAdSlotContent({ placement }: { placement: OwnerAdPlacement }) {
  return <OwnerAdBanner placement={placement} ads={await liveOwnerAdsOrNone(placement)} />;
}

/** 받은 광고로 그 자리 칸을 그린다. 광고가 없으면 그리지 않는다 */
export function OwnerAdBanner({ placement, ads }: { placement: OwnerAdPlacement; ads: LiveAd[] }) {
  if (ads.length === 0) return null;
  const banner = <AdBanner ads={ads} sizes={OWNER_AD_SIZES} />;
  return placement === 'owner_benefit' ? <BenefitSection>{banner}</BenefitSection> : banner;
}

/** '사장님 혜택' 칸의 제목 id. 한 화면에 이 칸은 하나뿐이다 */
const BENEFIT_TITLE_ID = 'owner-benefit-title';

/** '사장님 혜택' 제목을 단 칸 */
function BenefitSection({ children }: { children: React.ReactNode }) {
  return (
    <section aria-labelledby={BENEFIT_TITLE_ID} className="mt-4 flex flex-col gap-2">
      <h2 id={BENEFIT_TITLE_ID} className="text-base font-semibold">
        {OWNER_BENEFIT_HEADING}
      </h2>
      {children}
    </section>
  );
}
