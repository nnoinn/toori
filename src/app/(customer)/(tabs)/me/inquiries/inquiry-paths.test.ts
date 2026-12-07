// 고객 문의하기(C-109) 화면 주소. 답변 알림(#734)은 /me/inquiries/{문의 id}를 열고(#719 Q1),
// 내 예약 상세의 [문의하기]는 그 예약이 붙은 쓰기 창을 연다(C-109 "그 예약이 붙은 채로 열린다")

import { describe, expect, it } from 'vitest';

import {
  INQUIRY_RESERVATION_PARAM,
  MY_INQUIRIES_PATH,
  myInquiryPath,
  NEW_INQUIRY_PATH,
  newInquiryPath,
} from './inquiry-paths';

describe('문의 화면 주소', () => {
  it('내 문의 목록은 /me/inquiries, 쓰기 창은 /me/inquiries/new', () => {
    expect(MY_INQUIRIES_PATH).toBe('/me/inquiries');
    expect(NEW_INQUIRY_PATH).toBe('/me/inquiries/new');
  });

  it('상세는 답변 알림이 여는 주소와 같은 /me/inquiries/{문의 id}', () => {
    expect(myInquiryPath('3f1c8a2e-0000-4000-8000-000000000001')).toBe(
      '/me/inquiries/3f1c8a2e-0000-4000-8000-000000000001',
    );
  });

  it('주소에 쓸 수 없는 글자는 바꿔서 넣는다', () => {
    expect(myInquiryPath('a/b?c')).toBe('/me/inquiries/a%2Fb%3Fc');
  });

  it('예약 상세에서 열면 ?reservation={예약 id}가 붙고, 예약이 없으면 붙지 않는다', () => {
    expect(INQUIRY_RESERVATION_PARAM).toBe('reservation');
    expect(newInquiryPath('r-1')).toBe('/me/inquiries/new?reservation=r-1');
    expect(newInquiryPath()).toBe('/me/inquiries/new');
    expect(newInquiryPath(null)).toBe('/me/inquiries/new');
    expect(newInquiryPath('')).toBe('/me/inquiries/new');
  });
});
