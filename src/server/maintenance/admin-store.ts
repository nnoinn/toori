// 운영자 [서비스 점검](A-117) 저장. 서버에서만 부른다. 운영자 함수(admin.ts)가 트랜잭션 안에서 부른다.

import 'server-only';

import { and, eq, gt, isNull, lte, sql } from 'drizzle-orm';

import type { getDb } from '@/db';
import { maintenanceWindows } from '@/db/schema';

import type { NewMaintenance } from './admin-rules';
import { type MaintenanceWindow, toMaintenanceMode } from './rules';

type DbWriter = Pick<ReturnType<typeof getDb>, 'insert' | 'update' | 'select'>;

/**
 * 새 점검을 넣고 번호를 돌려준다. 끝나지 않은 점검이 이미 있으면 넣지 않고 null.
 * 끝 시각이 지났는데 끝난 시각이 빈 점검은 먼저 그 끝 시각으로 닫는다(저절로 끝난 것이라 끝낸 운영자는 비운다).
 * 운영자 둘이 동시에 만들어도 maintenance_windows_open_unique 때문에 하나만 들어간다
 */
export async function insertMaintenance(
  db: DbWriter,
  input: NewMaintenance & { createdBy: string; now: Date },
): Promise<string | null> {
  const { now, ...values } = input;
  await db
    .update(maintenanceWindows)
    .set({ endedAt: sql`${maintenanceWindows.endsAt}`, updatedAt: now })
    .where(and(isNull(maintenanceWindows.endedAt), lte(maintenanceWindows.endsAt, now)));
  const [row] = await db
    .insert(maintenanceWindows)
    .values(values)
    .onConflictDoNothing()
    .returning({ id: maintenanceWindows.id });
  return row?.id ?? null;
}

/** 예약됐거나 하고 있는 점검을 잠그고 읽는다. 없거나 이미 끝났으면(끝 시각이 지난 것 포함) null */
export async function lockOpenMaintenance(
  db: DbWriter,
  id: string,
  now: Date,
): Promise<MaintenanceWindow | null> {
  const [row] = await db
    .select({
      mode: maintenanceWindows.mode,
      startsAt: maintenanceWindows.startsAt,
      endsAt: maintenanceWindows.endsAt,
    })
    .from(maintenanceWindows)
    .where(
      and(
        eq(maintenanceWindows.id, id),
        isNull(maintenanceWindows.endedAt),
        gt(maintenanceWindows.endsAt, now),
      ),
    )
    .for('update');
  const mode = row && toMaintenanceMode(row.mode);
  return mode ? { mode, startsAt: row.startsAt, endsAt: row.endsAt } : null;
}

/** 잠근 점검을 지금 끝낸다. 시작 전이면 예약 취소다 */
export async function closeMaintenance(
  db: DbWriter,
  input: { id: string; endedBy: string; now: Date },
): Promise<void> {
  await db
    .update(maintenanceWindows)
    .set({ endedAt: input.now, endedBy: input.endedBy, updatedAt: input.now })
    .where(eq(maintenanceWindows.id, input.id));
}

/** 잠근 점검의 끝 시각을 바꾼다 */
export async function updateMaintenanceEnd(
  db: DbWriter,
  input: { id: string; endsAt: Date; now: Date },
): Promise<void> {
  await db
    .update(maintenanceWindows)
    .set({ endsAt: input.endsAt, updatedAt: input.now })
    .where(eq(maintenanceWindows.id, input.id));
}
