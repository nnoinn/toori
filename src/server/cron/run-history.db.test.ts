// 예약 작업의 지난 실행 읽기(A-117, OPS-22)를 실제 DB(TEST_DATABASE_URL이 있을 때만)로 확인한다.

import { afterAll, expect, it } from 'vitest';

import { cronRuns } from '@/db/schema';

import { closeTestDb, describeDb, withRollback } from '../../../tests/db/test-db';

import { readRecentRuns } from './run-history';

// 다른 테스트의 기록과 섞이지 않게 아주 오래전 시각을 쓴다
const NOW = new Date('2020-03-01T00:00:00Z');
const minutesBefore = (minutes: number) => new Date(NOW.getTime() - minutes * 60_000);

describeDb('예약 작업의 지난 실행 (실제 DB)', () => {
  afterAll(closeTestDb);

  it('그 작업의 실행만, 지금 시작한 실행은 빼고 최근 것부터 50개 준다. 성공·실패와 끝나지 않은 것을 가릴 수 있다', async () => {
    await withRollback(async (tx) => {
      const done = (job: string, startedAt: Date, summary: unknown) => ({
        job,
        startedAt,
        finishedAt: startedAt,
        ok: true,
        summary,
      });
      await tx.insert(cronRuns).values([
        done('slot-digest', minutesBefore(10), { paused: true }),
        done('slot-digest', minutesBefore(20), { sent: 1 }),
        done('reminders', minutesBefore(5), { paused: true }),
        { job: 'slot-digest', startedAt: minutesBefore(1) },
        {
          job: 'slot-digest',
          startedAt: minutesBefore(5),
          finishedAt: minutesBefore(4),
          ok: false,
          error: 'TypeError: boom',
        },
        { job: 'slot-digest', startedAt: NOW },
      ]);
      const db = tx as unknown as Parameters<typeof readRecentRuns>[0];
      expect(await readRecentRuns(db, 'slot-digest', NOW)).toEqual([
        { startedAt: minutesBefore(1), summary: null, ok: null },
        { startedAt: minutesBefore(5), summary: null, ok: false },
        { startedAt: minutesBefore(10), summary: { paused: true }, ok: true },
        { startedAt: minutesBefore(20), summary: { sent: 1 }, ok: true },
      ]);

      await tx
        .insert(cronRuns)
        .values(
          Array.from({ length: 50 }, (_, i) => done('reminders', minutesBefore(10 + i), null)),
        );
      const reminders = await readRecentRuns(db, 'reminders', NOW);
      expect(reminders).toHaveLength(50);
      expect(reminders[0]).toEqual({
        startedAt: minutesBefore(5),
        summary: { paused: true },
        ok: true,
      });
    });
  });
});
