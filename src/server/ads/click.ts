// 광고 누르기 (A-110, 연결 27). /api/ads/[adId]/click이 부른다. 로그인 없이 부른다.

import 'server-only';

import { getDb } from '@/db';
import { isUuid } from '@/lib/uuid';

import { decideAdClick } from './rules';
import { addAdClick, readAdClickTarget } from './store';

/**
 * 누른 광고의 보낼 곳. 지금 보일 광고면 누른 수를 1 더하고 운영자가 넣은 https 주소를 돌려준다.
 * 끝났거나 꺼진 광고는 세지 않고 투리 첫 화면(고객 '/', 원장님 '/owner')을, 없는 광고는 '/'를 돌려준다
 */
export async function followAdClick(adId: string, now: Date = new Date()): Promise<string> {
  if (!isUuid(adId)) return '/';
  const db = getDb();
  const ad = await readAdClickTarget(db, adId);
  if (!ad) return '/';
  const decision = decideAdClick(ad, now);
  if (decision.count) await addAdClick(db, { adId, now });
  return decision.to;
}
