// 원장님 문의하기(S-413) 화면 주소. 답변 알림(#734)은 /owner/inquiries/{문의 id}를 열고(#719 정민석 Q1),
// 예약 상세의 [이 예약 문의하기]는 그 예약이 붙은 쓰기 창을 연다(S-413 🟡 "그 예약이 붙은 채로 열린다")

import { describe, expect, it } from 'vitest';

import {
  OWNER_INQUIRIES_PATH,
  OWNER_INQUIRY_RESERVATION_PARAM,
  OWNER_NEW_INQUIRY_PATH,
  ownerInquiryPath,
  ownerNewInquiryPath,
} from './inquiry-paths';

describe('원장님 문의 화면 주소', () => {
  it('문의하기(보낸 문의 목록)는 /owner/inquiries, 쓰기 창은 /owner/inquiries/new', () => {
    expect(OWNER_INQUIRIES_PATH).toBe('/owner/inquiries');
    expect(OWNER_NEW_INQUIRY_PATH).toBe('/owner/inquiries/new');
  });

  it('상세는 답변 알림이 여는 주소와 같은 /owner/inquiries/{문의 id}', () => {
    expect(ownerInquiryPath('3f1c8a2e-0000-4000-8000-000000000001')).toBe(
      '/owner/inquiries/3f1c8a2e-0000-4000-8000-000000000001',
    );
  });

  it('주소에 쓸 수 없는 글자는 바꿔서 넣는다', () => {
    expect(ownerInquiryPath('a/b?c')).toBe('/owner/inquiries/a%2Fb%3Fc');
  });

  it('예약 상세에서 열면 ?reservation={예약 id}가 붙고, 예약이 없으면 붙지 않는다', () => {
    expect(OWNER_INQUIRY_RESERVATION_PARAM).toBe('reservation');
    expect(ownerNewInquiryPath('r-1')).toBe('/owner/inquiries/new?reservation=r-1');
    expect(ownerNewInquiryPath()).toBe('/owner/inquiries/new');
    expect(ownerNewInquiryPath(null)).toBe('/owner/inquiries/new');
    expect(ownerNewInquiryPath('')).toBe('/owner/inquiries/new');
  });
});
