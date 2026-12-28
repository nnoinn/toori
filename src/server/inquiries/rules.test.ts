// 문의하기(C-109·S-413, #719)의 순수 규칙: 유형 이름표가 DB 유형 목록과 같은지, 입력 검사, 목록의 내용 앞부분.
// 기댓값의 근거: #702 승인(유형 목록, 내용 2,000자, 사진 3장), #719 실패 코드

import { describe, expect, it } from 'vitest';

import {
  INQUIRY_CUSTOMER_CATEGORIES,
  INQUIRY_OWNER_CATEGORIES,
  INQUIRY_STATUSES,
} from '@/db/schema/feedback';
import {
  INQUIRY_BODY_MAX,
  INQUIRY_PHOTO_MAX,
  INQUIRY_PREVIEW_LENGTH,
} from '@/server/policy/inquiries';

import { INQUIRY_INPUT_MESSAGES } from './errors';
import {
  checkInquiryInput,
  INQUIRY_CATEGORIES,
  INQUIRY_CATEGORY_LABELS,
  INQUIRY_STATUS_LABELS,
  inquiryBodyPreview,
} from './rules';

describe('유형·상태 이름표', () => {
  it('계정 종류마다 DB 유형 목록과 같은 값을 같은 순서로 준다', () => {
    expect(INQUIRY_CATEGORIES.customer.map((item) => item.value)).toEqual([
      ...INQUIRY_CUSTOMER_CATEGORIES,
    ]);
    expect(INQUIRY_CATEGORIES.owner.map((item) => item.value)).toEqual([
      ...INQUIRY_OWNER_CATEGORIES,
    ]);
    expect(INQUIRY_CATEGORY_LABELS).toEqual({
      how_to: '이용 방법',
      booking_payment: '예약·결제·환불',
      onboarding: '입점·가입',
      listing: '매물 등록',
      booking_settlement: '예약·정산',
      bug: '오류 신고',
      feedback: '의견·제안',
      other: '기타',
    });
    expect(Object.keys(INQUIRY_STATUS_LABELS)).toEqual([...INQUIRY_STATUSES]);
  });
});

describe('입력 검사', () => {
  const input = (extra: Record<string, unknown> = {}) => ({
    category: 'bug',
    body: '  결제 화면이 안 열려요  ',
    photoPaths: [],
    ...extra,
  });

  it('유형은 그 계정 종류의 목록 안에서만 받는다', () => {
    expect(checkInquiryInput('customer', input({ category: 'listing' }))).toEqual({
      ok: false,
      problem: 'CATEGORY',
    });
    expect(checkInquiryInput('owner', input({ category: 'how_to' }))).toEqual({
      ok: false,
      problem: 'CATEGORY',
    });
    expect(checkInquiryInput('customer', input({ category: 7 }))).toMatchObject({ ok: false });
    expect(checkInquiryInput('customer', input({ category: 'booking_payment' }))).toMatchObject({
      ok: true,
    });
    expect(checkInquiryInput('owner', input({ category: 'booking_settlement' }))).toMatchObject({
      ok: true,
    });
  });

  it('내용은 앞뒤 빈칸(줄바꿈·탭 포함)을 빼고 1~2,000자. 다듬은 값을 저장한다', () => {
    for (const body of ['', '   ', '\n\t ', undefined, 3]) {
      expect(checkInquiryInput('customer', input({ body })), String(body)).toEqual({
        ok: false,
        problem: 'BODY_REQUIRED',
      });
    }
    expect(INQUIRY_BODY_MAX).toBe(2000);
    expect(checkInquiryInput('customer', input({ body: '가'.repeat(2001) }))).toEqual({
      ok: false,
      problem: 'BODY_TOO_LONG',
    });
    // 빈칸을 뺀 뒤 2,000자면 된다
    expect(checkInquiryInput('customer', input({ body: ` ${'가'.repeat(2000)} ` }))).toEqual({
      ok: true,
      data: { category: 'bug', body: '가'.repeat(2000), photoPaths: [] },
    });
    expect(checkInquiryInput('customer', input())).toMatchObject({
      ok: true,
      data: { body: '결제 화면이 안 열려요' },
    });
  });

  it('사진은 0~3장. 없으면 빈 목록이고, 목록이 아니면 막는다', () => {
    expect(INQUIRY_PHOTO_MAX).toBe(3);
    expect(checkInquiryInput('owner', input({ photoPaths: ['a', 'b', 'c', 'd'] }))).toEqual({
      ok: false,
      problem: 'TOO_MANY_PHOTOS',
    });
    expect(checkInquiryInput('owner', input({ photoPaths: 'a' }))).toEqual({
      ok: false,
      problem: 'TOO_MANY_PHOTOS',
    });
    expect(checkInquiryInput('owner', input({ photoPaths: ['a', 'b', 'c'] }))).toMatchObject({
      ok: true,
      data: { photoPaths: ['a', 'b', 'c'] },
    });
    expect(checkInquiryInput('owner', input({ photoPaths: undefined }))).toMatchObject({
      ok: true,
      data: { photoPaths: [] },
    });
  });

  it('틀린 곳마다 문구가 있다', () => {
    expect(INQUIRY_INPUT_MESSAGES).toEqual({
      CATEGORY: '문의 유형을 골라 주세요',
      BODY_REQUIRED: '내용을 적어 주세요',
      BODY_TOO_LONG: '2,000자까지 쓸 수 있어요',
      TOO_MANY_PHOTOS: '사진은 3장까지 올릴 수 있어요',
    });
  });
});

describe('목록의 내용 앞부분', () => {
  it('줄바꿈·연달은 빈칸은 빈칸 하나로, 60자를 넘으면 자르고 …', () => {
    expect(INQUIRY_PREVIEW_LENGTH).toBe(60);
    expect(inquiryBodyPreview('첫 줄\n\n  둘째 줄')).toBe('첫 줄 둘째 줄');
    expect(inquiryBodyPreview('\n 앞뒤 빈칸 \n')).toBe('앞뒤 빈칸');
    expect(inquiryBodyPreview('가'.repeat(60))).toBe('가'.repeat(60));
    expect(inquiryBodyPreview('가'.repeat(61))).toBe(`${'가'.repeat(60)}…`);
  });
});
