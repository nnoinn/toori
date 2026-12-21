// 지금 점검 상태 읽기(A-117, OPS-22): 비상 스위치 → DB → 마지막으로 읽은 값 → 평소처럼 열기 순서.
// 마지막으로 읽은 값은 서버마다 들고 있어서, 테스트마다 파일을 새로 불러와 처음 상태로 만든다

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { MaintenanceWindow } from './rules';

const STARTS = new Date('2026-12-20T02:00:00+09:00');
const ENDS = new Date('2026-12-20T04:00:00+09:00');
const DURING = new Date('2026-12-20T03:00:00+09:00');
const WINDOW: MaintenanceWindow = { mode: 'payments_only', startsAt: STARTS, endsAt: ENDS };
const ACTIVE = { mode: 'payments_only', upcoming: false, endsAt: ENDS };
const SWITCHED = { upcoming: false, endsAt: null };

const state = vi.hoisted(() => ({
  window: null as unknown,
  reads: [] as unknown[],
  error: null as Error | null,
  dbError: null as Error | null,
}));

vi.mock('@/db', () => ({
  getDb: () => {
    if (state.dbError) throw state.dbError;
    return 'db';
  },
}));
vi.mock('./store', () => ({
  readOpenMaintenance: async (db: unknown) => {
    state.reads.push(db);
    if (state.error) throw state.error;
    return state.window;
  },
}));

let status: typeof import('./status');
let logged: ReturnType<typeof vi.spyOn>;

beforeEach(async () => {
  vi.resetModules();
  status = await import('./status');
  state.window = WINDOW;
  state.reads = [];
  state.error = null;
  state.dbError = null;
  logged = vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe('DB에서 읽기', () => {
  it('점검 중이면 결제와 새 홀딩을 모두 막고, 점검이 없으면 막지 않는다', async () => {
    expect(await status.getPaymentPause(DURING)).toEqual(ACTIVE);
    expect(await status.getHoldPause(DURING)).toEqual(ACTIVE);
    state.window = null;
    expect(await status.getPaymentPause(DURING)).toBeNull();
    expect(await status.getHoldPause(DURING)).toBeNull();
    expect(logged).not.toHaveBeenCalled();
  });

  it('시작 전 10분 동안은 새 홀딩만 막고 결제는 열어 둔다(홀딩 중인 손님이 결제를 끝낸다)', async () => {
    const soon = new Date(STARTS.getTime() - 5 * 60 * 1000);
    expect(await status.getHoldPause(soon)).toEqual({ ...ACTIVE, upcoming: true });
    expect(await status.getPaymentPause(soon)).toBeNull();
  });

  it('부를 때마다 새로 읽어서 [지금 시작]·[지금 끝내기]가 바로 먹힌다', async () => {
    state.window = null;
    expect(await status.getPaymentPause(DURING)).toBeNull();
    state.window = WINDOW;
    expect(await status.getPaymentPause(DURING)).toEqual(ACTIVE);
    state.window = null;
    expect(await status.getPaymentPause(DURING)).toBeNull();
    expect(state.reads).toEqual(['db', 'db', 'db']);
  });
});

describe('DB를 읽지 못할 때 (12/17 nnoinn)', () => {
  it('읽은 적이 없으면 평소처럼 열고 로그를 남긴다', async () => {
    state.error = new Error('boom');
    expect(await status.getPaymentPause(DURING)).toBeNull();
    expect(await status.getHoldPause(DURING)).toBeNull();
    expect(logged).toHaveBeenCalledTimes(2);
  });

  it('마지막으로 읽은 점검을 쓰고, 그 점검의 끝 시각이 되면 저절로 연다', async () => {
    await status.getPaymentPause(DURING);
    state.error = new Error('boom');
    expect(await status.getPaymentPause(DURING)).toEqual(ACTIVE);
    expect(await status.getPaymentPause(ENDS)).toBeNull();
  });

  it('점검 시작 전에 읽어 둔 예약도 시작 시각이 되면 막는다', async () => {
    expect(await status.getPaymentPause(new Date('2026-12-19T12:00:00+09:00'))).toBeNull();
    state.error = new Error('boom');
    expect(await status.getPaymentPause(DURING)).toEqual(ACTIVE);
  });

  it('마지막으로 읽었을 때 점검이 없었으면 연다', async () => {
    await status.getPaymentPause(DURING);
    state.window = null;
    await status.getPaymentPause(DURING);
    state.error = new Error('boom');
    expect(await status.getPaymentPause(DURING)).toBeNull();
  });

  it('DB에 접속하지 못해도 같다', async () => {
    await status.getPaymentPause(DURING);
    state.dbError = new Error('no url');
    expect(await status.getPaymentPause(DURING)).toEqual(ACTIVE);
  });

  it('로그에 오류 내용(주소 등)을 남기지 않는다', async () => {
    state.error = new Error('postgres://secret');
    await status.getPaymentPause(DURING);
    expect(logged).toHaveBeenCalled();
    expect(JSON.stringify(logged.mock.calls)).not.toContain('secret');
  });
});

describe('비상 스위치 MAINTENANCE_MODE', () => {
  it.each(['payments_only', 'full'] as const)(
    '%s면 DB를 읽지 않고 결제와 새 홀딩을 모두 막는다',
    async (mode) => {
      vi.stubEnv('MAINTENANCE_MODE', mode);
      state.window = null;
      state.error = new Error('boom');
      expect(await status.getPaymentPause(DURING)).toEqual({ mode, ...SWITCHED });
      expect(await status.getHoldPause(DURING)).toEqual({ mode, ...SWITCHED });
      expect(state.reads).toEqual([]);
    },
  );

  it('DB의 점검보다 먼저 본다', async () => {
    vi.stubEnv('MAINTENANCE_MODE', 'full');
    expect(await status.getPaymentPause(DURING)).toEqual({ mode: 'full', ...SWITCHED });
  });

  it('비어 있거나 공백뿐이면 꺼진 것이라 DB를 본다', async () => {
    vi.stubEnv('MAINTENANCE_MODE', ' ');
    expect(await status.getPaymentPause(DURING)).toEqual(ACTIVE);
    expect(logged).not.toHaveBeenCalled();
  });

  it('모르는 값이면 무시하고 DB를 보며, 값은 빼고 로그를 남긴다', async () => {
    vi.stubEnv('MAINTENANCE_MODE', 'stop-everything');
    state.window = null;
    expect(await status.getPaymentPause(DURING)).toBeNull();
    expect(logged).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(logged.mock.calls)).not.toContain('stop-everything');
  });
});

describe('maintenanceFail', () => {
  it('화면이 그대로 보여 줄 문구와 코드로 실패를 만든다', () => {
    const pause = { mode: 'payments_only', upcoming: false, endsAt: ENDS } as const;
    expect(status.maintenanceFail(pause, DURING)).toEqual({
      ok: false,
      error: {
        code: 'MAINTENANCE',
        message: '결제 점검 중이에요. 04:00 뒤에 다시 시도해 주세요.',
      },
    });
  });
});
