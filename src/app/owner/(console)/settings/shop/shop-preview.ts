// 샵 정보 화면 옆 "손님에게 이렇게 보여요"(#839 ②)의 값. 입력 칸의 지금 값과 저장된 값(shop-preview-store.ts)을 합쳐
// 손님 샵 프로필 부품(ShopProfileView)이 받는 모양으로 만든다. 저장하기 전에 바로 바뀌어야 해서 화면('use client')에서 계산한다.
import type { ShopProfile } from '@/app/(customer)/(tabs)/shops/[shopId]/types';
import { normalizePhone } from '@/lib/phone';
import { categoryLabel } from '@/server/policy/catalog';

import type { ShopProfileInput } from './shop-profile';
import { toBusinessHours } from './shop-profile';
import type { ShopPreviewBase } from './shop-preview-store';

export const SHOP_PREVIEW_TEXTS = {
  title: '손님에게 이렇게 보여요',
  note: '저장하지 않은 값도 바로 보여요. 사진·메뉴·디자이너·링크는 각 화면에서 고친 값이고, 지도는 주소를 저장한 뒤에 바뀌어요.',
} as const;

/** 입력 칸 값 + 저장된 값 → 손님 샵 프로필 값 */
export function shopProfilePreview(base: ShopPreviewBase, input: ShopProfileInput): ShopProfile {
  const name = input.name.trim();
  // 저장할 때처럼 하이픈을 넣은 모양으로. 아직 모양이 맞지 않으면 적은 그대로
  const phone = normalizePhone(input.phone) ?? input.phone.trim();
  const roadAddress = input.roadAddress.trim();
  const addressDetail = input.addressDetail.trim() || null;
  return {
    shop: {
      shopId: base.shopId,
      name,
      roadAddress,
      addressDetail,
      phone,
      lat: base.lat,
      lng: base.lng,
      // 여는·닫는 시각 중 하나만 적은 줄은 저장되지 않는 줄이라 빼고 보여 준다
      businessHours: toBusinessHours(input.hours),
      description: input.description.trim() || null,
      instagramUrl: base.instagramUrl,
      naverPlaceUrl: base.naverPlaceUrl,
    },
    category: categoryLabel(input.category),
    sigunguCode: base.sigunguCode,
    imageUrls: base.imageUrls,
    menus: base.menus,
    designers: base.designers,
    seller: { ...base.seller, roadAddress, addressDetail, phone },
  };
}
