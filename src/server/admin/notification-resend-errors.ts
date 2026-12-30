// 운영자 알림 다시 보내기(#373 ⑤)의 실패 코드와 화면 문구. 화면은 error.message를 그대로 보여준다.
// 화면과 서버 어디서나 가져올 수 있다.

import type { ResultError } from '@/lib/result';
import { ADMIN_REASON_LIMIT } from '@/server/policy/admin';
import { PUSH_QUIET_HOURS, PUSH_SENDING_MINUTES } from '@/server/policy/notifications';

export const NOTIFICATION_RESEND_ERRORS = {
  /** 사유가 빈칸(공백만 포함) */
  REASON_REQUIRED: '사유를 적어 주세요',
  /** 사유가 상한을 넘음(화면은 그 전에 입력을 멈춘다) */
  REASON_TOO_LONG: `사유는 ${ADMIN_REASON_LIMIT.toLocaleString('ko-KR')}자까지 쓸 수 있어요`,
  /** 없는 알림(알림함 기간이 지나 지워졌을 수 있다) */
  NOTIFICATION_NOT_FOUND: '알림을 찾을 수 없어요. 화면을 새로 고쳐 주세요',
  /** 이미 보낸 알림(다른 운영자가 먼저 다시 보냈거나 처음부터 보냈음) */
  ALREADY_SENT: '이미 보낸 알림이에요. 화면을 새로 고쳐 주세요',
  /** 처음 보내는 중이거나 다른 운영자가 먼저 눌러 보내는 중(#1023 서-12) */
  SENDING_NOW: `지금 보내고 있는 알림이에요. ${PUSH_SENDING_MINUTES}분 뒤에도 "보내지 못함"에 있으면 다시 보내 주세요`,
  /** 예약 리마인드인데 다음 리마인드 때나 예약 시작이 지남(#1023 서-10) */
  TOO_LATE: '예약 리마인드는 때가 지나면 다시 보내지 않아요. 알림함에는 남아 있어요',
  /** 광고성 알림은 밤 9시~아침 8시(한국 시간)에 보내지 않는다(정보통신망법 50조, NOTI-29) */
  QUIET_HOURS: `광고성 알림은 밤 ${PUSH_QUIET_HOURS.start - 12}시~아침 ${PUSH_QUIET_HOURS.end}시에 다시 보낼 수 없어요. 아침 ${PUSH_QUIET_HOURS.end}시 뒤에 다시 보내 주세요`,
  /** 받는 계정에 푸시 알림을 켠 기기가 아직 없음 */
  NO_DEVICE: '이 계정은 아직 푸시 알림을 켠 기기가 없어요. 알림함에는 남아 있어요',
} as const;

export type NotificationResendErrorCode = keyof typeof NOTIFICATION_RESEND_ERRORS;

export type NotificationResendResult<T> = { ok: true; data: T } | { ok: false; error: ResultError };

export function notificationResendFail(code: NotificationResendErrorCode): {
  ok: false;
  error: ResultError;
} {
  return { ok: false, error: { code, message: NOTIFICATION_RESEND_ERRORS[code] } };
}
