import 'server-only';

import { unstable_rethrow } from 'next/navigation';

import { getLiveAds, type LiveAd } from '@/server/ads';

/** 원장님 화면의 광고 자리(A-110): 대시보드 배너, 통계·정산 화면 아래 '사장님 혜택' */
export type OwnerAdPlacement = 'dashboard_banner' | 'owner_benefit';

/** '사장님 혜택' 칸 제목. 대시보드 배너는 제목 없이 배너 왼쪽 위 '광고' 표시만 둔다 */
export const OWNER_BENEFIT_HEADING = '사장님 혜택';

/**
 * 그 자리에 지금 보일 광고(강규민 getLiveAds, 연결 27 #751). 켜 둔 것·기간 안인 것만 운영자가 정한 순서로 온다.
 * 광고 때문에 원장님 화면이 멈추지 않게, 읽다가 실패하면 빈 목록으로 칸만 뺀다(광고가 없을 때와 같다)
 */
export async function liveOwnerAdsOrNone(placement: OwnerAdPlacement): Promise<LiveAd[]> {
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
