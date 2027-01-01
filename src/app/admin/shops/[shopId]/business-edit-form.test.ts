// [사업자 정보 수정] 창에서 새로고침 버튼을 눌렀을 때 칸에 남는 값 (OPS-59)

import { describe, expect, it } from 'vitest';

import {
  type BusinessEditValues,
  initialForm,
  isDocRejected,
  withLatest,
} from './business-edit-form';

const SEEN: BusinessEditValues = {
  businessName: '투리 헤어',
  representativeName: '김원장',
  businessRegistrationNumber: '1234567891',
  openedOn: '2025-03-01',
  businessDocPath: 'shops/shop-1/old.pdf',
};

it('창을 열면 지금 값을 채운다. 번호는 하이픈을 넣고 변경 사유는 비운다', () => {
  expect(initialForm(SEEN)).toEqual({
    ...SEEN,
    businessRegistrationNumber: '123-45-67891',
    reason: '',
  });
});

it('가리지 못했거나 열 수 없는 새 등록증이면 파일 칸을 비우고, 다른 까닭으로 막히면 올린 파일을 그대로 둔다(3-1 67번)', () => {
  for (const code of ['DOC_NOT_MASKED', 'DOC_UNREADABLE']) {
    expect(isDocRejected(code), code).toBe(true);
  }
  for (const code of ['INVALID_INPUT', 'CHANGED', 'NOT_FOUND', '']) {
    expect(isDocRejected(code), code).toBe(false);
  }
});

describe('withLatest', () => {
  it.each<[keyof BusinessEditValues, string, string]>([
    ['businessName', '새 상호', '새 상호'],
    ['representativeName', '이원장', '이원장'],
    ['businessRegistrationNumber', '2208187650', '220-81-87650'],
    ['openedOn', '2025-04-01', '2025-04-01'],
    ['businessDocPath', 'shops/shop-1/masked.jpg', 'shops/shop-1/masked.jpg'],
  ])('그사이 바뀐 %s 칸만 새 값으로 바꾼다', (field, latest, shown) => {
    const form = { ...initialForm(SEEN), reason: '11/10 문의' };
    expect(withLatest(form, SEEN, { ...SEEN, [field]: latest })).toEqual({
      ...form,
      [field]: shown,
    });
  });

  it('운영자가 적던 다른 칸과 변경 사유는 남긴다', () => {
    const form = {
      ...initialForm(SEEN),
      representativeName: '박원장',
      businessRegistrationNumber: '220-81-87650',
      reason: '11/10 문의, 대표자 변경',
    };
    expect(withLatest(form, SEEN, { ...SEEN, businessName: '새 상호' })).toEqual({
      ...form,
      businessName: '새 상호',
    });
  });

  it('운영자가 적던 칸이라도 그사이 바뀌었으면 새 값을 보여 준다', () => {
    const form = { ...initialForm(SEEN), businessName: '적던 상호' };
    expect(withLatest(form, SEEN, { ...SEEN, businessName: '새 상호' }).businessName).toBe(
      '새 상호',
    );
  });

  it('새로 올린 등록증은 그사이 샵의 등록증이 바뀌었어도 남긴다', () => {
    const form = { ...initialForm(SEEN), businessDocPath: 'shops/shop-1/uploaded.pdf' };
    const latest = { ...SEEN, openedOn: '2025-04-01', businessDocPath: 'shops/shop-1/masked.jpg' };
    expect(withLatest(form, SEEN, latest)).toEqual({ ...form, openedOn: '2025-04-01' });
  });

  it('받은 값을 고치지 않는다', () => {
    const form = initialForm(SEEN);
    withLatest(form, SEEN, { ...SEEN, businessName: '새 상호' });
    expect(form).toEqual(initialForm(SEEN));
  });
});
