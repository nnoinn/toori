// 점검으로 막은 시간 읽기(A-117). 기한을 늦출 때 쓴다(extend.ts). 서버에서만 부른다.
import 'server-only';

import { asc, gt } from 'drizzle-orm';

import type { getDb } from '@/db';
import { maintenanceWindows } from '@/db/schema';

import { extendDeadline, type PausedPeriod } from './extend';

type DbReader = Pick<ReturnType<typeof getDb>, 'select'>;

/** since 뒤까지 이어진 점검의 막은 시간(예약·진행 중·끝난 것, 이른 것부터). 시작하기 전에 취소한 예약은 뺀다 */
export async function readPausedPeriods(db: DbReader, since: Date): Promise<PausedPeriod[]> {
  const rows = await db
    .select({
      startsAt: maintenanceWindows.startsAt,
      endsAt: maintenanceWindows.endsAt,
      endedAt: maintenanceWindows.endedAt,
    })
    .from(maintenanceWindows)
    .where(gt(maintenanceWindows.endsAt, since))
    .orderBy(asc(maintenanceWindows.startsAt));
  return rows
    .map(({ startsAt, endsAt, endedAt }) => ({ startsAt, endsAt: endedAt ?? endsAt }))
    .filter((period) => period.startsAt < period.endsAt);
}

/** from부터 센 기한 due를 그 사이 점검으로 막혔거나 막힐 시간만큼 늦춘다 */
export async function extendByPauses(db: DbReader, from: Date, due: Date): Promise<Date> {
  return extendDeadline(from, due, await readPausedPeriods(db, from));
}
