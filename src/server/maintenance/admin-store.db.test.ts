// 운영자 [서비스 점검] 저장(A-117, OPS-22)을 실제 DB(TEST_DATABASE_URL이 있을 때만)로 확인한다.

import { eq } from 'drizzle-orm';
import { afterAll, expect, it } from 'vitest';

import { maintenanceWindows } from '@/db/schema';

import { createTestUser } from '../../../tests/db/fixtures';
import { closeTestDb, describeDb, type TestTx, withRollback } from '../../../tests/db/test-db';

import {
  closeMaintenance,
  insertMaintenance,
  lockOpenMaintenance,
  updateMaintenanceEnd,
} from './admin-store';

const kst = (text: string) => new Date(`2026-12-${text}+09:00`);
const NOW = kst('19T22:00');
const NEW = {
  mode: 'full' as const,
  startsAt: kst('20T02:00'),
  endsAt: kst('20T04:00'),
  message: '서버를 옮겨요',
};

const readRow = async (tx: TestTx, id: string) =>
  (await tx.select().from(maintenanceWindows).where(eq(maintenanceWindows.id, id)))[0];

describeDb('운영자 점검 저장 (실제 DB)', () => {
  afterAll(closeTestDb);

  it('끝나지 않은 점검이 있으면 새로 넣지 않고, 끝 시각이 지난 점검은 그 끝 시각으로 닫고 넣는다', async () => {
    await withRollback(async (tx) => {
      const createdBy = await createTestUser(tx);
      const first = await insertMaintenance(tx, { ...NEW, createdBy, now: NOW });
      expect(await readRow(tx, first!)).toMatchObject({ ...NEW, createdBy, endedAt: null });

      // 아직 하고 있으면(끝 시각 1분 전) 막히고 먼저 만든 점검은 그대로다
      const next = { ...NEW, startsAt: kst('21T02:00'), endsAt: kst('21T04:00'), createdBy };
      expect(await insertMaintenance(tx, { ...next, now: kst('20T03:59') })).toBeNull();
      expect(await readRow(tx, first!)).toMatchObject({ endedAt: null, endedBy: null });

      // 끝 시각이 되면 저절로 끝난 것이라 끝낸 운영자 없이 닫힌다
      const second = await insertMaintenance(tx, { ...next, now: kst('20T04:00') });
      expect(second).not.toBeNull();
      expect(await readRow(tx, first!)).toMatchObject({ endedAt: NEW.endsAt, endedBy: null });
    });
  });

  it('예약됐거나 하고 있는 점검만 잠가서 읽고, 끝내면 새 점검을 만들 수 있다', async () => {
    await withRollback(async (tx) => {
      const createdBy = await createTestUser(tx);
      const id = (await insertMaintenance(tx, { ...NEW, createdBy, now: NOW }))!;
      const { message, ...window } = NEW;
      expect(message).toBe('서버를 옮겨요');
      expect(await lockOpenMaintenance(tx, id, NOW)).toEqual(window);
      expect(await lockOpenMaintenance(tx, id, kst('20T03:59'))).toEqual(window);
      expect(await lockOpenMaintenance(tx, id, NEW.endsAt)).toBeNull();
      expect(await lockOpenMaintenance(tx, createdBy, NOW)).toBeNull();

      const later = kst('20T05:30');
      await updateMaintenanceEnd(tx, { id, endsAt: later, now: NOW });
      expect(await lockOpenMaintenance(tx, id, NEW.endsAt)).toEqual({ ...window, endsAt: later });

      await closeMaintenance(tx, { id, endedBy: createdBy, now: kst('20T03:00') });
      expect(await readRow(tx, id)).toMatchObject({
        endedAt: kst('20T03:00'),
        endedBy: createdBy,
        endsAt: later,
      });
      expect(await lockOpenMaintenance(tx, id, kst('20T03:00'))).toBeNull();
      expect(
        await insertMaintenance(tx, { ...NEW, createdBy, now: kst('20T03:00') }),
      ).not.toBeNull();
    });
  });
});
