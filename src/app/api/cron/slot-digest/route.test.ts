// 관심 동네·관심 샵 새 매물 알림 주소 (W17 ②). CRON_SECRET이 맞을 때만 하는지, 지우기(등록증 #478, 탈퇴 개인정보 #154, 문의 #703)를
// 먼저 하고 새 매물 알림, 수신 동의 확인 알림(#535), 수수료 등급 알림(X-210)을 넣은 뒤 푸시를 보내는지(NOTI-28), 하나가 실패해도 나머지를 하는지(#1023 서-9) 본다.
// 보내기 자체는 digest.test.ts, 등록증 고르기는 business-doc-cleanup.test.ts, 동의 확인은 consent-recheck.test.ts, 수수료 등급 알림은 fee-grade-notices.test.ts, 개인정보 지우기는 withdrawal-erase.test.ts, 문의 정리는 cleanup.test.ts가 본다.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const NOW = new Date('2026-11-12T04:00:00.000Z');
const SUMMARY = { customers: 3, sent: 2, failed: 0, left: 0, skipped: null };
const CLEANUP = { checked: 6, deleted: 2, failed: 0 };
const RECHECK = { due: 2, sent: 2, failed: 0, left: 0 };
const GRADES = { due: 1, sent: 1, failed: 0, left: 0 };
const PUSHES = { sent: 4, failed: 0, quiet: 0, left: 0 };
const ERASE = { erased: 1, failed: 0, filesFailed: 0, forgotten: 1, forgetFailed: 0 };
const SHOP_IMAGES = { deleted: 2, failed: 0 };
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
  grades: vi.fn(),
  drain: vi.fn(),
  erase: vi.fn(),
  inquiries: vi.fn(),
  shopImages: vi.fn(),
  order: [] as string[],
}));

vi.mock('@/db', () => ({ getDb: () => 'db' }));
// 점검이 없는 평소 상태(A-117). 점검 중은 아래 '서비스 점검' 테스트가 비상 스위치로 켠다
vi.mock('@/server/maintenance/store', () => ({ readOpenMaintenance: async () => null }));
const cronRuns = vi.hoisted(() => ({ jobs: [] as unknown[], fail: null as Error | null }));
// 실행 기록(#373 ⑥)은 run-log.db.test.ts가 실제 DB로 본다. 여기서는 어느 작업 이름·시각으로 감싸는지만 본다
vi.mock('@/server/cron/run-log', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/server/cron/run-log')>()),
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
  sendFeeGradeNotices: state.grades,
  drainPushQueue: state.drain,
}));
vi.mock('@/server/storage/business-doc-cleanup', () => ({ cleanUpBusinessDocs: state.cleanUp }));
vi.mock('@/server/accounts/withdrawal-erase', () => ({ eraseWithdrawnAccounts: state.erase }));
vi.mock('@/server/inquiries/cleanup', () => ({ cleanUpInquiries: state.inquiries }));
vi.mock('@/server/storage/shop-image-cleanup', () => ({ cleanUpShopImages: state.shopImages }));

const { POST } = await import('./route');
const { runSlotDigestJob } = await import('@/server/cron/slot-digest-job');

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
  state.grades.mockReset();
  state.grades.mockImplementation(async () => {
    state.order.push('grades');
    return GRADES;
  });
  state.drain.mockReset();
  state.drain.mockImplementation(async () => {
    state.order.push('drain');
    return PUSHES;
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
  state.shopImages.mockReset();
  state.shopImages.mockImplementation(async () => {
    state.order.push('shopImages');
    return SHOP_IMAGES;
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
      feeGradeNotices: GRADES,
      withdrawalErase: ERASE,
      inquiries: INQUIRIES,
      shopImages: SHOP_IMAGES,
      pushQueue: PUSHES,
    });
    expect(state.send).toHaveBeenCalledWith('db', NOW, {
      dueAt: NOW,
      hasTime: expect.any(Function),
    });
  });

  it('같은 서버 시각으로 지우기 네 가지를 먼저 하고, 새 매물 알림, 수신 동의 확인 알림(#535), 수수료 등급 알림(X-210)을 넣은 뒤 푸시를 보낸다', async () => {
    await POST(request('Bearer cron-secret-test'));
    expect(state.order).toEqual([
      'cleanUp',
      'erase',
      'inquiries',
      'shopImages',
      'send',
      'recheck',
      'grades',
      'drain',
    ]);
    const time = { hasTime: expect.any(Function) };
    expect(state.cleanUp).toHaveBeenCalledWith('db', NOW, time);
    expect(state.erase).toHaveBeenCalledWith('db', NOW, time);
    expect(state.inquiries).toHaveBeenCalledWith('db', NOW, time);
    expect(state.shopImages).toHaveBeenCalledWith('db', NOW, time);
    expect(state.recheck).toHaveBeenCalledWith('db', NOW, time);
    expect(state.grades).toHaveBeenCalledWith('db', NOW, time);
    expect(state.drain).toHaveBeenCalledWith('db', NOW, time);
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
    expect(state.grades).not.toHaveBeenCalled();
    expect(state.drain).not.toHaveBeenCalled();
    expect(state.erase).not.toHaveBeenCalled();
    expect(state.inquiries).not.toHaveBeenCalled();
    expect(state.shopImages).not.toHaveBeenCalled();
  });
});

