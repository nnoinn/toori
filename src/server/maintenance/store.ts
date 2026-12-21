// 서비스 점검(A-117) DB 읽기. 서버에서만 부른다.

import 'server-only';

import { isNull } from 'drizzle-orm';

import type { getDb } from '@/db';
import { maintenanceWindows } from '@/db/schema';

import { type OpenMaintenance, toMaintenanceMode } from './rules';

/** 끝나지 않은 점검(예약·진행 중). 하나뿐이다(maintenance_windows_open_unique). 끝 시각이 지난 줄도 나오므로 점검 중인지는 rules.ts로 계산한다 */
export async function readOpenMaintenance(
  db: Pick<ReturnType<typeof getDb>, 'select'>,
): Promise<OpenMaintenance | null> {
  const [row] = await db
    .select({
      mode: maintenanceWindows.mode,
      startsAt: maintenanceWindows.startsAt,
      endsAt: maintenanceWindows.endsAt,
      message: maintenanceWindows.message,
    })
    .from(maintenanceWindows)
    .where(isNull(maintenanceWindows.endedAt))
    .limit(1);
  const mode = row && toMaintenanceMode(row.mode);
  return mode ? { mode, startsAt: row.startsAt, endsAt: row.endsAt, message: row.message } : null;
}
