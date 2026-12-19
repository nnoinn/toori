// 관심 동네·관심 샵 새 매물 알림 주소 (W17 ②). CRON_SECRET이 맞을 때만 보내는지, 보낸 뒤 쓰이지 않는 등록증을 지우는지(#478),
// 그다음 수신 동의 확인 알림(#535)을 보내고, 탈퇴 30일 뒤 개인정보를 지우고(#154), 마지막에 문의를 정리하는지(#703) 본다.
// 보내기 자체는 digest.test.ts, 등록증 고르기는 business-doc-cleanup.test.ts, 동의 확인은 consent-recheck.test.ts, 개인정보 지우기는 withdrawal-erase.test.ts, 문의 정리는 cleanup.test.ts가 본다.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const NOW = new Date('2026-11-12T04:00:00.000Z');
const SUMMARY = { customers: 3, sent: 2, failed: 0, skipped: null };
const CLEANUP = { checked: 6, deleted: 2, failed: 0 };
const RECHECK = { due: 2, sent: 2, failed: 0 };
const ERASE = { erased: 1, failed: 0, filesFailed: 0, forgotten: 1, forgetFailed: 0 };
const INQUIRIES = {
  unsentPhotos: 2,
  inquiries: 1,
  unsentPhotosFailed: 0,
  inquiriesFailed: 0,
  unread: 0,
};
const state = vi.hoisted(() => ({
  send: vi.fn(),
  cleanUp: vi.fn(),
  recheck: vi.fn(),
  erase: vi.fn(),
  inquiries: vi.fn(),
  order: [] as string[],
}));

vi.mock('@/db', () => ({ getDb: () => 'db' }));
// 점검이 없는 평소 상태(A-117). 점검 중은 아래 '서비스 점검' 테스트가 비상 스위치로 켠다
vi.mock('@/server/maintenance/store', () => ({ readOpenMaintenance: async () => null }));
const cronRuns = vi.hoisted(() => ({ jobs: [] as unknown[], fail: null as Error | null }));
// 실행 기록(#373 ⑥)은 run-log.db.test.ts가 실제 DB로 본다. 여기서는 어느 작업 이름·시각으로 감싸는지만 본다
vi.mock('@/server/cron/run-log', () => ({
  recordCronRun: async (db: unknown, job: string, now: Date, run: () => Promise<unknown>) => {
    cronRuns.jobs.push({ db, job, now });
    if (cronRuns.fail) throw cronRuns.fail;
    return run();
  },
}));
// 지난 실행 읽기는 run-history.db.test.ts가 실제 DB로 본다
const history = vi.hoisted(() => ({ runs: [] as { startedAt: Date; summary: unknown }[] }));
vi.mock('@/server/cron/run-history', () => ({
  // 자기 작업의, 이번 실행 전 기록을 읽는지도 본다
  readRecentRuns: async (_db: unknown, job: string, before: Date) =>
    job === 'slot-digest' && before === NOW ? history.runs : [],
}));
vi.mock('@/lib/request-time', () => ({ getRequestNow: async () => NOW }));
vi.mock('@/server/notifications', () => ({
  sendSlotDigest: state.send,
  sendConsentRechecks: state.recheck,
}));
vi.mock('@/server/storage/business-doc-cleanup', () => ({ cleanUpBusinessDocs: state.cleanUp }));
vi.mock('@/server/accounts/withdrawal-erase', () => ({ eraseWithdrawnAccounts: state.erase }));
vi.mock('@/server/inquiries/cleanup', () => ({ cleanUpInquiries: state.inquiries }));

const { POST } = await import('./route');

function request(authorization?: string) {
  return new Request('http://localhost/api/cron/slot-digest', {
    method: 'POST',
    headers: authorization ? { authorization } : {},
  });
}

