// 문의하기(C-109·S-413·A-116, 연결 31 #719)의 순수 규칙: 유형 이름표, 입력 검사, 목록의 내용 앞부분.
// DB를 쓰지 않아서 화면('use client')에서도 가져다 쓴다. DB 스키마에서는 타입만 가져온다(값을 가져오면 브라우저로 DB 표 정의가 실린다, #689).
// 유형 값이 DB의 유형 목록(INQUIRY_CUSTOMER_CATEGORIES·INQUIRY_OWNER_CATEGORIES)과 같은지는 rules.test.ts가 본다.

import type { InquiryCategory, InquiryStatus } from '@/db/schema/feedback';
import {
  INQUIRY_BODY_MAX,
  INQUIRY_PHOTO_MAX,
  INQUIRY_PREVIEW_LENGTH,
} from '@/server/policy/inquiries';

import type { InquiryInputProblem } from './errors';

/** 문의를 보내는 계정 종류. 세션(로그인 때 고른 모드)으로 정한다 */
export type InquiryAccountType = 'customer' | 'owner';

/** 계정 종류마다 고를 수 있는 유형(값과 화면 이름, 쓰기 창의 순서) */
export const INQUIRY_CATEGORIES = {
  customer: [
    { value: 'how_to', label: '이용 방법' },
    { value: 'booking_payment', label: '예약·결제·환불' },
    { value: 'bug', label: '오류 신고' },
    { value: 'feedback', label: '의견·제안' },
    { value: 'other', label: '기타' },
  ],
  owner: [
    { value: 'onboarding', label: '입점·가입' },
    { value: 'listing', label: '매물 등록' },
    { value: 'booking_settlement', label: '예약·정산' },
    { value: 'bug', label: '오류 신고' },
    { value: 'feedback', label: '의견·제안' },
    { value: 'other', label: '기타' },
  ],
} as const satisfies Record<
  InquiryAccountType,
  readonly { value: InquiryCategory; label: string }[]
>;

/** 유형 화면 이름(내 문의 목록·상세, 운영자 목록, 답변 알림) */
export const INQUIRY_CATEGORY_LABELS: Record<InquiryCategory, string> = Object.fromEntries(
  [...INQUIRY_CATEGORIES.customer, ...INQUIRY_CATEGORIES.owner].map((item) => [
    item.value,
    item.label,
  ]),
) as Record<InquiryCategory, string>;

/** 상태 화면 이름 */
export const INQUIRY_STATUS_LABELS: Record<InquiryStatus, string> = {
  open: '접수됨',
  answered: '답변 완료',
};

/**
 * 유형·내용·사진 경로 목록을 검사한다. 내용은 앞뒤 빈칸(줄바꿈·탭 포함)을 빼고 글자 수를 센다.
 * 사진 경로는 개수만 본다(그 계정 폴더인지·파일이 있는지는 저장 함수가 본다)
 */
export function checkInquiryInput(
  accountType: InquiryAccountType,
  input: { category: unknown; body: unknown; photoPaths: unknown },
):
  | { ok: true; data: { category: InquiryCategory; body: string; photoPaths: unknown[] } }
  | { ok: false; problem: InquiryInputProblem } {
  const allowed: readonly { value: string }[] = INQUIRY_CATEGORIES[accountType];
  const { category } = input;
  if (typeof category !== 'string' || !allowed.some((item) => item.value === category)) {
    return { ok: false, problem: 'CATEGORY' };
  }
  const body = typeof input.body === 'string' ? input.body.trim() : '';
  if (body === '') return { ok: false, problem: 'BODY_REQUIRED' };
  if (Array.from(body).length > INQUIRY_BODY_MAX) return { ok: false, problem: 'BODY_TOO_LONG' };
  const photoPaths = input.photoPaths ?? [];
  if (!Array.isArray(photoPaths)) return { ok: false, problem: 'TOO_MANY_PHOTOS' };
  if (photoPaths.length > INQUIRY_PHOTO_MAX) return { ok: false, problem: 'TOO_MANY_PHOTOS' };
  return { ok: true, data: { category: category as InquiryCategory, body, photoPaths } };
}

/** 내 문의 목록에 보여 줄 내용 앞부분. 줄바꿈은 빈칸 하나로, 길면 자르고 '…'을 붙인다 */
export function inquiryBodyPreview(body: string): string {
  const flat = body.replace(/\s+/g, ' ').trim();
  const chars = Array.from(flat);
  return chars.length > INQUIRY_PREVIEW_LENGTH
    ? `${chars.slice(0, INQUIRY_PREVIEW_LENGTH).join('')}…`
    : flat;
}
