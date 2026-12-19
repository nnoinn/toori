// 지금 전체 점검 중인지(A-117, #881). 프록시(src/proxy.ts)만 부른다. 돈이 움직이는 서버 함수는 status.ts를 쓴다.
//
// 프록시는 모든 화면보다 먼저 돌아서 점검 표를 MAINTENANCE_REFRESH_SECONDS(30초)에 한 번만 읽어 기억한다.
// 보는 순서
// 1. 비상 스위치 환경변수 MAINTENANCE_MODE. 켜져 있으면 DB를 읽지 않는다
// 2. 30초 안에 읽은 값. '점검 중'이라는 결과가 아니라 시작·끝 시각을 기억해서, 다시 읽지 않아도 제때 막고 연다
// 3. DB를 읽지 못하거나 MAINTENANCE_READ_TIMEOUT_MS 안에 대답이 없으면 마지막으로 읽은 값. 읽은 적이 없으면 평소처럼 연다(12/17 nnoinn)

import 'server-only';

import { getDb } from '@/db';
import { MAINTENANCE_READ_TIMEOUT_MS, MAINTENANCE_REFRESH_SECONDS } from '@/server/policy';

import { type FullMaintenance, fullMaintenanceOf, type OpenMaintenance } from './rules';
import { switchedMode } from './status';
import { readOpenMaintenance } from './store';

/** 이 서버가 마지막으로 읽은 점검. 읽은 적이 없거나 점검이 없었으면 null */
let lastRead: OpenMaintenance | null = null;
/** 이 시각부터 다시 읽는다 */
let nextReadAt = 0;
/** 가장 최근 읽기를 기다리는 약속. 같은 때 들어온 요청은 따로 읽지 않고 같이 기다린다 */
let waiting: Promise<void> = Promise.resolve();

function logFailure(reason: string) {
  console.error(
    '[maintenance] 프록시가 점검 상태를 읽지 못해서 마지막으로 읽은 값을 써요:',
    reason,
  );
}

async function readWindow(): Promise<void> {
  try {
    lastRead = await readOpenMaintenance(getDb());
  } catch (error) {
    logFailure(error instanceof Error ? error.name : 'unknown');
  }
}

/** 점검 표를 읽되 정해 둔 시간만 기다린다. 늦게 온 대답도 버리지 않고 다음 요청부터 쓴다 */
async function readWithTimeout(): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<void>((resolve) => {
    timer = setTimeout(() => {
      logFailure('timeout');
      resolve();
    }, MAINTENANCE_READ_TIMEOUT_MS);
  });
  await Promise.race([readWindow(), timeout]);
  clearTimeout(timer);
}

/** 지금 전체 점검 중이면 그 점검, 아니면 null('결제만 멈춤'도 null) */
export async function getFullMaintenance(now: Date): Promise<FullMaintenance | null> {
  const switched = switchedMode();
  if (switched) return switched === 'full' ? { endsAt: null, message: null } : null;
  if (now.getTime() >= nextReadAt) {
    nextReadAt = now.getTime() + MAINTENANCE_REFRESH_SECONDS * 1000;
    waiting = readWithTimeout();
  }
  await waiting;
  return fullMaintenanceOf(lastRead, now);
}
