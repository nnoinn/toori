// 운영자가 심사 화면에서 본 값과 지금 값 비교 (AIREVIEW-14)

import { describe, expect, it } from 'vitest';

import {
  seenBusinessProblem,
  type SeenBusinessValues,
  type SeenShopValues,
  seenValuesProblem,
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
const UNREADABLE = '화면의 값을 확인하지 못했어요. 새로 보고 다시 해 주세요';

describe('seenValuesProblem', () => {
  it('본 값이 지금 값과 모두 같으면 null이다. 비어 있는 등록증과 상세 주소도 같은 값으로 본다', () => {
    expect(seenValuesProblem(NOW, { ...NOW })).toBeNull();
    const erased = { ...NOW, businessDocPath: null };
    expect(seenValuesProblem(erased, { ...erased })).toBeNull();
  });

  it.each<[keyof SeenShopValues, string]>([
    ['category', '업종'],
    ['businessName', '상호'],
    ['representativeName', '대표자'],
    ['businessRegistrationNumber', '사업자등록번호'],
    ['openedOn', '개업일자'],
    ['businessDocPath', '사업자등록증'],
    ['shopName', '샵 이름'],
    ['roadAddress', '주소'],
    ['addressDetail', '주소'],
  ])('%s 하나만 달라도 %s 이름으로 알린다', (field, label) => {
    expect(seenValuesProblem({ ...NOW, [field]: '바뀐 값' }, NOW)).toBe(
      `그사이 바뀐 값이 있어요: ${label}. 새로 보고 다시 해 주세요`,
    );
  });

  it('여러 개가 바뀌면 화면 차례대로 이어 적고, 주소는 한 번만 적는다', () => {
    const current = {
      ...NOW,
      addressDetail: '2층',
      roadAddress: '경기 안산시 단원구 바꾼로 2',
      businessDocPath: 'users/user-1/newer.jpg',
      category: 'nail_lash',
    };
    expect(seenValuesProblem(current, NOW)).toBe(
      '그사이 바뀐 값이 있어요: 업종, 사업자등록증, 주소. 새로 보고 다시 해 주세요',
    );
  });

  it.each([
    ['보내지 않음', undefined],
    ['null', null],
    ['빈 객체', {}],
    ['한 칸이 빠짐', { ...NOW, category: undefined }],
    ['모양이 틀림', { ...NOW, openedOn: 20250301 }],
  ])('본 값을 비교할 수 없으면(%s) 바뀐 것으로 보고 막는다', (_, seen) => {
    expect(seenValuesProblem(NOW, seen)).toBe(UNREADABLE);
  });
});

describe('seenBusinessProblem', () => {
  const SAVED: SeenBusinessValues = {
    businessName: NOW.businessName,
    representativeName: NOW.representativeName,
    businessRegistrationNumber: NOW.businessRegistrationNumber,
    openedOn: NOW.openedOn,
    businessDocPath: NOW.businessDocPath,
  };
  const LABELS = {
    businessName: '상호',
    representativeName: '대표자명',
    businessRegistrationNumber: '사업자등록번호',
    openedOn: '개업일자',
    businessDocPath: '사업자등록증',
  };

  it('사업자 정보만 견준다. 업종이나 샵 이름을 보내지 않아도 된다', () => {
    expect(seenBusinessProblem(SAVED, { ...SAVED }, LABELS)).toBeNull();
    expect(seenBusinessProblem(SAVED, { ...SAVED, category: 'nail_lash' }, LABELS)).toBeNull();
  });

  it('바뀐 칸을 수정 창에 적힌 이름과 차례로 알린다', () => {
    const current = { ...SAVED, openedOn: '2025-04-01', representativeName: '이원장' };
    expect(seenBusinessProblem(current, SAVED, LABELS)).toBe(
      '그사이 바뀐 값이 있어요: 대표자명, 개업일자. 새로 보고 다시 해 주세요',
    );
  });

  it('한 칸이라도 빠졌으면 비교할 수 없으므로 막는다', () => {
    expect(seenBusinessProblem(SAVED, { ...SAVED, businessDocPath: undefined }, LABELS)).toBe(
      UNREADABLE,
    );
  });
});
