// 서비스 점검(A-117) 규칙. DB·환경변수 없이 계산만 한다. 명세: docs/stage3-spec.md A-117, #881.
// - 점검 중인지는 저장하지 않고 시작·끝 시각으로 계산한다. 그래서 끝 시각이 되면 저절로 열린다
// - 새 홀딩은 예약한 점검 시작 HOLD_MINUTES분 전부터 막는다. 홀딩이 그만큼이라 시작 전에 결제가 끝난다

import { MAINTENANCE_MODES, type MaintenanceMode } from '@/db/schema';
import { addMinutes, formatKst, formatKstTime, kstDateKey } from '@/lib/time';
import { HOLD_MINUTES } from '@/server/policy';

/** 끝나지 않은 점검 한 줄(maintenance_windows) */
export type MaintenanceWindow = { mode: MaintenanceMode; startsAt: Date; endsAt: Date };

/** 지금 막고 있는 점검 */
export type MaintenancePause = {
  mode: MaintenanceMode;
  /** 아직 시작 전이고 새 홀딩만 막는 시간이면 true */
  upcoming: boolean;
  /** 끝 시각. 비상 스위치(MAINTENANCE_MODE)로 켰으면 알 수 없어서 null */
  endsAt: Date | null;
};

/** 비상 스위치 값을 모드로 읽는다. 앞뒤 공백과 대소문자는 봐주고, 모르는 값이면 null */
export function toMaintenanceMode(value: string): MaintenanceMode | null {
  const normalized = value.trim().toLowerCase();
  return MAINTENANCE_MODES.find((mode) => mode === normalized) ?? null;
}

/** 지금 점검 중이면 그 점검. 시작 시각부터 끝 시각 전까지다 */
export function paymentPauseOf(
  window: MaintenanceWindow | null,
  now: Date,
): MaintenancePause | null {
  if (!window || now < window.startsAt || now >= window.endsAt) return null;
  return { mode: window.mode, upcoming: false, endsAt: window.endsAt };
}

/** 지금 새 홀딩을 막아야 하면 그 점검. 시작 HOLD_MINUTES분 전부터 끝 시각 전까지다 */
export function holdPauseOf(window: MaintenanceWindow | null, now: Date): MaintenancePause | null {
  if (!window || now >= window.endsAt) return null;
  if (now < addMinutes(window.startsAt, -HOLD_MINUTES)) return null;
  return { mode: window.mode, upcoming: now < window.startsAt, endsAt: window.endsAt };
}

/** 막힌 버튼을 눌렀을 때 문구. 예: "결제 점검 중이에요. 04:00 뒤에 다시 시도해 주세요." 끝나는 날이 다르면 날짜도 붙인다 */
export function maintenanceMessage(pause: MaintenancePause, now: Date): string {
  const name = pause.mode === 'full' ? '서비스 점검' : '결제 점검';
  const state = pause.upcoming ? `곧 ${name}을 시작해요.` : `${name} 중이에요.`;
  return `${state} ${retryLabel(pause.endsAt, now)} 뒤에 다시 시도해 주세요.`;
}

function retryLabel(endsAt: Date | null, now: Date): string {
  if (!endsAt) return '잠시';
  return kstDateKey(endsAt) === kstDateKey(now) ? formatKstTime(endsAt) : formatKst(endsAt);
}
