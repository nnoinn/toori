// 운영자 [서비스 점검] 화면(A-117)의 조회. 점검은 개인정보가 없어서 열람 기록을 남기지 않는다.

import 'server-only';

import { aliasedTable, and, count, desc, eq, gte, isNull } from 'drizzle-orm';

import type { getDb } from '@/db';
import { adminProfiles, maintenanceWindows, type MaintenanceMode } from '@/db/schema';

import { ADMIN_PAGE_SIZE, type PageResult, toPage } from '../lookup';

type DbReader = Pick<ReturnType<typeof getDb>, 'select'>;

export type AdminMaintenanceRow = {
  id: string;
  mode: MaintenanceMode;
  startsAt: Date;
  endsAt: Date;
  message: string | null;
  endedAt: Date | null;
  endedBy: string | null;
  /** 예약하거나 켠 운영자 이름, 끝낸 운영자 이름. 운영자 프로필이 없으면 null */
  creatorName: string | null;
  enderName: string | null;
};

const enders = aliasedTable(adminProfiles, 'enders');

function selectRows(db: DbReader) {
  return db
    .select({
      id: maintenanceWindows.id,
      mode: maintenanceWindows.mode,
      startsAt: maintenanceWindows.startsAt,
      endsAt: maintenanceWindows.endsAt,
      message: maintenanceWindows.message,
      endedAt: maintenanceWindows.endedAt,
      endedBy: maintenanceWindows.endedBy,
      creatorName: adminProfiles.name,
      enderName: enders.name,
    })
    .from(maintenanceWindows)
    .leftJoin(adminProfiles, eq(adminProfiles.userId, maintenanceWindows.createdBy))
    .leftJoin(enders, eq(enders.userId, maintenanceWindows.endedBy));
}

const toRow = (row: Awaited<ReturnType<typeof selectRows>>[number]): AdminMaintenanceRow => ({
  ...row,
  mode: row.mode as MaintenanceMode,
});

/** 예약됐거나 하고 있는 점검. 하나뿐이다. 끝 시각이 지났으면 끝난 것이라 null */
export async function selectOpenMaintenance(
  db: DbReader,
  now: Date,
): Promise<AdminMaintenanceRow | null> {
  const [row] = await selectRows(db)
    .where(and(isNull(maintenanceWindows.endedAt), gte(maintenanceWindows.endsAt, now)))
    .limit(1);
  return row ? toRow(row) : null;
}

/** 점검 기록을 최근에 만든 순으로 한 쪽(20줄)씩. 예약됐거나 하고 있는 점검도 들어 있다 */
export async function selectMaintenanceHistory(
  db: DbReader,
  input: { page: number },
): Promise<PageResult<AdminMaintenanceRow>> {
  const [{ total }] = await db.select({ total: count() }).from(maintenanceWindows);
  const { page, pageCount, offset } = toPage(total, input.page);
  const rows = await selectRows(db)
    .orderBy(desc(maintenanceWindows.createdAt), desc(maintenanceWindows.id))
    .limit(ADMIN_PAGE_SIZE)
    .offset(offset);
  return { rows: rows.map(toRow), total, page, pageCount };
}
