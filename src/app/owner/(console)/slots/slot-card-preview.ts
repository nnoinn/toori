// 매물 등록·수정 화면 옆 손님 카드 미리보기(#839 ①, 12/11 nnoinn). 손님 매물 목록과 같은 공통 UI SlotCard(목록 모양)에
// 지금 고른 값을 넣어 그린다. 그래서 4단계에서 손님 카드 디자인이 바뀌면 미리보기도 같이 바뀐다.
// 값은 손님 목록(src/features/map/slot-list/queries.ts·badges.ts)과 같은 규칙으로 만든다: 판매가는 calcSalePrice,
// 배지는 slotBadges(환불 불가·임박. 아직 올리지 않은 매물이라 결제 중은 없다), 사진은 샵 대표 사진 첫 장.
// 관심 하트·거리는 보는 손님마다 달라서 넣지 않고, 카드를 눌러도 어디로도 가지 않는다(href 없음).
// 신규 고객 전용(C-306)은 손님 카드에 배지가 없어서(#459) 카드 아래 한 줄로 알린다.

import type { SlotCardProps } from '@/components/ui/slot-card';
import { slotBadges } from '@/features/map/slot-list/badges';
import { calcSalePrice, type DiscountRate } from '@/server/policy';

/** 미리보기 카드에 넣을 샵 값. 서버가 매물 화면을 열 때 같이 읽는다(slot-form-data.ts) */
export type SlotPreviewShop = {
  shopName: string;
  /** 업종 이름. 예: "미용실" */
  category: string;
  /** 샵 대표 사진 첫 장(손님 목록과 같다). 없으면 null(빈 사진 칸) */
  imageUrl: string | null;
};

export type SlotPreviewInput = {
  shop: SlotPreviewShop;
  /** 고른 메뉴. 매물의 디자이너는 메뉴의 디자이너다(slot-save.ts) */
  menu: { name: string; listPrice: number; designerName: string | null } | null;
  start: Date | null;
  discountRate: DiscountRate | null;
  /** 화면을 연 서버 시각. 배지와 남은 시간을 이 시각으로 정한다 */
  now: Date;
};

export const SLOT_PREVIEW_TEXTS = {
  title: '손님에게 이렇게 보여요',
  waiting: '서비스·시간·할인율을 고르면 손님에게 보일 카드가 여기 나와요.',
  newCustomerOnly: '신규 고객 전용이라 이 샵에서 예약한 적 있는 손님에게는 보이지 않아요.',
} as const;

/** SlotCard에 넘길 값. 서비스·시간·할인율 중 하나라도 아직 고르지 않았으면 null(안내만 보여 준다) */
export function slotCardPreview({
  shop,
  menu,
  start,
  discountRate,
  now,
}: SlotPreviewInput): SlotCardProps | null {
  if (!menu || !start || discountRate === null) return null;
  return {
    layout: 'list',
    imageUrl: shop.imageUrl,
    shopName: shop.shopName,
    category: shop.category,
    menuName: menu.name,
    designerName: menu.designerName,
    startAt: start.toISOString(),
    serverNow: now.toISOString(),
    listPrice: menu.listPrice,
    // 깨뜨리기 확인(임시): 할인가 대신 정가를 보여 준다
    salePrice: calcSalePrice(menu.listPrice, 0 as DiscountRate),
    discountRate,
    badges: slotBadges(
      { startAt: start, newCustomerOnly: false, holdCustomerId: null, holdExpiresAt: null },
      null,
      now,
    ),
  };
}