describe('하나가 실패해도 나머지는 한다 (#1023 서-9)', () => {
  const RESULTS = {
    businessDocs: CLEANUP,
    withdrawalErase: ERASE,
    inquiries: INQUIRIES,
    shopImages: SHOP_IMAGES,
    digest: SUMMARY,
    consentRecheck: RECHECK,
    feeGradeNotices: GRADES,
    pushQueue: PUSHES,
  };
  const ALL = [
    'cleanUp',
    'erase',
    'inquiries',
    'shopImages',
    'send',
    'recheck',
    'grades',
    'drain',
  ] as const;

  it.each([
    ['등록증 지우기', 'cleanUp', 'businessDocs'],
    ['탈퇴 개인정보 지우기', 'erase', 'withdrawalErase'],
    ['문의 정리', 'inquiries', 'inquiries'],
    ['쓰이지 않는 사진 지우기', 'shopImages', 'shopImages'],
    ['새 매물 알림', 'send', 'digest'],
    ['수신 동의 확인 알림', 'recheck', 'consentRecheck'],
    ['수수료 등급 알림', 'grades', 'feeGradeNotices'],
    ['푸시 보내기', 'drain', 'pushQueue'],
  ] as const)('%s만 실패하면 나머지 일곱 가지는 하고 실패로 남긴다', async (_, name, key) => {
    state[name].mockRejectedValueOnce(new Error('read failed'));
    await expect(POST(request('Bearer cron-secret-test'))).rejects.toMatchObject({
      message: `${key} Error: read failed`,
      summary: { ...RESULTS, [key]: { stepError: 'Error: read failed' } },
    });
    expect(state.order).toEqual(ALL.filter((step) => step !== name));
  });

  it('지우기 네 가지는 시작하고 25초까지만 같이 쓴다', async () => {
    vi.useFakeTimers();
    try {
      await POST(request('Bearer cron-secret-test'));
      for (const cleanup of [state.cleanUp, state.erase, state.inquiries, state.shopImages]) {
        expect(cleanup.mock.lastCall![2].hasTime()).toBe(true);
      }
      vi.advanceTimersByTime(24_999);
      expect(state.cleanUp.mock.lastCall![2].hasTime()).toBe(true);
      vi.advanceTimersByTime(1);
      for (const cleanup of [state.cleanUp, state.erase, state.inquiries, state.shopImages]) {
        expect(cleanup.mock.lastCall![2].hasTime()).toBe(false);
      }
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('알림에 쓰는 시간 (NOTI-28, #1023 서-18)', () => {
  /** 알림 네 가지에 넘긴 hasTime이 모두 같은 답을 하는지 보고 그 답을 준다 */
  const canNotify = () => {
    const answers = [state.send, state.recheck, state.grades, state.drain].map((work) =>
      work.mock.lastCall![2].hasTime(),
    );
    expect(new Set(answers).size).toBe(1);
    return answers[0];
  };

  it('작업을 시작하고 35초까지만 알림을 넣고 보낸다. 50초가 되기 전에 하던 묶음을 끝낼 시간을 남긴다', async () => {
    vi.useFakeTimers();
    try {
      await POST(request('Bearer cron-secret-test'));
      vi.advanceTimersByTime(34_999);
      expect(canNotify()).toBe(true);
      vi.advanceTimersByTime(1);
      expect(canNotify()).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it('리마인드 작업 뒤에 이어서 돌면 앞에서 쓴 시간을 뺀다', async () => {
    vi.useFakeTimers();
    try {
      // 가짜 시계는 0에서 시작하므로, 시작한 때가 0이 아니어야 뺐는지 알 수 있다
      vi.advanceTimersByTime(5_000);
      const started = performance.now();
      vi.advanceTimersByTime(20_000);
      await runSlotDigestJob('db' as never, NOW, { started });
      vi.advanceTimersByTime(14_999);
      expect(canNotify()).toBe(true);
      vi.advanceTimersByTime(1);
      expect(canNotify()).toBe(false);
    } finally {
      vi.useRealTimers();
    }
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
    const hasTime = expect.any(Function);
    expect(state.send).toHaveBeenLastCalledWith('db', NOW, { dueAt: NOW, hasTime });

    history.runs = [
      { startedAt: at(11), summary: { paused: true } },
      { startedAt: at(10), summary: { paused: true } },
      { startedAt: new Date('2026-11-09T04:00:00.000Z'), summary: { digest: SUMMARY } },
    ];
    await POST(request('Bearer cron-secret-test'));
    expect(state.send).toHaveBeenLastCalledWith('db', NOW, { dueAt: at(10), hasTime });
  });

  it('오늘 다 보내지 못한 차례에 이어서 하면 그 첫 차례를 넘긴다(NOTI-28)', async () => {
    const first = new Date('2026-11-12T03:55:00.000Z');
    history.runs = [
      { startedAt: first, summary: { digest: { ...SUMMARY, left: 701 } } },
      { startedAt: at(11), summary: { digest: SUMMARY } },
    ];
    await POST(request('Bearer cron-secret-test'));
    expect(state.send).toHaveBeenLastCalledWith('db', NOW, {
      dueAt: first,
      hasTime: expect.any(Function),
    });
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
    expect(state.grades).not.toHaveBeenCalled();
    expect(state.drain).not.toHaveBeenCalled();
    expect(state.erase).not.toHaveBeenCalled();
    expect(state.inquiries).not.toHaveBeenCalled();
    expect(state.shopImages).not.toHaveBeenCalled();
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
