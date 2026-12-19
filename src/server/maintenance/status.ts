// 지금 서비스 점검 상태(A-117, #881). 돈이 움직이는 서버 함수가 저장하기 전에 부른다.
//
// 보는 순서
// 1. 비상 스위치 환경변수 MAINTENANCE_MODE(payments_only·full). 켜져 있으면 DB를 읽지 않는다(DB가 멈췄을 때도 켤 수 있게)
// 2. DB의 끝나지 않은 점검. 누를 때마다 새로 읽어서 [지금 시작]이 바로 먹힌다
// 3. DB를 읽지 못하면 이 서버가 마지막으로 읽은 값. 읽은 적이 없으면 평소처럼 연다(12/17 nnoinn)
// 마지막으로 읽은 값은 '점검 중'이라는 결과가 아니라 시작·끝 시각이라, DB를 못 읽는 동안에도 끝 시각이 되면 저절로 열린다

import 'server-only';

import { getDb } from '@/db';
import type { MaintenanceMode } from '@/db/schema';
import type { ResultError } from '@/lib/result';

import {
  holdPauseOf,
  maintenanceMessage,
  type MaintenancePause,
  type MaintenanceWindow,
  paymentPauseOf,
  toMaintenanceMode,
} from './rules';
import { readOpenMaintenance } from './store';

/** 점검 때문에 막혔을 때의 실패 코드. 화면은 문구를 그대로 보여 준다 */
export const MAINTENANCE_ERROR_CODE = 'MAINTENANCE';

/** 이 서버가 마지막으로 읽은 점검. 읽은 적이 없거나 점검이 없었으면 null */
let lastRead: MaintenanceWindow | null = null;

async function readWindow(): Promise<MaintenanceWindow | null> {
  try {
    lastRead = await readOpenMaintenance(getDb());
  } catch (error) {
    console.error(
      '[maintenance] 점검 상태를 읽지 못해서 마지막으로 읽은 값을 써요:',
      error instanceof Error ? error.name : 'unknown',
    );
  }
  return lastRead;
}

/** 비상 스위치. 비어 있거나 모르는 값이면 null. 프록시(full-status.ts)도 DB보다 먼저 본다 */
export function switchedMode(): MaintenanceMode | null {
  const value = process.env.MAINTENANCE_MODE;
  if (!value?.trim()) return null;
  const mode = toMaintenanceMode(value);
  if (!mode) {
    console.error('[maintenance] MAINTENANCE_MODE는 payments_only나 full만 쓸 수 있어서 무시해요');
  }
  return mode;
}

/** 비상 스위치로 켠 점검. 끝 시각은 알 수 없다. 꺼져 있으면 null */
export function switchedPause(): MaintenancePause | null {
  const mode = switchedMode();
  return mode && { mode, upcoming: false, endsAt: null };
}

async function currentPause(
  pauseOf: (window: MaintenanceWindow | null, now: Date) => MaintenancePause | null,
  now: Date,
): Promise<MaintenancePause | null> {
  return switchedPause() ?? pauseOf(await readWindow(), now);
}

/**
 * 지금 점검 중이면 그 점검, 아니면 null. '결제만 멈춤'과 '전체 점검' 모두 돈이 움직이는 일을 막는다.
 * 결제 시작, 환불이 따르는 취소·무효, 옵션 환불, 운영자 [다시 시도]가 저장하기 전에 부른다.
 * 이미 결제한 건의 확인(confirmPayment)과 PG 웹훅은 부르지 않는다(점검 중에도 받는다)
 */
export function getPaymentPause(now: Date): Promise<MaintenancePause | null> {
  return currentPause(paymentPauseOf, now);
}

/** 새 홀딩([예약하기])을 막아야 하면 그 점검, 아니면 null. 예약한 점검은 시작 10분 전부터 막는다 */
export function getHoldPause(now: Date): Promise<MaintenancePause | null> {
  return currentPause(holdPauseOf, now);
}

/** 점검 때문에 막았다는 실패 결과 */
export function maintenanceFail(
  pause: MaintenancePause,
  now: Date,
): { ok: false; error: ResultError } {
  return {
    ok: false,
    error: { code: MAINTENANCE_ERROR_CODE, message: maintenanceMessage(pause, now) },
  };
}
