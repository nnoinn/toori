// 사진·링크 화면 옆 "손님에게 이렇게 보여요"(#839 ②)의 값. 손님 화면이 사진·링크를 고르는 규칙을 그대로 쓴다.

import { slotPhotoRows } from '@/app/(customer)/(tabs)/slots/[slotId]/detail-format';

import {
  SHOP_LINK_RULES,
  type ShopLinkField,
  type ShopLinks,
  validateShopLinks,
} from './shop-images';

/** 링크 칸에 적은 값(저장 전) */
export type ShopLinkInput = Record<ShopLinkField, string>;

export const IMAGES_PREVIEW_TEXTS = {
  viewLabel: '미리 볼 손님 화면',
  shopView: '샵 프로필',
  menuView: (name: string) => `${name} 매물`,
} as const;

/** 손님 화면에 나오는 사진. 샵 프로필(null)은 전부, 매물 상세는 그 메뉴에 이은 사진만(C-309 ②) */
export function photoPreview(
  images: readonly { url: string; menuId: string | null }[],
  menuId: string | null,
): string[] {
  return slotPhotoRows(images, menuId).map((image) => image.url);
}

/** 샵 프로필과 사진이 다르게 보이는 메뉴. 사진을 이어 둔 메뉴뿐이다 */
export function previewMenus<T extends { id: string }>(
  images: readonly { menuId: string | null }[],
  menus: readonly T[],
): T[] {
  return menus.filter((menu) => images.some((image) => image.menuId === menu.id));
}

/** 저장하면 손님에게 나올 링크. 칸마다 따로 검사해서, 비었거나 저장할 수 없는 주소만 뺀다 */
export function linkPreview(input: ShopLinkInput): ShopLinks {
  const links: ShopLinks = { instagramUrl: null, naverPlaceUrl: null };
  for (const field of Object.keys(SHOP_LINK_RULES) as ShopLinkField[]) {
    const checked = validateShopLinks({ [field]: input[field] });
    if (checked.ok) links[field] = checked.data[field];
  }
  return links;
}
