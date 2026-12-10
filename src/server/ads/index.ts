// 광고 (A-110, 연결 27 #751). 서버 코드용. 예: import { getLiveAds } from '@/server/ads';
// 화면('use client')에서 쓰는 것은 여기 말고 공통 UI에서 가져온다:
// - 배너·보인 수 세기(AdBanner, useAdImpression): '@/components/ui/ad-banner'
// - 보인 수 서버 액션(recordAdImpressions): '@/server/ads/actions'
// 자리 이름(AD_PLACEMENTS, AdPlacement)은 '@/db/schema/ads'에 있다.

export { getLiveAds } from './read';
export { adClickHref, type LiveAd } from './rules';
