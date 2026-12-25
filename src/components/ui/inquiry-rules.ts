// 문의하기 공통 부품(쓰기 창·내 문의 목록·상세)의 규칙과 문구 (C-109 고객·S-413 원장님, 연결 31 #719).
// 고객·원장님 화면이 같이 쓴다. 고를 수 있는 유형은 화면이 넘긴다(고객 INQUIRY_CATEGORIES.customer, 원장님 .owner).
// 숫자는 정책값(INQUIRY_BODY_MAX·INQUIRY_PHOTO_MAX)에서, 서비스 이름은 SITE_NAME에서 가져온다.
// 화면 없이 테스트할 수 있게 순수 함수로 둔다. 브라우저 코드도 가져오는 파일이라 DB 코드는 타입만 가져온다(#689).

import type { InquiryCategory, InquiryStatus } from '@/db/schema/feedback';
import { SITE_NAME } from '@/lib/site';
import { formatKst } from '@/lib/time';
import type { InquiryReservation } from '@/server/inquiries';
import { INQUIRY_ERRORS } from '@/server/inquiries/errors';
import { INQUIRY_BODY_MAX, INQUIRY_PHOTO_MAX } from '@/server/policy/inquiries';

/** 쓰기 창이 보여 줄 유형 하나. 예: INQUIRY_CATEGORIES.customer의 한 줄 */
export type InquiryCategoryOption = { readonly value: InquiryCategory; readonly label: string };

/** 상태 배지 모양: 답변을 기다리면 회색, 답변이 오면 연한 초록(#587 상태 배지 색) */
export const INQUIRY_STATUS_BADGE: Record<InquiryStatus, 'muted' | 'soft'> = {
  open: 'muted',
  answered: 'soft',
};

/** [보내기]를 눌렀을 때 창이 먼저 막는 것. 문구는 INQUIRY_INPUT_MESSAGES(서버와 같은 문구) */
export type InquiryFormProblem = 'CATEGORY' | 'BODY_REQUIRED' | 'BODY_TOO_LONG';

/**
 * [보내기]를 눌렀을 때 서버에 묻기 전에 볼 것. 서버(checkInquiryInput)와 같은 기준이다:
 * 유형을 고르지 않았거나 넘겨받은 목록에 없으면 CATEGORY, 내용이 빈칸(공백·줄바꿈만 있는 것 포함)이면 BODY_REQUIRED,
 * 앞뒤 빈칸을 뺀 글자 수가 상한을 넘으면 BODY_TOO_LONG, 괜찮으면 null
 */
export function inquiryFormProblem(input: {
  categories: readonly InquiryCategoryOption[];
  category: string | null;
  body: string;
}): InquiryFormProblem | null {
  const { categories, category } = input;
  if (!category || !categories.some((item) => item.value === category)) return 'CATEGORY';
  const body = input.body.trim();
  if (body === '') return 'BODY_REQUIRED';
  if (Array.from(body).length > INQUIRY_BODY_MAX) return 'BODY_TOO_LONG';
  return null;
}

/** 입력이 상한에서 멈췄는지. 닿았을 때만 상한 안내를 보여 준다(입력 칸 maxLength와 같은 길이, #360) */
export function reachedInquiryBodyLimit(body: string): boolean {
  return body.length >= INQUIRY_BODY_MAX;
}

/**
 * 새로 고른 사진 중 올릴 것. 이미 붙였거나 올리는 중인 사진과 합쳐 상한(INQUIRY_PHOTO_MAX)까지만 받고,
 * 넘쳐서 뺀 장수를 알려 준다(넘치면 "사진은 3장까지 올릴 수 있어요")
 */
export function inquiryPhotoPick<T>(
  picked: readonly T[],
  current: number,
): { take: T[]; overflow: number } {
  const room = Math.max(0, INQUIRY_PHOTO_MAX - current);
  return { take: picked.slice(0, room), overflow: Math.max(0, picked.length - room) };
}

/** 문의 사진의 크기 기준(px). 캡처 속 글자를 운영자가 읽을 수 있어야 한다(#1054) */
const INQUIRY_PHOTO_SIZE = {
  /** 보통 사진은 긴 변을 여기까지 줄인다(샵 사진과 같다) */
  longSide: 1600,
  /** 세로로 긴 캡처는 짧은 변이 이보다 작아지지 않게 덜 줄인다 */
  shortSide: 800,
  /** 덜 줄여도 넘지 않는 크기. 아이폰 브라우저가 그릴 수 있는 넓이(약 1,677만)와 올릴 수 있는 파일 크기보다 작게 둔다 */
  maxPixels: 10_000_000,
  maxSide: 16_000,
} as const;

/** 문의 사진을 줄일 크기. 비율은 그대로고 키우지 않는다. 예: 4000×3000 → 1600×1200, 1080×14000 캡처 → 800×10370 */
export function fitInquiryPhoto(width: number, height: number): { width: number; height: number } {
  const { longSide, shortSide, maxPixels, maxSide } = INQUIRY_PHOTO_SIZE;
  const long = Math.max(width, height);
  const readable = Math.min(
    shortSide / Math.min(width, height),
    Math.sqrt(maxPixels / (width * height)),
    maxSide / long,
  );
  const scale = Math.min(1, Math.max(longSide / long, readable));
  return { width: Math.round(width * scale), height: Math.round(height * scale) };
}

