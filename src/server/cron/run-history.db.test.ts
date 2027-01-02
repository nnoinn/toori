// 예약 작업의 지난 실행 읽기(A-117, OPS-22)를 실제 DB(TEST_DATABASE_URL이 있을 때만)로 확인한다.

import { afterAll, expect, it } from 'vitest';

import { cronRuns } from '@/db/schema';

import { closeTestDb, describeDb, withRollback } from '../../../tests/db/test-db';

import { hasFinishedStep, readRecentRuns } from './run-history';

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

  it('하루 한 번 하는 일: 그 작업이 그 시각 뒤에 끝낸 기록만 끝낸 것으로 본다(#1088)', async () => {
    const SINCE = minutesBefore(60);
    const run = (summary: unknown, more: Partial<typeof cronRuns.$inferInsert> = {}) => ({
      job: 'payments-sweep',
      startedAt: minutesBefore(10),
      finishedAt: minutesBefore(9),
      ok: true,
      summary,
      ...more,
    });
    const DONE = { orders: { checked: 1 }, reconcile: { checked: 0, confirmed: 0 } };
    const finished = async (row: typeof cronRuns.$inferInsert | null) => {
      let result: boolean | undefined;
      await withRollback(async (tx) => {
        if (row) await tx.insert(cronRuns).values(row);
        result = await hasFinishedStep(tx as unknown as Parameters<typeof hasFinishedStep>[0], {
          job: 'payments-sweep',
          step: 'reconcile',
          since: SINCE,
        });
      });
      return result;
    };

    expect(await finished(null)).toBe(false);
    expect(await finished(run(DONE))).toBe(true);
    expect(await finished(run(DONE, { startedAt: SINCE }))).toBe(true);
    // 같은 실행의 다른 일이 실패해서 실행은 실패여도, 이 일은 끝냈다
    const otherFailed = { ...DONE, orders: { stepError: 'Error: boom' } };
    expect(await finished(run(otherFailed, { ok: false }))).toBe(true);

    // 어제 것, 다른 작업, 하지 않은 실행, 점검으로 쉰 실행, 도는 중인 실행
    expect(await finished(run(DONE, { startedAt: minutesBefore(61) }))).toBe(false);
    expect(await finished(run(DONE, { job: 'reminders' }))).toBe(false);
    expect(await finished(run({ orders: { checked: 1 } }))).toBe(false);
    expect(await finished(run({ paused: true }))).toBe(false);
    expect(await finished(run(null, { ok: null, finishedAt: null }))).toBe(false);
    // 실패했거나 시간이 모자라 남긴 실행
    const failed = { reconcile: { stepError: 'Error: list failed' } };
    expect(await finished(run(failed, { ok: false }))).toBe(false);
    expect(await finished(run({ reconcile: { checked: 5, postponed: 2 } }))).toBe(false);
  });
});
