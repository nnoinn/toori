// 운영자 [서비스 점검](A-117, #881)의 입력 검사와 상태. DB 없이 계산만 한다. 명세: docs/stage3-spec.md A-117.

import { z } from 'zod';

import type { MaintenanceMode } from '@/db/schema';
import { addHours, formatKstDateTime } from '@/lib/time';
import { MAINTENANCE_MAX_HOURS, MAINTENANCE_MESSAGE_MAX } from '@/server/policy/maintenance';

import type { MaintenanceAdminErrorCode } from './admin-errors';
import { MAINTENANCE_MODE_LABELS } from './admin-labels';
import { toMaintenanceMode } from './rules';

type Checked<T> = { ok: true; data: T } | { ok: false; code: MaintenanceAdminErrorCode };

export type NewMaintenance = {
  mode: MaintenanceMode;
  startsAt: Date;
  endsAt: Date;
  /** 비우면 null이고, 손님에게 기본 문구를 보여 준다 */
  message: string | null;
};

const isoSchema = z.iso.datetime({ offset: true });

function toDate(value: unknown): Date | null {
  const parsed = isoSchema.safeParse(value);
  return parsed.success ? new Date(parsed.data) : null;
}

/** 끝 시각이 지금과 시작보다 뒤이고, 점검이 MAINTENANCE_MAX_HOURS시간을 넘지 않는지 */
function checkEnd(startsAt: Date, value: unknown, now: Date): Checked<Date> {
  const endsAt = toDate(value);
  if (!endsAt) return { ok: false, code: 'END_INVALID' };
  if (endsAt <= now) return { ok: false, code: 'END_PAST' };
  if (endsAt <= startsAt) return { ok: false, code: 'END_BEFORE_START' };
  if (endsAt > addHours(startsAt, MAINTENANCE_MAX_HOURS)) return { ok: false, code: 'TOO_LONG' };
  return { ok: true, data: endsAt };
}

/** 새 점검 입력. startsAt이 null이면 [지금 시작]이라 시작이 now다. 시각은 시간대가 붙은 ISO 글자로 받는다 */
export function checkNewMaintenance(input: unknown, now: Date): Checked<NewMaintenance> {
  const raw = (input ?? {}) as Record<string, unknown>;
  const mode = typeof raw.mode === 'string' ? toMaintenanceMode(raw.mode) : null;
  if (!mode) return { ok: false, code: 'MODE_INVALID' };
  const startsAt = raw.startsAt === null ? now : toDate(raw.startsAt);
  if (!startsAt) return { ok: false, code: 'START_INVALID' };
  if (startsAt < now) return { ok: false, code: 'START_PAST' };
  const end = checkEnd(startsAt, raw.endsAt, now);
  if (!end.ok) return end;
  const message = typeof raw.message === 'string' ? raw.message.trim() : '';
  if (Array.from(message).length > MAINTENANCE_MESSAGE_MAX) {
    return { ok: false, code: 'MESSAGE_TOO_LONG' };
  }
  return { ok: true, data: { mode, startsAt, endsAt: end.data, message: message || null } };
}

/** [끝 시각 바꾸기] 입력. 늘리거나 줄일 수 있고, 지금 끝내려면 [지금 끝내기]를 쓴다 */
export function checkNewEnd(
  window: { startsAt: Date; endsAt: Date },
  value: unknown,
  now: Date,
): Checked<Date> {
  const end = checkEnd(window.startsAt, value, now);
  if (end.ok && end.data.getTime() === window.endsAt.getTime()) {
    return { ok: false, code: 'END_SAME' };
  }
  return end;
}

/**
 * 점검 한 줄의 상태. 저장하지 않고 계산한다.
 * scheduled: 예약됨, running: 점검 중, finished: 끝 시각이 되어 끝남, stopped: 운영자가 일찍 끝냄, cancelled: 시작 전에 취소함
 */
export type MaintenanceState = 'scheduled' | 'running' | 'finished' | 'stopped' | 'cancelled';

export type MaintenanceRowTimes = {
  startsAt: Date;
  endsAt: Date;
  /** 운영자가 끝냈거나, 끝 시각이 지난 뒤 다음 점검을 만들 때 채운 시각 */
  endedAt: Date | null;
  /** 끝낸 운영자. 저절로 끝났으면 null */
  endedBy: string | null;
};

export function maintenanceState(row: MaintenanceRowTimes, now: Date): MaintenanceState {
  if (row.endedAt && row.endedBy) return row.endedAt < row.startsAt ? 'cancelled' : 'stopped';
  if (row.endedAt || row.endsAt <= now) return 'finished';
  return row.startsAt <= now ? 'running' : 'scheduled';
}

/** 처리 기록 메모. 예: "전체 점검, 2026-12-20 02:00 ~ 2026-12-20 04:00" */
export function maintenanceMemo(window: {
  mode: MaintenanceMode;
  startsAt: Date;
  endsAt: Date;
}): string {
  return `${MAINTENANCE_MODE_LABELS[window.mode]}, ${formatKstDateTime(window.startsAt)} ~ ${formatKstDateTime(window.endsAt)}`;
}