export type InquiryFailureStep =
  | { kind: 'login' }
  | { kind: 'join' }
  /** 관련 예약을 찾을 수 없음: 예약을 떼고 안내한다. 다시 누르면 예약 없이 보낸다 */
  | { kind: 'reservation'; message: string }
  /** 올린 사진 경로가 틀림: 사진을 비우고 안내한다. 다시 올려야 한다 */
  | { kind: 'photos'; message: string }
  | { kind: 'message'; message: string };

/**
 * [보내기] 실패 뒤 할 일. 로그인이 풀렸거나(UNAUTHENTICATED) 운영자 모드면(WRONG_MODE) 로그인으로,
 * 그 계정이 없으면(NO_CUSTOMER_ACCOUNT·NO_OWNER_ACCOUNT) 가입으로 보내고 쓰기 창으로 돌아온다(신고하기와 같다).
 * 그 밖에는 서버가 준 말을 띄운다(쓰는 동안 다른 탭에서 계정을 바꿨으면 ACCOUNT_CHANGED의 "계정이 바뀌었어요…", 없으면 SAVE_FAILED 문구)
 */
export function inquiryFailureStep(code: string, message: string): InquiryFailureStep {
  switch (code) {
    case 'UNAUTHENTICATED':
    case 'WRONG_MODE':
      return { kind: 'login' };
    case 'NO_CUSTOMER_ACCOUNT':
    case 'NO_OWNER_ACCOUNT':
      return { kind: 'join' };
    case 'RESERVATION_NOT_FOUND':
      return { kind: 'reservation', message: message || INQUIRY_ERRORS.RESERVATION_NOT_FOUND };
    case 'INVALID_PATH':
      return { kind: 'photos', message: message || INQUIRY_ERRORS.INVALID_PATH };
    default:
      return { kind: 'message', message: message || INQUIRY_ERRORS.SAVE_FAILED };
  }
}

/**
 * [보내기] 버튼 글자. 보냈으면(상세로 넘어가는 중) "보냈어요", 보내는 중이면 "보내는 중…",
 * 사진을 올리는 중이면 "사진 올리는 중…", 아니면 "보내기"
 */
export function inquirySubmitLabel(state: {
  sent: boolean;
  sending: boolean;
  uploading: boolean;
}): string {
  if (state.sent) return INQUIRY_SENT_LABEL;
  if (state.sending) return '보내는 중…';
  if (state.uploading) return '사진 올리는 중…';
  return '보내기';
}

/** 관련 예약 한 줄. 예: "투리 헤어 · 12/5(금) 15:00 · 커트" */
export function inquiryReservationText(
  reservation: Pick<InquiryReservation, 'shopName' | 'startAt' | 'menuName'>,
): string {
  return `${reservation.shopName} · ${formatKst(new Date(reservation.startAt))} · ${reservation.menuName}`;
}

/** 관련 예약을 붙일 수 없을 때(없는 예약·남의 예약) 쓰기 창 위의 안내. message는 서버 문구 */
export function inquiryReservationMissingText(message: string): string {
  return `${message}. 예약 없이 보낼 수 있어요.`;
}

export function inquirySentText(createdAt: Date): string {
  return `${formatKst(new Date(createdAt))}에 보냈어요`;
}

export function inquiryAnsweredText(answeredAt: Date): string {
  return `${formatKst(new Date(answeredAt))}에 답변했어요`;
}

export const INQUIRY_INTRO =
  '궁금한 점이나 불편한 점을 보내 주세요. 답변이 오면 알림으로 알려 드려요.';
export const INQUIRY_CATEGORY_LEGEND = '어떤 문의인가요?';
/** 내용 칸 안의 안내(placeholder). 글자 수는 보여 주지 않는다(#360) */
export const INQUIRY_BODY_PLACEHOLDER = '어떤 점이 궁금하거나 불편했는지 적어 주세요';
export const INQUIRY_PRIVACY_NOTE = '전화번호 같은 개인정보는 적지 않아도 돼요.';
export const INQUIRY_PHOTO_HINT = `오류 화면을 캡처해 올리면 더 빨리 확인할 수 있어요(${INQUIRY_PHOTO_MAX}장까지).`;
/** 사진을 열 수 없을 때(깨진 파일 등). 사업자등록증 올리기와 같은 문구 */
export const INQUIRY_PHOTO_OPEN_FAILED = '사진을 열 수 없어요. 다른 파일을 골라 주세요';
/** 사진을 올리다 알 수 없는 오류가 났을 때 */
export const INQUIRY_PHOTO_UPLOAD_FAILED = '사진을 올리지 못했어요. 다시 시도해 주세요';

export const INQUIRY_EMPTY_TITLE = '보낸 문의가 없어요';
export const INQUIRY_EMPTY_DESCRIPTION = '궁금한 점이나 불편한 점이 있으면 문의를 보내 주세요.';
export const INQUIRY_ANSWER_TITLE = `${SITE_NAME} 답변`;
export const INQUIRY_WAITING_TEXT = '답변을 기다리고 있어요. 답변이 오면 알림으로 알려 드려요.';
export const INQUIRY_FOLLOW_UP = '더 알려 주실 내용이나 궁금한 점은 새 문의로 보내 주세요.';

/** 보낸 뒤 상세로 넘어가는 동안의 [보내기] 글자 */
export const INQUIRY_SENT_LABEL = '보냈어요';
/** 보낸 뒤 이만큼(밀리초) 지나도 상세로 넘어가지 않으면 보낸 문의 링크를 보여 준다(#752 리뷰) */
export const INQUIRY_SENT_SLOW_MS = 3000;
export const INQUIRY_SENT_SLOW_TEXT = '문의를 보냈어요.';
export const INQUIRY_SENT_LINK = '보낸 문의 보기';
