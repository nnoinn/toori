// 운영자 화면의 네이버 링크(#966, 12/22 nnoinn). 정가 확인 목록과 샵 상세가 같이 쓴다.
// 네이버 지역 검색 API는 메뉴 가격을 주지 않아서, 운영자가 네이버 가격과 눈으로 견주게 링크를 둔다(A-113).

import { safeExternalUrl } from '@/app/(customer)/(tabs)/slots/[slotId]/detail-format';

export type NaverLink = { label: string; href: string };

/**
 * 원장님이 적은 네이버 플레이스 주소가 있으면 그 주소를 여는 [네이버에서 보기],
 * 없거나 걸 수 없는 주소(https가 아님)면 네이버 지도에서 샵 이름으로 찾는 [네이버에서 찾기].
 * 찾기는 이름이 같은 다른 샵이 나올 수 있어서 버튼 이름을 나눈다
 */
export function naverLink(shop: { name: string; naverPlaceUrl: string | null }): NaverLink {
  const place = safeExternalUrl(shop.naverPlaceUrl);
  if (place) return { label: '네이버에서 보기', href: place };
  return {
    label: '네이버에서 찾기',
    href: `https://map.naver.com/p/search/${encodeURIComponent(shop.name.trim())}`,
  };
}
