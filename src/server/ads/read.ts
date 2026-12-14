// 지금 보일 광고 조회 (A-110, 연결 27 #751). 서버 컴포넌트에서만 부른다. 로그인하지 않은 손님도 부를 수 있다.
// 광고는 자리만 맞으면 누구나 보는 것이라 계정마다 권한을 따로 보지 않는다.

import 'server-only';

import type { AdPlacement } from '@/db/schema/ads';
import { getDb } from '@/db';
import { getRequestNow } from '@/lib/request-time';

import { adClickHref, adImageUrl, type LiveAd } from './rules';
import { readLiveAds } from './store';

function supabaseUrl(): string {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  if (!url) throw new Error('NEXT_PUBLIC_SUPABASE_URL이 없어요. .env.local을 확인해 주세요.');
  return url;
}

/** 광고 그림 경로(ad-images 안)의 공개 주소. 운영자 광고 목록도 쓴다 */
export function adImagePublicUrl(imagePath: string): string {
  return adImageUrl(supabaseUrl(), imagePath);
}

/**
 * 그 자리에 지금 보일 광고(운영자가 정한 순서). 없으면 빈 목록이고, 그러면 칸을 그리지 않는다.
 * 배너 자리는 목록 전체를 AdBanner에 넘기고(돌아가며 보임), 목록 사이 카드는 순서대로 돌려 쓴다(#751 12/6).
 * 요청 시각을 쓰므로 부르는 화면은 <Suspense> 안에 둔다(Cache Components)
 */
export async function getLiveAds(placement: AdPlacement): Promise<LiveAd[]> {
  const now = await getRequestNow();
  const rows = await readLiveAds(getDb(), { placement, now });
  return rows.map((row) => ({
    id: row.id,
    title: row.title,
    description: row.description,
    imageUrl: adImagePublicUrl(row.imagePath),
    clickHref: adClickHref(row.id),
  }));
}
