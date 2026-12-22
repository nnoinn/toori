// 운영자 [서비스 점검] 화면 조회(A-117)를 실제 DB(TEST_DATABASE_URL이 있을 때만)로 확인한다.

import { afterAll, expect, it } from 'vitest';

import { adminProfiles, maintenanceWindows } from '@/db/schema';

import { createTestUser } from '../../../../tests/db/fixtures';
import { closeTestDb, describeDb, withRollback } from '../../../../tests/db/test-db';

import { selectMaintenanceHistory, selectOpenMaintenance } from './queries';

const kst = (text: string) => new Date(`2026-12-${text}+09:00`);

describeDb('운영자 점검 조회 (실제 DB)', () => {
  afterAll(closeTestDb);

  it('지금 점검은 끝나지 않은 하나이고, 기록은 최근에 만든 것부터 만든·끝낸 운영자 이름과 나온다', async () => {
    await withRollback(async (tx) => {
      const [maker, ender] = [await createTestUser(tx), await createTestUser(tx)];
      await tx.insert(adminProfiles).values([
        { userId: maker, name: '만든 운영자' },
        { userId: ender, name: '끝낸 운영자' },
      ]);
      const base = { mode: 'full', createdBy: maker };
      await tx.insert(maintenanceWindows).values([
        {
          ...base,
          startsAt: kst('10T02:00'),
          endsAt: kst('10T04:00'),
          endedAt: kst('10T03:00'),
          endedBy: ender,
          createdAt: kst('09T12:00'),
        },
        {
          ...base,
          mode: 'payments_only',
          startsAt: kst('20T02:00'),
          endsAt: kst('20T04:00'),
          message: '결제사 점검이에요',
          createdAt: kst('19T12:00'),
        },
      ]);

      const open = await selectOpenMaintenance(tx, kst('20T03:59'));
      expect(open).toMatchObject({
        mode: 'payments_only',
        message: '결제사 점검이에요',
        creatorName: '만든 운영자',
        enderName: null,
      });
      // 끝 시각이 되면 줄이 남아 있어도 지금 점검이 아니다
      expect(await selectOpenMaintenance(tx, kst('20T04:00'))).toBeNull();

      const history = await selectMaintenanceHistory(tx, { page: 1 });
      expect(history.total).toBe(2);
      expect(history.rows.map((row) => [row.startsAt, row.creatorName, row.enderName])).toEqual([
        [kst('20T02:00'), '만든 운영자', null],
        [kst('10T02:00'), '만든 운영자', '끝낸 운영자'],
      ]);
    });
  });
});
