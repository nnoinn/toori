// 활동이 줄어든 샵(A-112) 화면 문구. 운영자 첫 화면 카드와 목록이 같이 쓴다.

import { kstDateKey } from '@/lib/time';
import { daysSince } from '@/server/admin/inactive-shops-rules';

/** 며칠 전. 오늘(24시간 안)이면 '오늘' */
export function daysAgoText(now: Date, at: Date): string {
  const days = daysSince(now, at);
  return days === 0 ? '오늘' : `${days}일 전`;
}

/**
 * 마지막 매물: "2026-11-24 · 20일 전". 매물을 한 번도 올리지 않았으면 "매물 없음 · 승인 20일 전"
 */
export function lastSlotText(now: Date, shop: { lastSlotAt: Date | null; since: Date }): string {
  return shop.lastSlotAt
    ? `${kstDateKey(shop.lastSlotAt)} · ${daysAgoText(now, shop.lastSlotAt)}`
    : `매물 없음 · 승인 ${daysAgoText(now, shop.since)}`;
}
