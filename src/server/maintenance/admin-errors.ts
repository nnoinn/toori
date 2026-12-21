// 운영자 [서비스 점검](A-117)의 실패 코드와 화면 문구. 화면은 error.message를 그대로 보여준다.

import type { ResultError } from '@/lib/result';
import { MAINTENANCE_MAX_HOURS, MAINTENANCE_MESSAGE_MAX } from '@/server/policy/maintenance';

export const MAINTENANCE_ADMIN_ERRORS = {
  MODE_INVALID: '점검 종류를 골라 주세요',
  START_INVALID: '시작 시각을 골라 주세요',
  START_PAST: '시작 시각이 지났어요. 바로 켜려면 [지금 시작]을 눌러 주세요',
  END_INVALID: '끝 시각을 골라 주세요',
  END_PAST: '끝 시각이 지났어요. 지금보다 뒤로 골라 주세요',
  END_BEFORE_START: '끝 시각은 시작 시각보다 뒤여야 해요',
  END_SAME: '지금 끝 시각과 같아요',
  TOO_LONG: `점검은 한 번에 ${MAINTENANCE_MAX_HOURS}시간까지 할 수 있어요`,
  MESSAGE_TOO_LONG: `안내 문구는 ${MAINTENANCE_MESSAGE_MAX}자까지 쓸 수 있어요`,
  /** 끝나지 않은 점검은 하나만. 다른 운영자가 먼저 예약했을 때도 나온다 */
  ALREADY_OPEN: '이미 예약했거나 하고 있는 점검이 있어요. 화면을 새로 고쳐 주세요',
  /** 없는 점검, 끝 시각이 지난 점검, 다른 운영자가 먼저 끝낸 점검 */
  NOT_OPEN: '이미 끝난 점검이에요. 화면을 새로 고쳐 주세요',
} as const;

export type MaintenanceAdminErrorCode = keyof typeof MAINTENANCE_ADMIN_ERRORS;

export type MaintenanceAdminResult<T> = { ok: true; data: T } | { ok: false; error: ResultError };

export function maintenanceAdminFail(code: MaintenanceAdminErrorCode): {
  ok: false;
  error: ResultError;
} {
  return { ok: false, error: { code, message: MAINTENANCE_ADMIN_ERRORS[code] } };
}
