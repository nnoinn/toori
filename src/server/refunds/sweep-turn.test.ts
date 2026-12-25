// 정리 작업이 이번에 볼 차례(#1023 서-6). 못 끝낸 환불이 한 번에 보는 수보다 많이 쌓여도 모두 차례가 오는지 본다

import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import { PAYMENTS_SWEEP_MINUTES } from '@/server/policy';

import { turnOffset } from './sweep-turn';

const START = new Date('2026-12-28T00:00:00.000Z').getTime();
/** 10분마다 도는 작업의 n번째 실행. 시작이 조금 빠르거나 늦을 수 있다 */
const run = (n: number, lateSeconds = 0) =>
  new Date(START + n * PAYMENTS_SWEEP_MINUTES * 60_000 + lateSeconds * 1000);

describe('turnOffset', () => {
  it.each([0, 1, 19, 20])('한 번에 볼 수 있으면(%i건) 언제나 처음부터 본다', (total) => {
    for (const n of [0, 1, 2, 3]) expect(turnOffset({ total, limit: 20, now: run(n) })).toBe(0);
  });

  it.each([
    { total: 21, runs: 2 },
    { total: 40, runs: 2 },
    { total: 41, runs: 3 },
    { total: 75, runs: 4 },
  ])('$total건이 쌓이면 이어진 $runs번 안에 모두 한 번씩 본다', ({ total, runs }) => {
    for (let first = 0; first < 6; first += 1) {
      const seen = new Set<number>();
      for (let n = first; n < first + runs; n += 1) {
        const offset = turnOffset({ total, limit: 20, now: run(n) });
        // 마지막 차례도 20건을 채워서 본다
        expect(offset).toBeGreaterThanOrEqual(0);
        expect(offset + 20).toBeLessThanOrEqual(total);
        for (let index = offset; index < offset + 20; index += 1) seen.add(index);
      }
      expect(seen.size).toBe(total);
    }
  });

  it('작업이 조금 일찍이나 늦게 시작해도 차례를 건너뛰지 않는다', () => {
    const offsets = [run(0, 2), run(1, -2), run(2, 40), run(3, -1)].map((now) =>
      turnOffset({ total: 40, limit: 20, now }),
    );
    expect(offsets[1]).not.toBe(offsets[0]);
    expect(offsets[2]).toBe(offsets[0]);
    expect(offsets[3]).toBe(offsets[1]);
  });

  it('정책의 간격은 예약 작업이 실제로 도는 간격과 같다(다르면 어떤 차례가 오지 않을 수 있다)', () => {
    const sql = readFileSync('src/db/cron/payments-sweep.sql', 'utf8');
    expect(sql).toContain(`'*/${PAYMENTS_SWEEP_MINUTES} * * * *'`);
  });
});
