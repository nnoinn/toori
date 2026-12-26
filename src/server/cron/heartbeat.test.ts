// 예약 작업 신호(OPS-45, #1023 서-17). 바깥 서비스(Healthchecks.io)를 부르는 fetch만 가짜로 바꾼다.
// 성공한 작업만 신호를 보내는지는 공통 길(run-job.ts)로 돌려서 본다.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { getDb } from '@/db';

import { sendCronHeartbeat } from './heartbeat';
import { runCronJob } from './run-job';

const state = vi.hoisted(() => ({ pause: null as { mode: string } | null }));
vi.mock('@/server/maintenance', () => ({ getPaymentPause: async () => state.pause }));

const NOW = new Date('2026-12-25T06:00:00.000Z');
const KEY = 'test-ping-key';
const fetchMock = vi.fn<typeof fetch>();
/** 일어난 순서: 실행 기록 저장(ok 값)과 신호 */
let order: unknown[] = [];

/** 실행 기록을 넣고 고치는 것만 있는 가짜 DB. 진짜 저장은 run-log.db.test.ts가 본다 */
const db = {
  insert: () => ({ values: () => ({ returning: async () => [{ id: 'run-1' }] }) }),
  update: () => ({
    set: (values: { ok: boolean }) => ({
      where: async () => {
        order.push({ ok: values.ok });
      },
    }),
  }),
  delete: () => ({ where: async () => {} }),
} as unknown as ReturnType<typeof getDb>;

beforeEach(() => {
  state.pause = null;
  order = [];
  fetchMock.mockReset().mockImplementation(async () => {
    order.push('신호');
    return new Response('OK');
  });
  vi.stubGlobal('fetch', fetchMock);
  vi.stubEnv('HEALTHCHECKS_PING_KEY', KEY);
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe('신호 보내기', () => {
  it('작업 이름만 담아 한 번 보내고, 3초만 기다린다', async () => {
    const timeout = vi.spyOn(AbortSignal, 'timeout');
    await sendCronHeartbeat('payments-sweep');
    expect(fetchMock).toHaveBeenCalledExactlyOnceWith(
      'https://hc-ping.com/test-ping-key/payments-sweep',
      { method: 'POST', signal: expect.any(AbortSignal) },
    );
    expect(timeout).toHaveBeenCalledExactlyOnceWith(3000);
    expect(console.error).not.toHaveBeenCalled();
  });

  it.each(['', '  '])('열쇠가 없으면(%j) 아무것도 보내지 않는다', async (key) => {
    vi.stubEnv('HEALTHCHECKS_PING_KEY', key);
    await sendCronHeartbeat('reminders');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('자동 테스트에는 열쇠가 없다(셸이나 .env.local에 있어도)', () => {
    vi.unstubAllEnvs();
    expect(process.env.HEALTHCHECKS_PING_KEY).toBe('');
  });

  it('등록하지 않은 작업이거나(404) 닿지 못해도 오류를 던지지 않고, 로그에 열쇠를 남기지 않는다', async () => {
    fetchMock.mockResolvedValueOnce(new Response('not found', { status: 404 }));
    await sendCronHeartbeat('reminders');
    fetchMock.mockRejectedValueOnce(new TypeError(`fetch failed: https://hc-ping.com/${KEY}`));
    await sendCronHeartbeat('reminders');
    expect(vi.mocked(console.error).mock.calls).toEqual([
      ['[cron] 신호 보내기 실패:', 'reminders', 404],
      ['[cron] 신호 보내기 실패:', 'reminders', 'TypeError'],
    ]);
  });
});

describe('작업이 끝난 뒤의 신호', () => {
  it('성공하면 실행 기록을 남긴 뒤 신호를 보낸다', async () => {
    expect(await runCronJob(db, 'reminders', NOW, async () => ({ due: 1 }))).toEqual({ due: 1 });
    expect(order).toEqual([{ ok: true }, '신호']);
    expect(fetchMock.mock.calls[0][0]).toBe('https://hc-ping.com/test-ping-key/reminders');
  });

  it('실패하면 신호를 보내지 않는다. 신호가 끊긴 것으로 알린다', async () => {
    const run = runCronJob(db, 'reminders', NOW, async () => {
      throw new Error('read failed');
    });
    await expect(run).rejects.toThrow('read failed');
    expect(order).toEqual([{ ok: false }]);
  });

  it('전체 점검으로 쉰 것도 신호를 보낸다(점검하는 동안 메일이 오지 않게)', async () => {
    state.pause = { mode: 'full' };
    expect(await runCronJob(db, 'reminders', NOW, async () => ({ due: 1 }))).toEqual({
      paused: true,
    });
    expect(order).toEqual([{ ok: true }, '신호']);
  });

  it('신호를 보내지 못해도 작업은 성공으로 끝난다', async () => {
    fetchMock.mockRejectedValueOnce(new DOMException('timeout', 'TimeoutError'));
    expect(await runCronJob(db, 'reminders', NOW, async () => ({ due: 1 }))).toEqual({ due: 1 });
    expect(order).toEqual([{ ok: true }]);
  });
});
