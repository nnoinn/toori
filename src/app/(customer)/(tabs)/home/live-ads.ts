import 'server-only';

import { unstable_rethrow } from 'next/navigation';

import { getLiveAds, type LiveAd } from '@/server/ads';

/** 손님 화면의 광고 자리(A-110): 홈 배너, 매물 목록 사이 카드 */
type CustomerAdPlacement = 'home_banner' | 'list_card';

/**
 * 그 자리에 지금 보일 광고(강규민 getLiveAds, 연결 27 #751). 켜 둔 것·기간 안인 것만 운영자가 정한 순서로 온다.
 * 광고 때문에 화면이 멈추지 않게, 읽다가 실패하면 빈 목록으로 칸만 뺀다(광고가 없을 때와 같다)
 */
export async function liveAdsOrNone(placement: CustomerAdPlacement): Promise<LiveAd[]> {
  try {
    return await getLiveAds(placement);
  } catch (error) {
    unstable_rethrow(error);
    console.error(
      `[ads] ${placement} 광고 조회 실패:`,
      error instanceof Error ? error.name : 'unknown',
    );
    return [];
  }
}
