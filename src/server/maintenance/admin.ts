'use server';

// 운영자 [서비스 점검] (A-117, #881). 운영자 화면 /admin/maintenance에서 부른다. 운영자만(requireAdmin).
// 예약·[지금 시작], [지금 끝내기]·[예약 취소], [끝 시각 바꾸기]. 저장과 운영자 처리 기록을 한 트랜잭션으로 한다.
// 바꾸면 돈이 움직이는 함수는 바로, 화면과 API(프록시)는 30초 안에 따른다(MAINTENANCE_REFRESH_SECONDS).
// 비상 스위치(MAINTENANCE_MODE)로 켠 점검은 여기서 끝낼 수 없다(Vercel에서 값을 비우고 다시 배포한다)

import { z } from 'zod';

import { getDb } from '@/db';
import { getRequestNow } from '@/lib/request-time';
import { formatKstDateTime } from '@/lib/time';
import { recordAdminAction } from '@/server/admin/action-store';
import { requireAdmin } from '@/server/auth';
import { syncAnswerDeadlines } from '@/server/refunds/answer-deadlines';

import { maintenanceAdminFail, type MaintenanceAdminResult } from './admin-errors';
import { checkNewEnd, checkNewMaintenance, maintenanceMemo } from './admin-rules';
import {
  closeMaintenance,
  insertMaintenance,
  lockOpenMaintenance,
  updateMaintenanceEnd,
} from './admin-store';

const idSchema = z.uuid();

/** 점검을 예약한다. startsAt이 null이면 [지금 시작]이다. 시각은 시간대가 붙은 ISO 글자로 받는다 */
export async function createMaintenance(input: {
  mode: string;
  startsAt: string | null;
  endsAt: string | null;
  message: string;
}): Promise<MaintenanceAdminResult<{ maintenanceId: string }>> {
  const auth = await requireAdmin();
  if (!auth.ok) return auth;
  const now = await getRequestNow();
  const checked = checkNewMaintenance(input, now);
  if (!checked.ok) return maintenanceAdminFail(checked.code);

  const maintenanceId = await getDb().transaction(async (tx) => {
    const id = await insertMaintenance(tx, { ...checked.data, createdBy: auth.data.userId, now });
    if (!id) return null;
    await recordAdminAction(tx, {
      adminId: auth.data.userId,
      action: input.startsAt === null ? 'maintenance.start' : 'maintenance.schedule',
      targetType: 'maintenance',
      targetId: id,
      memo: maintenanceMemo(checked.data),
    });
    return id;
  });
  if (!maintenanceId) return maintenanceAdminFail('ALREADY_OPEN');
  await syncDeadlines();
  return { ok: true, data: { maintenanceId } };
}

/** 하고 있는 점검은 지금 끝내고, 아직 시작 전이면 예약을 취소한다 */
export async function endMaintenance(input: {
  maintenanceId: string;
}): Promise<MaintenanceAdminResult<{ maintenanceId: string }>> {
  const auth = await requireAdmin();
  if (!auth.ok) return auth;
  const id = idSchema.safeParse(input?.maintenanceId);
  if (!id.success) return maintenanceAdminFail('NOT_OPEN');
  const now = await getRequestNow();

  const ended = await getDb().transaction(async (tx) => {
    const window = await lockOpenMaintenance(tx, id.data, now);
    if (!window) return false;
    await closeMaintenance(tx, { id: id.data, endedBy: auth.data.userId, now });
    await recordAdminAction(tx, {
      adminId: auth.data.userId,
      action: now < window.startsAt ? 'maintenance.cancel' : 'maintenance.end',
      targetType: 'maintenance',
      targetId: id.data,
      memo: maintenanceMemo(window),
    });
    return true;
  });
  if (!ended) return maintenanceAdminFail('NOT_OPEN');
  await syncDeadlines();
  return { ok: true, data: { maintenanceId: id.data } };
}

/** 예약했거나 하고 있는 점검의 끝 시각을 바꾼다(늘리기·줄이기) */
export async function changeMaintenanceEnd(input: {
  maintenanceId: string;
  endsAt: string | null;
}): Promise<MaintenanceAdminResult<{ maintenanceId: string }>> {
  const auth = await requireAdmin();
  if (!auth.ok) return auth;
  const id = idSchema.safeParse(input?.maintenanceId);
  if (!id.success) return maintenanceAdminFail('NOT_OPEN');
  const now = await getRequestNow();

  const changed = await getDb().transaction(
    async (tx): Promise<MaintenanceAdminResult<{ maintenanceId: string }>> => {
      const window = await lockOpenMaintenance(tx, id.data, now);
      if (!window) return maintenanceAdminFail('NOT_OPEN');
      const end = checkNewEnd(window, input.endsAt, now);
      if (!end.ok) return maintenanceAdminFail(end.code);
      await updateMaintenanceEnd(tx, { id: id.data, endsAt: end.data, now });
      await recordAdminAction(tx, {
        adminId: auth.data.userId,
        action: 'maintenance.change_end',
        targetType: 'maintenance',
        targetId: id.data,
        memo: `${formatKstDateTime(window.endsAt)} → ${formatKstDateTime(end.data)}`,
      });
      return { ok: true, data: { maintenanceId: id.data } };
    },
  );
  if (changed.ok) await syncDeadlines();
  return changed;
}

/**
 * 점검이 바뀌었으니 답을 기다리는 요청의 답 기한을 다시 맞춘다(12/23 nnoinn).
 * 점검을 켜고 끄는 일이 먼저라서 실패해도 던지지 않는다. 5분마다 도는 작업이 기한이 지난 것을 정리하기 전에 다시 맞춘다
 */
async function syncDeadlines(): Promise<void> {
  try {
    await syncAnswerDeadlines(getDb());
  } catch (error) {
    console.error(
      '[maintenance] 답 기한 맞추기 실패:',
      error instanceof Error ? error.name : 'unknown',
    );
  }
}
