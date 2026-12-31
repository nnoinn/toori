// 운영자가 심사 화면에서 본 값과 지금 값 비교 (AIREVIEW-14)

import { describe, expect, it } from 'vitest';

import {
  seenBusinessChanged,
  type SeenBusinessValues,
  type SeenShopValues,
  seenValuesChanged,
} from './seen-values-rules';

const NOW: SeenShopValues = {
  category: 'hair',
  businessName: '투리헤어',
  representativeName: '김원장',
  businessRegistrationNumber: '1234567891',
  openedOn: '2025-03-01',
  businessDocPath: 'users/user-1/doc.jpg',
  shopName: '투리헤어 중앙역점',
  roadAddress: '경기 안산시 단원구 고잔로 12',
  addressDetail: null,
};

const SHOP_FIELDS = Object.keys(NOW) as (keyof SeenShopValues)[];

describe('seenValuesChanged', () => {
  it('본 값이 지금 값과 모두 같으면 바뀌지 않았다. 비어 있는 등록증과 상세 주소도 같은 값으로 본다', () => {
    expect(seenValuesChanged(NOW, { ...NOW })).toBe(false);
    const erased = { ...NOW, businessDocPath: null };
    expect(seenValuesChanged(erased, { ...erased })).toBe(false);
  });

  it.each(SHOP_FIELDS)('%s 하나만 달라도 바뀐 것이다', (field) => {
    expect(seenValuesChanged({ ...NOW, [field]: '바뀐 값' }, NOW)).toBe(true);
  });

  it.each([
    ['보내지 않음', undefined],
    ['null', null],
    ['빈 객체', {}],
    ['한 칸이 빠짐', { ...NOW, category: undefined }],
    ['모양이 틀림', { ...NOW, openedOn: 20250301 }],
  ])('본 값을 비교할 수 없으면(%s) 바뀐 것으로 보고 막는다', (_, seen) => {
    expect(seenValuesChanged(NOW, seen)).toBe(true);
  });
});

describe('seenBusinessChanged', () => {
  const SAVED: SeenBusinessValues = {
    businessName: NOW.businessName,
    representativeName: NOW.representativeName,
    businessRegistrationNumber: NOW.businessRegistrationNumber,
    openedOn: NOW.openedOn,
    businessDocPath: NOW.businessDocPath,
  };

  it('사업자 정보만 견준다. 업종이나 샵 이름을 보내지 않아도 된다', () => {
    expect(seenBusinessChanged(SAVED, { ...SAVED })).toBe(false);
    expect(seenBusinessChanged(SAVED, { ...SAVED, category: 'nail_lash' })).toBe(false);
  });

  const FIELDS = Object.keys(SAVED) as (keyof SeenBusinessValues)[];

  it.each(FIELDS)('%s 하나만 달라도 바뀐 것이다', (field) => {
    expect(seenBusinessChanged({ ...SAVED, [field]: '바뀐 값' }, SAVED)).toBe(true);
  });

  it('한 칸이라도 빠졌으면 비교할 수 없으므로 막는다', () => {
    expect(seenBusinessChanged(SAVED, { ...SAVED, businessDocPath: undefined })).toBe(true);
  });
});
