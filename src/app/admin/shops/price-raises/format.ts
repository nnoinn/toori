// 정가 확인(A-113) 화면 문구. 운영자 첫 화면 카드와 목록이 같이 쓴다. 목록 줄은 서버에서 문구로 바꿔 표에 넘긴다.

import { formatWon } from '@/lib/format';
import { formatKstDateTime } from '@/lib/time';
import type { PriceRaise } from '@/server/admin/price-raises-store';

import { toRegionCode } from '../../list-filter';
import { type SortRule, sortValue, toListSort } from '../../list-sort';
import { toPageNumber } from '../../lookup';
import { daysAgoText } from '../inactive/format';
import { type NaverLink, naverLink } from '../naver-link';

export const PRICE_RAISES_PATH = '/admin/shops/price-raises';

/** 눌러서 정렬하는 표 제목(#1075). 확인하지 않은 것을 늘 먼저 두고, 그 안에서 매물을 올린 때의 순서만 바꾼다 */
export const PRICE_RAISE_SORT = {
  columns: { listed: 'desc' },
  initial: { column: 'listed', direction: 'desc' },
} satisfies SortRule<'listed'>;
export type PriceRaiseSortColumn = keyof typeof PRICE_RAISE_SORT.columns;

/** 목록의 주소 값 */
export type PriceRaiseParams = {
  /** 샵이 있는 시·군·구 코드. null이면 거르지 않는다 */
  region: string | null;
  /** 정렬(주소 값, 예: listed_asc) */
  sort: string;
  page: number;
};

/** 주소 값 읽기. 모르는 지역은 거르지 않고, 모르는 정렬은 처음 정렬, 틀린 쪽은 1쪽이다 */
export function toPriceRaiseParams(
  raw: Partial<Record<keyof PriceRaiseParams, string | undefined>>,
): PriceRaiseParams {
  return {
    region: toRegionCode(raw.region),
    sort: sortValue(toListSort(raw.sort, PRICE_RAISE_SORT)),
    page: toPageNumber(raw.page),
  };
}

/** 목록 주소. 처음 정렬과 1쪽은 적지 않는다(#1010) */
export function priceRaisesHref(input: Partial<PriceRaiseParams>): string {
  const params = new URLSearchParams();
  if (input.region) params.set('region', input.region);
  if (input.sort && input.sort !== sortValue(PRICE_RAISE_SORT.initial)) {
    params.set('sort', input.sort);
  }
  if (input.page && input.page > 1) params.set('page', String(input.page));
  const search = params.toString();
  return search ? `${PRICE_RAISES_PATH}?${search}` : PRICE_RAISES_PATH;
}

/** 정가가 바뀐 모양. 예: "30,000원 → 40,000원" */
export function priceChangeText(row: { previousListPrice: number; listPrice: number }): string {
  return `${formatWon(row.previousListPrice)} → ${formatWon(row.listPrice)}`;
}

/** 정가가 오른 금액. 첫 화면 카드처럼 좁은 곳에 쓴다. 예: "+10,000원" */
export function priceRaisedText(row: { previousListPrice: number; listPrice: number }): string {
  return `+${formatWon(row.listPrice - row.previousListPrice)}`;
}

/**
 * 할인가를 올리기 전 정가와 견준 문구. 손님이 실제로 얼마나 싸게 사는지 본다.
 * 비율은 실제보다 커 보이지 않게 내린다. 예: 30,000원이던 메뉴의 할인가 28,000원 → "예전 정가보다 2,000원(6%) 싸요"
 */
export function realDiscountText(row: { previousListPrice: number; salePrice: number }): string {
  const diff = row.previousListPrice - row.salePrice;
  if (diff === 0) return '예전 정가와 같아요';
  if (diff < 0) return `예전 정가보다 ${formatWon(-diff)} 비싸요`;
  const percent = Math.floor((diff * 100) / row.previousListPrice);
  return `예전 정가보다 ${formatWon(diff)}(${percent}%) 싸요`;
}

/** 목록 한 줄을 화면에 넘기는 모양 */
export type PriceRaiseRowView = {
  menuId: string;
  menuName: string;
  shopId: string;
  shopName: string;
  /** 네이버 가격과 견주는 링크(#966) */
  naver: NaverLink;
  /** 정가가 바뀐 모양과 바꾼 때 */
  priceChange: string;
  raisedAt: string;
  /** 마지막 의심 매물을 올린 때. 올린 뒤에 고친 매물은 고친 때를 몰라서 그렇게 적는다 */
  listedAt: string;
  /** 의심 매물이 여러 개면 "의심 매물 3개", 하나면 null */
  listingCount: string | null;
  /** 할인가와 할인율. 예: "28,000원 (30% 할인)" */
  sale: string;
  /** 예전 정가와 견준 문구 */
  realDiscount: string;
  /** 예전 정가보다 싸지 않은지(강조해서 보여 준다) */
  notCheaper: boolean;
  /** 마지막 [확인함]: 며칠 전·남긴 운영자, 정확한 시각, 메모. 남긴 적 없으면 null */
  lastCheck: { text: string; title: string; memo: string | null } | null;
  needsCheck: boolean;
  /** 화면에서 본 마지막 의심 매물 시각. [확인함]에 같이 보내 그 사이 더 올라왔는지 본다 */
  seenAt: string;
};

export function priceRaiseRowView(now: Date, row: PriceRaise): PriceRaiseRowView {
  const { lastCheck } = row;
  return {
    menuId: row.menuId,
    menuName: row.menuName,
    shopId: row.shopId,
    shopName: row.shopName,
    naver: naverLink({ name: row.shopName, naverPlaceUrl: row.naverPlaceUrl }),
    priceChange: priceChangeText(row),
    raisedAt: formatKstDateTime(row.raisedAt),
    listedAt: row.edited ? '정가를 올린 뒤 매물을 고침' : formatKstDateTime(row.at),
    listingCount: row.listingCount > 1 ? `의심 매물 ${row.listingCount}개` : null,
    sale: `${formatWon(row.salePrice)} (${row.discountRate}% 할인)`,
    realDiscount: realDiscountText(row),
    notCheaper: row.salePrice >= row.previousListPrice,
    lastCheck: lastCheck
      ? {
          text: `${daysAgoText(now, lastCheck.at)}${lastCheck.adminName ? ` · ${lastCheck.adminName}` : ''}`,
          title: formatKstDateTime(lastCheck.at),
          memo: lastCheck.memo,
        }
      : null,
    needsCheck: row.needsCheck,
    seenAt: row.at.toISOString(),
  };
}
