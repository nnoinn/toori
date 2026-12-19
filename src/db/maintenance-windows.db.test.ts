// 서비스 점검(A-117, 마이그레이션 0041, #881)을 실제 DB(TEST_DATABASE_URL이 있을 때만)로 확인한다.
// - 모드는 두 가지만, 끝 시각은 시작보다 늦게, 안내 문구는 빈칸만 안 되고, 끝낸 운영자가 있으면 끝난 시각도 있어야 한다
// - 끝나지 않은 점검은 하나만(OPS-22의 DB 몫). 끝난 시각을 채우면 다음 점검을 예약할 수 있고, 끝난 점검은 여러 개 남는다

import { eq } from 'drizzle-orm';
import { afterAll, expect, it } from 'vitest';

import { maintenanceWindows } from '@/db/schema';

import { createTestUser } from '../../tests/db/fixtures';
import {
  closeTestDb,
  describeDb,
  type TestTx,
  violatedConstraint,
  withRollback,
} from '../../tests/db/test-db';

type WindowRow = typeof maintenanceWindows.$inferInsert;

const STARTS = new Date('2026-12-20T02:00:00+09:00');
const ENDS = new Date('2026-12-20T04:00:00+09:00');

/** 점검을 한 줄 넣고 어긴 제약 이름을 돌려준다. 잘 들어갔으면 undefined */
function tryInsert(tx: TestTx, createdBy: string, values: Partial<WindowRow> = {}) {
  return violatedConstraint(tx, (t) =>
    t
      .insert(maintenanceWindows)
      .values({ mode: 'payments_only', startsAt: STARTS, endsAt: ENDS, createdBy, ...values }),
  );
}

describeDb('서비스 점검 (실제 DB)', () => {
  afterAll(closeTestDb);

  it('모드·기간·안내 문구·끝낸 운영자의 모양을 DB가 막는다', async () => {
    await withRollback(async (tx) => {
      const adminId = await createTestUser(tx);
      // 끝난 줄로 넣어서 '끝나지 않은 점검은 하나만'과 섞이지 않게 한다
      const insert = (values: Partial<WindowRow>) =>
        tryInsert(tx, adminId, { endedAt: ENDS, ...values });

      expect.soft(await insert({ mode: 'payments_only' })).toBeUndefined();
      expect.soft(await insert({ mode: 'full' })).toBeUndefined();
      expect.soft(await insert({ mode: 'all' })).toBe('maintenance_windows_mode_check');

      expect.soft(await insert({ endsAt: new Date(STARTS.getTime() + 1) })).toBeUndefined();
      expect.soft(await insert({ endsAt: STARTS })).toBe('maintenance_windows_period_check');
      expect
        .soft(await insert({ endsAt: new Date(STARTS.getTime() - 1) }))
        .toBe('maintenance_windows_period_check');

      expect.soft(await insert({ message: 'PG 점검이에요' })).toBeUndefined();
      expect.soft(await insert({ message: null })).toBeUndefined();
      expect.soft(await insert({ message: '' })).toBe('maintenance_windows_message_check');
      expect.soft(await insert({ message: '  ' })).toBe('maintenance_windows_message_check');

      // 저절로 끝난 점검은 끝낸 운영자가 비어 있다
      expect.soft(await insert({ endedBy: null })).toBeUndefined();
      expect.soft(await insert({ endedBy: adminId })).toBeUndefined();
      expect
        .soft(await insert({ endedAt: null, endedBy: adminId }))
        .toBe('maintenance_windows_ended_by_check');
    });
  });

  it('끝나지 않은 점검은 하나만 있고, 끝난 시각을 채우면 다음 점검을 예약할 수 있다', async () => {
    await withRollback(async (tx) => {
      const [adminA, adminB] = [await createTestUser(tx), await createTestUser(tx)];
      expect.soft(await tryInsert(tx, adminA)).toBeUndefined();

      // 다른 운영자·다른 모드·겹치지 않는 시간이어도 받지 않는다
      const later = {
        mode: 'full',
        startsAt: new Date('2026-12-27T02:00:00+09:00'),
        endsAt: new Date('2026-12-27T04:00:00+09:00'),
      };
      expect.soft(await tryInsert(tx, adminB, later)).toBe('maintenance_windows_open_unique');

      await tx
        .update(maintenanceWindows)
        .set({ endedAt: ENDS })
        .where(eq(maintenanceWindows.createdBy, adminA));
      expect.soft(await tryInsert(tx, adminB, later)).toBeUndefined();

      // 끝난 점검은 지우지 않고 기록으로 여러 개 남는다
      expect.soft(await tryInsert(tx, adminA, { endedAt: ENDS })).toBeUndefined();
      const rows = await tx
        .select({ endedAt: maintenanceWindows.endedAt })
        .from(maintenanceWindows);
      expect.soft(rows.filter((row) => row.endedAt !== null)).toHaveLength(2);
      expect.soft(rows.filter((row) => row.endedAt === null)).toHaveLength(1);
    });
  });
});
