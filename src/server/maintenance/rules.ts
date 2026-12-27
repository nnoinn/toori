// 서비스 점검(A-117) 규칙. DB·환경변수 없이 계산만 한다. 명세: docs/stage3-spec.md A-117, #881.
// - 점검 중인지는 저장하지 않고 시작·끝 시각으로 계산한다. 그래서 끝 시각이 되면 저절로 열린다
// - 새 홀딩은 예약한 점검 시작 HOLD_MINUTES분 전부터 막는다. 홀딩이 그만큼이라 시작 전에 결제가 끝난다

import { MAINTENANCE_MODES, type MaintenanceMode } from '@/db/schema';
import {
  addHours,
  addMinutes,
  formatEndTime,
  formatKst,
  formatKstTime,
  kstDateKey,
  msUntil,
} from '@/lib/time';
import { HOLD_MINUTES, MAINTENANCE_NOTICE_HOURS, MAINTENANCE_RETRY_SECONDS } from '@/server/policy';

/** 끝나지 않은 점검 한 줄(maintenance_windows) */
export type MaintenanceWindow = { mode: MaintenanceMode; startsAt: Date; endsAt: Date };

/** DB에서 읽은 점검 한 줄. message는 운영자가 쓴 안내 문구이고, 없으면 null이라 기본 문구를 보여 준다 */
export type OpenMaintenance = MaintenanceWindow & { message: string | null };

/** 지금 막고 있는 점검 */
export type MaintenancePause = {
  mode: MaintenanceMode;
  /** 아직 시작 전이고 새 홀딩만 막는 시간이면 true */
  upcoming: boolean;
  /** 끝 시각. 비상 스위치(MAINTENANCE_MODE)로 켰으면 알 수 없어서 null */
  endsAt: Date | null;
};

/** 지금 하고 있는 전체 점검. 손님·원장님 화면 대신 안내를 보여 준다 */
export type FullMaintenance = {
  /** 끝 시각. 비상 스위치(MAINTENANCE_MODE)로 켰으면 알 수 없어서 null */
  endsAt: Date | null;
  message: string | null;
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

/** 지금 전체 점검 중이면 그 점검. '결제만 멈춤'이면 화면은 그대로 열려 있어서 null이다 */
export function fullMaintenanceOf(
  window: OpenMaintenance | null,
  now: Date,
): FullMaintenance | null {
  if (!window || paymentPauseOf(window, now)?.mode !== 'full') return null;
  return { endsAt: window.endsAt, message: window.message };
}

/** 안내 화면에서 언제 여는지 알리는 문구. 예: "04:00에 다시 열어요". 끝나는 날이 다르면 날짜도 붙인다 */
export function reopenMessage(endsAt: Date | null, now: Date): string {
  return endsAt ? `${retryLabel(endsAt, now)}에 다시 열어요` : '잠시 뒤 다시 열어요';
}

/** 다시 시도할 때까지 남은 시간(초, Retry-After). 끝 시각보다 일찍 오지 않게 올리고, 끝 시각을 모르면 정해 둔 시간이다 */
export function retryAfterSeconds(endsAt: Date | null, now: Date): number {
  if (!endsAt) return MAINTENANCE_RETRY_SECONDS;
  return Math.max(1, Math.ceil(msUntil(endsAt, now) / 1000));
}

/** 막힌 버튼을 눌렀을 때 문구. 예: "결제 점검 중이에요. 04:00 뒤에 다시 시도해 주세요." 끝나는 날이 다르면 날짜도 붙인다 */
export function maintenanceMessage(pause: MaintenancePause, now: Date): string {
  return `${pauseState(pause)}. ${retryLabel(pause.endsAt, now)} 뒤에 다시 시도해 주세요.`;
}

/** 막힌 버튼 자리와 점검 중 배너에 보일 짧은 문구. 예: "결제 점검 중이에요 · 04:00까지". 비상 스위치면 끝 시각을 몰라서 앞부분만이다 */
export function pauseLabel(pause: MaintenancePause, now: Date): string {
  const state = pauseState(pause);
  return pause.endsAt ? `${state} · ${retryLabel(pause.endsAt, now)}까지` : state;
}

/**
 * 손님·원장님 화면 위 점검 배너 문구. 보일 것이 없으면 null.
 * 예약한 점검은 시작 MAINTENANCE_NOTICE_HOURS시간 전부터 "12/20(일) 02:00~04:00 서비스 점검이 있어요", 하는 동안은 pauseLabel과 같다
 */
export function maintenanceBannerText(window: MaintenanceWindow | null, now: Date): string | null {
  if (!window) return null;
  const pause = paymentPauseOf(window, now);
  if (pause) return pauseLabel(pause, now);
  const { mode, startsAt, endsAt } = window;
  if (now >= startsAt || now < addHours(startsAt, -MAINTENANCE_NOTICE_HOURS)) return null;
  return `${formatKst(startsAt)}~${formatEndTime(startsAt, endsAt)} ${maintenanceName(mode)}이 있어요`;
}

/**
 * 열어 둔 화면이 다음에 새로 읽을 시각(#1053). 더 바뀔 것이 없으면 null.
 * 새 홀딩을 막기 시작하는 때(시작 HOLD_MINUTES분 전), 점검 시작, 끝이다.
 * 전체 점검은 시작 때 읽지 않는다. 읽으면 보던 화면이 점검 안내로 바뀌어 적던 글이 사라진다. 끝날 때까지 그대로 두면 이어서 저장할 수 있다
 */
export function nextScreenChange(window: MaintenanceWindow, now: Date): Date | null {
  const { mode, startsAt, endsAt } = window;
  const holdPausedAt = addMinutes(startsAt, -HOLD_MINUTES);
  const changes = mode === 'full' ? [holdPausedAt, endsAt] : [holdPausedAt, startsAt, endsAt];
  return changes.find((at) => now < at) ?? null;
}

function maintenanceName(mode: MaintenanceMode): string {
  return mode === 'full' ? '서비스 점검' : '결제 점검';
}

function pauseState({ mode, upcoming }: MaintenancePause): string {
  const name = maintenanceName(mode);
  return upcoming ? `곧 ${name}을 시작해요` : `${name} 중이에요`;
}

function retryLabel(endsAt: Date | null, now: Date): string {
  if (!endsAt) return '잠시';
  return kstDateKey(endsAt) === kstDateKey(now) ? formatKstTime(endsAt) : formatKst(endsAt);
}
