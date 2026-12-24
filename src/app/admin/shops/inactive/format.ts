// 활동이 줄어든 샵(A-112) 화면 문구. 운영자 첫 화면 카드와 목록이 같이 쓴다. 목록 줄은 서버에서 문구로 바꿔 표(브라우저)에 넘긴다.

import { formatKstDateTime, kstDateKey } from '@/lib/time';
import { daysSince, inactiveCutoff } from '@/server/admin/inactive-shops-rules';
import { categoryLabel } from '@/server/policy';

import type { InactiveShopDetail } from './queries';

export const INACTIVE_SHOPS_PATH = '/admin/shops/inactive';

/** 목록의 그 쪽 주소. 1쪽은 주소에 적지 않는다(#1010) */
export function inactiveShopsHref(page: number): string {
  return page > 1 ? `${INACTIVE_SHOPS_PATH}?page=${page}` : INACTIVE_SHOPS_PATH;
}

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

/** 목록 한 줄을 화면(브라우저)에 넘기는 모양. 날짜는 서버에서 문구로 바꿔 넘긴다 */
export type InactiveShopRowView = {
  shopId: string;
  name: string;
  /** 업종 이름 */
  category: string;
  sigungu: string;
  /** 마지막 매물 문구(lastSlotText) */
  lastSlot: string;
  /** 마지막 알림: 며칠 전과 정확한 시각(마우스를 올리면 보인다). 보낸 적 없으면 null */
  lastNotice: { text: string; title: string } | null;
  /** 마지막 알림을 보낸 지 INACTIVE_SHOP_DAYS가 안 됐는지. 한꺼번에 보낼 때 확인 창에서 센다 */
  noticedRecently: boolean;
  /** 마지막 연락: 며칠 전·남긴 운영자, 정확한 시각, 메모. 남긴 적 없으면 null */
  lastContact: { text: string; title: string; memo: string | null } | null;
};

export function inactiveShopRowView(now: Date, shop: InactiveShopDetail): InactiveShopRowView {
  const { lastNoticeAt, lastContact } = shop;
  return {
    shopId: shop.shopId,
    name: shop.name,
    category: categoryLabel(shop.category),
    sigungu: shop.sigungu,
    lastSlot: lastSlotText(now, shop),
    lastNotice: lastNoticeAt
      ? { text: daysAgoText(now, lastNoticeAt), title: formatKstDateTime(lastNoticeAt) }
      : null,
    noticedRecently:
      lastNoticeAt !== null && lastNoticeAt.getTime() > inactiveCutoff(now).getTime(),
    lastContact: lastContact
      ? {
          text: `${daysAgoText(now, lastContact.at)}${lastContact.adminName ? ` · ${lastContact.adminName}` : ''}`,
          title: formatKstDateTime(lastContact.at),
          memo: lastContact.memo,
        }
      : null,
  };
}
