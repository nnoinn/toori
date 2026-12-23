import { describe, expect, it } from 'vitest';

import {
  pickDesignerFilter,
  sellerInfoRows,
  shopProfilePath,
  shouldShowDesignerFilter,
} from './shop-format';
import type { SellerInfo } from './types';

// 샵 프로필의 주소와 판매자 정보 줄 (C-309)

const SELLER: SellerInfo = {
  businessName: '샘플 헤어',
  representativeName: '홍길동',
  businessRegistrationNumber: '1234567890',
  roadAddress: '경기 안산시 상록구 테스트로 1',
  addressDetail: '2층',
  phone: '031-000-0000',
};

describe('샵 프로필 주소', () => {
  it('/shops/샵 id', () => {
    expect(shopProfilePath('abc')).toBe('/shops/abc');
  });
});

describe('샵 프로필 디자이너 거르기 주소 (C-312)', () => {
  const SHOP = '1b2c3d4e-0000-4000-8000-000000000001';
  const JISU = '9f8e7d6c-0000-4000-8000-000000000002';
  const MINHO = '9f8e7d6c-0000-4000-8000-000000000003';

  it('디자이너를 넘기면 ?designer= 주소, 넘기지 않으면 지금 주소 그대로다', () => {
    expect(shopProfilePath(SHOP, JISU)).toBe(`/shops/${SHOP}?designer=${JISU}`);
    expect(shopProfilePath(SHOP, null)).toBe(`/shops/${SHOP}`);
    expect(shopProfilePath(SHOP)).toBe(`/shops/${SHOP}`);
  });

  it('주소 값은 이 샵의 보이는 디자이너일 때만 쓰고, 숨긴·다른 샵 디자이너, 틀린 값, 값 여러 개, 없음은 전체(null)다', () => {
    const visible = [{ designerId: JISU }];
    expect(pickDesignerFilter(visible, JISU)).toBe(JISU);
    expect(pickDesignerFilter(visible, MINHO)).toBeNull();
    expect(pickDesignerFilter(visible, 'not-a-designer')).toBeNull();
    expect(pickDesignerFilter(visible, [JISU, JISU])).toBeNull();
    expect(pickDesignerFilter(visible, undefined)).toBeNull();
    expect(pickDesignerFilter([], JISU)).toBeNull();
  });

  it('버튼 줄은 보이는 디자이너가 두 명 이상이거나 디자이너가 골라져 있을 때만 보인다(한 명뿐인 샵은 [더 보기]로 왔을 때만)', () => {
    expect(shouldShowDesignerFilter(2, null)).toBe(true);
    expect(shouldShowDesignerFilter(3, JISU)).toBe(true);
    expect(shouldShowDesignerFilter(1, JISU)).toBe(true);
    expect(shouldShowDesignerFilter(1, null)).toBe(false);
    expect(shouldShowDesignerFilter(0, null)).toBe(false);
  });
});

describe('판매자 정보', () => {
  it('상호·대표자·사업자등록번호·사업장 주소·연락처 다섯 줄, 이 순서', () => {
    expect(sellerInfoRows(SELLER)).toEqual([
      { label: '상호', value: '샘플 헤어' },
      { label: '대표자', value: '홍길동' },
      { label: '사업자등록번호', value: '123-45-67890' },
      { label: '사업장 주소', value: '경기 안산시 상록구 테스트로 1 2층' },
      { label: '연락처', value: '031-000-0000' },
    ]);
  });

  it('상세 주소가 없으면 도로명 주소만', () => {
    const rows = sellerInfoRows({ ...SELLER, addressDetail: null });
    expect(rows.find((row) => row.label === '사업장 주소')?.value).toBe(
      '경기 안산시 상록구 테스트로 1',
    );
  });
});