beforeEach(() => {
  cronRuns.jobs = [];
  cronRuns.fail = null;
  history.runs = [];
  state.order = [];
  state.send.mockReset();
  state.send.mockImplementation(async () => {
    state.order.push('send');
    return SUMMARY;
  });
  state.cleanUp.mockReset();
  state.cleanUp.mockImplementation(async () => {
    state.order.push('cleanUp');
    return CLEANUP;
  });
  state.recheck.mockReset();
  state.recheck.mockImplementation(async () => {
    state.order.push('recheck');
    return RECHECK;
  });
  state.erase.mockReset();
  state.erase.mockImplementation(async () => {
    state.order.push('erase');
    return ERASE;
  });
  state.inquiries.mockReset();
  state.inquiries.mockImplementation(async () => {
    state.order.push('inquiries');
    return INQUIRIES;
  });
  vi.stubEnv('CRON_SECRET', 'cron-secret-test');
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe('POST /api/cron/slot-digest', () => {
  it('값이 맞으면 서버 시각으로 새 매물 알림을 보내고 결과 개수를 돌려준다', async () => {
    const response = await POST(request('Bearer cron-secret-test'));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      digest: SUMMARY,
      businessDocs: CLEANUP,
      consentRecheck: RECHECK,
      withdrawalErase: ERASE,
      inquiries: INQUIRIES,
    });
    expect(state.send).toHaveBeenCalledWith('db', NOW, { dueAt: NOW });
  });

  it('알림을 보낸 뒤 같은 서버 시각으로 쓰이지 않는 등록증을 지우고(#478) 결과에 지운 수를 남긴다', async () => {
    await POST(request('Bearer cron-secret-test'));
    expect(state.order).toEqual(['send', 'cleanUp', 'recheck', 'erase', 'inquiries']);
    expect(state.cleanUp).toHaveBeenCalledWith('db', NOW);
  });

  it('등록증을 지운 뒤 같은 서버 시각으로 수신 동의 확인 알림을 보낸다(#535). 실패하면 앞의 두 일은 끝난 뒤 실패로 올라오고 뒤의 일은 하지 않는다', async () => {
    await POST(request('Bearer cron-secret-test'));
    expect(state.recheck).toHaveBeenCalledWith('db', NOW);

    state.order = [];
    state.erase.mockClear();
    state.inquiries.mockClear();
    state.recheck.mockRejectedValueOnce(new Error('read failed'));
    await expect(POST(request('Bearer cron-secret-test'))).rejects.toThrow('read failed');
    expect(state.order).toEqual(['send', 'cleanUp']);
    expect(state.erase).not.toHaveBeenCalled();
    expect(state.inquiries).not.toHaveBeenCalled();
  });

  it('같은 서버 시각으로 탈퇴 30일 뒤 개인정보를 지운다(#154). 실패하면 앞의 일들은 끝난 뒤 실패로 올라온다', async () => {
    await POST(request('Bearer cron-secret-test'));
    expect(state.erase).toHaveBeenCalledWith('db', NOW);

    state.order = [];
    state.erase.mockRejectedValueOnce(new Error('read failed'));
    await expect(POST(request('Bearer cron-secret-test'))).rejects.toThrow('read failed');
    expect(state.order).toEqual(['send', 'cleanUp', 'recheck']);
  });

  it('마지막에 같은 서버 시각으로 보내지 않은 문의 사진과 3년 지난 문의를 지운다(#703)', async () => {
    await POST(request('Bearer cron-secret-test'));
    expect(state.order.at(-1)).toBe('inquiries');
    expect(state.inquiries).toHaveBeenCalledWith('db', NOW);
  });

  it.each([
    ['헤더 없음', undefined],
    ['값이 다름', 'Bearer cron-secret-tesX'],
    ['Bearer 없이 값만', 'cron-secret-test'],
  ])('%s → 401이고 보내지 않는다', async (_, authorization) => {
    const response = await POST(request(authorization));
    expect(response.status).toBe(401);
    expect(state.send).not.toHaveBeenCalled();
    expect(state.cleanUp).not.toHaveBeenCalled();
    expect(state.recheck).not.toHaveBeenCalled();
    expect(state.erase).not.toHaveBeenCalled();
    expect(state.inquiries).not.toHaveBeenCalled();
  });
});

describe('실행 기록 (#373 ⑥)', () => {
  it('작업을 "slot-digest" 이름과 서버 시각으로 감싸고, 401이면 감싸지 않는다', async () => {
    expect((await POST(request('Bearer cron-secret-test'))).status).toBe(200);
    expect(cronRuns.jobs).toEqual([{ db: 'db', job: 'slot-digest', now: NOW }]);

    cronRuns.jobs = [];
    expect((await POST(request('Bearer wrong'))).status).toBe(401);
    expect(cronRuns.jobs).toEqual([]);
  });

  it('작업이 실패하면 그 오류가 주소까지 올라온다(예약 작업 쪽에서도 실패로 보인다)', async () => {
    cronRuns.fail = new Error('boom');
    await expect(POST(request('Bearer cron-secret-test'))).rejects.toThrow('boom');
  });
});

describe('서비스 점검 (A-117, OPS-22)', () => {
  const at = (day: number) => new Date(`2026-11-${day}T04:00:00.000Z`);

  it('평소에는 지금을, 쉰 차례가 있으면 이어서 쉰 첫 차례를 새 매물 알림을 보냈어야 할 시각으로 넘긴다', async () => {
    history.runs = [{ startedAt: at(11), summary: { digest: SUMMARY } }];
    await POST(request('Bearer cron-secret-test'));
    expect(state.send).toHaveBeenLastCalledWith('db', NOW, { dueAt: NOW });

    history.runs = [
      { startedAt: at(11), summary: { paused: true } },
      { startedAt: at(10), summary: { paused: true } },
      { startedAt: new Date('2026-11-09T04:00:00.000Z'), summary: { digest: SUMMARY } },
    ];
    await POST(request('Bearer cron-secret-test'));
    expect(state.send).toHaveBeenLastCalledWith('db', NOW, { dueAt: at(10) });
  });

  it('전체 점검 중에는 일하지 않고 바로 끝나고, 쉬었다는 기록만 남긴다', async () => {
    vi.stubEnv('MAINTENANCE_MODE', 'full');
    const response = await POST(request('Bearer cron-secret-test'));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ paused: true });
    expect(cronRuns.jobs).toEqual([{ db: 'db', job: 'slot-digest', now: NOW }]);
    expect(state.send).not.toHaveBeenCalled();
    expect(state.cleanUp).not.toHaveBeenCalled();
    expect(state.recheck).not.toHaveBeenCalled();
    expect(state.erase).not.toHaveBeenCalled();
    expect(state.inquiries).not.toHaveBeenCalled();
  });

  it("'결제만 멈춤'에는 포트원을 부르지 않는 작업이라 그대로 돈다", async () => {
    vi.stubEnv('MAINTENANCE_MODE', 'payments_only');
    expect(await (await POST(request('Bearer cron-secret-test'))).json()).not.toHaveProperty(
      'paused',
    );
    expect(state.send).toHaveBeenCalled();
    expect(state.cleanUp).toHaveBeenCalled();
    expect(state.recheck).toHaveBeenCalled();
    expect(state.erase).toHaveBeenCalled();
    expect(state.inquiries).toHaveBeenCalled();
  });
});
