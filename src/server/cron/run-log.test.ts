// 예약 작업 실패 이유 글자 (#373 ⑥). 오류 이름과 메시지 첫 줄만 남기고, DB 오류에 끼어 있는 값(params)은 남기지 않는다.

import { describe, expect, it } from 'vitest';

import type { getDb } from '@/db';

import { CronStepsError } from './failed-step';
import { describeCronError, recordCronRun } from './run-log';

describe('실패 이유', () => {
  it('오류 이름과 메시지 첫 줄', () => {
    expect(describeCronError(new TypeError('fetch failed'))).toBe('TypeError: fetch failed');
    expect(describeCronError(new Error('첫 줄\n둘째 줄'))).toBe('Error: 첫 줄');
    expect(describeCronError(new Error(''))).toBe('Error');
  });

  it('Drizzle이 감싼 DB 오류는 원래 오류를 쓰고 SQL·값(params)은 남기지 않는다', () => {
    const cause = Object.assign(
      new Error('duplicate key value violates unique constraint "orders_payment_id_unique"'),
      { name: 'PostgresError' },
    );
    const wrapped = Object.assign(
      new Error('Failed query: insert into "customers" values ($1)\nparams: 010-1234-5678', {
        cause,
      }),
      { name: 'DrizzleQueryError' },
    );
    expect(describeCronError(wrapped)).toBe(
      'PostgresError: duplicate key value violates unique constraint "orders_payment_id_unique"',
    );

    const noCause = Object.assign(new Error('Failed query: select 1\nparams: 김투리'), {
      name: 'DrizzleQueryError',
    });
    expect(describeCronError(noCause)).toBe('DrizzleQueryError');
  });

  it('Drizzle이 감싼 오류가 아니면 원인(cause)이 있어도 그 오류를 쓴다', () => {
    const error = new TypeError('fetch failed', { cause: new Error('connect ECONNREFUSED') });
    expect(describeCronError(error)).toBe('TypeError: fetch failed');
  });

  it('글자가 아닌 오류는 unknown, 긴 메시지는 300자까지', () => {
    expect(describeCronError('boom')).toBe('unknown');
    expect(describeCronError(new Error('가'.repeat(500)))).toHaveLength(300);
  });
});

describe('일부만 하지 못한 실행 (#1023 서-8·서-9)', () => {
  /** update에 넘긴 값만 모으는 가짜 DB. 진짜 저장은 run-log.db.test.ts가 본다 */
  function fakeDb() {
    const saved: Record<string, unknown>[] = [];
    const db = {
      insert: () => ({ values: () => ({ returning: async () => [{ id: 'run-1' }] }) }),
      update: () => ({
        set: (values: Record<string, unknown>) => {
          saved.push(values);
          return { where: async () => {} };
        },
      }),
      delete: () => ({ where: async () => {} }),
    } as unknown as ReturnType<typeof getDb>;
    return { db, saved };
  }
  const NOW = new Date('2026-12-25T04:00:00Z');

  it('실패로 남기고 나머지 일의 처리 개수도 같이 남긴 뒤 오류를 그대로 낸다', async () => {
    const { db, saved } = fakeDb();
    const summary = { digest: { stepError: 'TypeError: fetch failed' }, inquiries: { unread: 0 } };
    const error = new CronStepsError(summary, false);
    await expect(
      recordCronRun(db, 'slot-digest', NOW, async () => {
        throw error;
      }),
    ).rejects.toBe(error);
    expect(saved).toEqual([
      {
        finishedAt: expect.any(Date),
        ok: false,
        error: 'CronStepsError: digest TypeError: fetch failed',
        summary,
      },
    ]);
  });

  it('작업 전체가 실패했으면 처리 개수는 비워 둔다', async () => {
    const { db, saved } = fakeDb();
    await expect(
      recordCronRun(db, 'slot-digest', NOW, async () => {
        throw new Error('boom');
      }),
    ).rejects.toThrow('boom');
    expect(saved).toEqual([{ finishedAt: expect.any(Date), ok: false, error: 'Error: boom' }]);
  });
});
