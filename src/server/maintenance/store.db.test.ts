// 끝나지 않은 점검 읽기(A-117, OPS-22)를 실제 DB(TEST_DATABASE_URL이 있을 때만)로 확인한다.

import { eq } from 'drizzle-orm';
import { afterAll, expect, it } from 'vitest';

import { maintenanceWindows } from '@/db/schema';

import { createTestUser } from '../../../tests/db/fixtures';
import { closeTestDb, describeDb, withRollback } from '../../../tests/db/test-db';

import { readOpenMaintenance } from './store';

const STARTS = new Date('2026-12-20T02:00:00+09:00');
const ENDS = new Date('2026-12-20T04:00:00+09:00');

describeDb('readOpenMaintenance (실제 DB)', () => {
  afterAll(closeTestDb);

  it('끝나지 않은 점검만 읽는다. 끝난 시각이 차면 끝 시각 전이라도 없는 것이다([지금 끝내기]·예약 취소)', async () => {
    await withRollback(async (tx) => {
      const createdBy = await createTestUser(tx);
      expect(await readOpenMaintenance(tx)).toBeNull();

      const ended = {
        mode: 'full',
        startsAt: new Date('2026-12-10T02:00:00+09:00'),
        endsAt: new Date('2026-12-10T04:00:00+09:00'),
        endedAt: new Date('2026-12-10T03:00:00+09:00'),
        createdBy,
      };
      await tx.insert(maintenanceWindows).values(ended);
      expect(await readOpenMaintenance(tx)).toBeNull();

      const [open] = await tx
        .insert(maintenanceWindows)
        .values({ mode: 'payments_only', startsAt: STARTS, endsAt: ENDS, createdBy })
        .returning({ id: maintenanceWindows.id });
      expect(await readOpenMaintenance(tx)).toEqual({
        mode: 'payments_only',
        startsAt: STARTS,
        endsAt: ENDS,
        message: null,
      });

      await tx
        .update(maintenanceWindows)
        .set({ message: '결제사 점검이에요' })
        .where(eq(maintenanceWindows.id, open.id));
      expect(await readOpenMaintenance(tx)).toMatchObject({ message: '결제사 점검이에요' });

      await tx
        .update(maintenanceWindows)
        .set({ endedAt: STARTS, endedBy: createdBy })
        .where(eq(maintenanceWindows.id, open.id));
      expect(await readOpenMaintenance(tx)).toBeNull();
    });
  });
});
