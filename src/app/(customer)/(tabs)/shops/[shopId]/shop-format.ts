// 샵 프로필(C-309)의 주소와 판매자 정보 줄. 화면 코드에서 계산하지 않게 여기서 만든다.

import { formatBusinessNumber } from '@/lib/business-number';

import type { SellerInfo } from './types';

/** 샵 프로필 주소에서 디자이너로 거르는 값의 이름(C-312). 예: /shops/1b2c...?designer=9f8e... */
export const DESIGNER_PARAM = 'designer';

/** 샵 프로필 주소. 예: /shops/1b2c... 디자이너를 넘기면 '지금 매물'을 그 디자이너로 거른 주소다(C-312) */
export function shopProfilePath(shopId: string, designerId?: string | null): string {
  return designerId ? `/shops/${shopId}?${DESIGNER_PARAM}=${designerId}` : `/shops/${shopId}`;
}

/**
 * 주소의 디자이너 값(?designer=)을 이 샵의 보이는 디자이너일 때만 쓴다(C-312). 숨긴 디자이너·다른 샵의 디자이너·
 * 틀린 값·값 여러 개는 null(전체)이다
 */
export function pickDesignerFilter(
  designers: readonly { designerId: string }[],
  value: string | string[] | undefined,
): string | null {
  if (typeof value !== 'string') return null;
  return designers.some((designer) => designer.designerId === value) ? value : null;
}

/**
 * 판매자 정보 다섯 줄(이용약관 초안이 약속한 것, C-309): 상호·대표자·사업자등록번호·사업장 주소·연락처.
 * 사업장 주소는 샵 주소(상세 주소가 있으면 붙인다)다
 */
export function sellerInfoRows(seller: SellerInfo): { label: string; value: string }[] {
  return [
    { label: '상호', value: seller.businessName },
    { label: '대표자', value: seller.representativeName },
    { label: '사업자등록번호', value: formatBusinessNumber(seller.businessRegistrationNumber) },
    {
      label: '사업장 주소',
      value: seller.addressDetail
        ? `${seller.roadAddress} ${seller.addressDetail}`
        : seller.roadAddress,
    },
    { label: '연락처', value: seller.phone },
  ];
}

/**
 * 샵 프로필 '지금 매물'의 디자이너 버튼 줄을 보일지(C-312). 보이는 디자이너가 두 명 이상이거나 디자이너가 골라져 있을 때.
 * 한 명뿐인 샵은 눌러도 거의 같은 목록이라 평소에는 숨기고, [샵 프로필에서 더 보기]로 와서 골라져 있으면
 * '정하지 않음' 매물이 빠진 것을 알고 [전체]로 돌아갈 수 있게 보여 준다
 */
export function shouldShowDesignerFilter(visibleCount: number, selectedId: string | null): boolean {
  return visibleCount >= 2 || selectedId !== null;
}
