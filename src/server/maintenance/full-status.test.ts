// 프록시가 보는 전체 점검 상태(A-117, OPS-22): 비상 스위치 → 30초 안에 읽은 값 → DB → 마지막으로 읽은 값 → 평소처럼 열기.
// 기억한 값은 서버마다 들고 있어서, 테스트마다 파일을 새로 불러와 처음 상태로 만든다

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { OpenMaintenance } from './rules';

const STARTS = new Date('2026-12-20T02:00:00+09:00');
const ENDS = new Date('2026-12-20T04:00:00+09:00');
const DURING = new Date('2026-12-20T03:00:00+09:00');
const FULL: OpenMaintenance = { mode: 'full', startsAt: STARTS, endsAt: ENDS, message: '점검해요' };
const ACTIVE = { endsAt: ENDS, message: '점검해요' };
const after = (ms: number, from = DURING) => new Date(from.getTime() + ms);

const state = vi.hoisted(() => ({
  reads: 0,
  read: (async () => null) as () => Promise<unknown>,
}));

vi.mock('@/db', () => ({ getDb: () => 'db' }));
vi.mock('./store', () => ({
  readOpenMaintenance: () => {
    state.reads += 1;
    return state.read();
  },
}));

let getFullMaintenance: typeof import('./full-status').getFullMaintenance;
let logged: ReturnType<typeof vi.spyOn>;

const returns = (window: OpenMaintenance | null) => {
  state.read = async () => window;
};
const fails = () => {
  state.read = async () => {
    throw new Error('postgres://secret');
  };
};

beforeEach(async () => {
  vi.resetModules();
  ({ getFullMaintenance } = await import('./full-status'));
  state.reads = 0;
  returns(FULL);
  logged = vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe('DB에서 읽기', () => {
  it('전체 점검 중이면 끝 시각과 안내 문구를, 점검이 없거나 결제만 멈춤이면 null을 준다', async () => {
    expect(await getFullMaintenance(DURING)).toEqual(ACTIVE);
    returns({ ...FULL, mode: 'payments_only' });
    expect(await getFullMaintenance(after(30_000))).toBeNull();
    returns(null);
    expect(await getFullMaintenance(after(60_000))).toBeNull();
    expect(state.reads).toBe(3);
    expect(logged).not.toHaveBeenCalled();
  });

  it('30초에 한 번만 읽는다. 켜고 끄면 30초 안에 반영된다', async () => {
    returns(null);
    expect(await getFullMaintenance(DURING)).toBeNull();
    returns(FULL);
    expect(await getFullMaintenance(after(29_999))).toBeNull();
    expect(state.reads).toBe(1);
    expect(await getFullMaintenance(after(30_000))).toEqual(ACTIVE);
    expect(state.reads).toBe(2);
  });

  it('기억한 값으로도 예약한 시작 시각에 막고 끝 시각에 연다', async () => {
    expect(await getFullMaintenance(after(-1, STARTS))).toBeNull();
    expect(await getFullMaintenance(STARTS)).toEqual(ACTIVE);
    expect(state.reads).toBe(1);
    expect(await getFullMaintenance(after(-1, ENDS))).toEqual(ACTIVE);
    expect(await getFullMaintenance(ENDS)).toBeNull();
    expect(state.reads).toBe(2);
  });

  it('같은 때 들어온 요청은 따로 읽지 않고, 먼저 시작한 읽기를 같이 기다린다', async () => {
    const both = await Promise.all([getFullMaintenance(DURING), getFullMaintenance(after(5))]);
    expect(both).toEqual([ACTIVE, ACTIVE]);
    expect(state.reads).toBe(1);
  });
});

describe('DB를 읽지 못할 때 (12/17 nnoinn)', () => {
  it('읽은 적이 없으면 평소처럼 연다', async () => {
    fails();
    expect(await getFullMaintenance(DURING)).toBeNull();
    expect(logged).toHaveBeenCalledTimes(1);
  });

  it('마지막으로 읽은 점검을 쓰고, 그 점검의 끝 시각이 되면 저절로 연다', async () => {
    await getFullMaintenance(DURING);
    fails();
    expect(await getFullMaintenance(after(30_000))).toEqual(ACTIVE);
    expect(await getFullMaintenance(ENDS)).toBeNull();
    expect(state.reads).toBe(3);
  });

  it('실패해도 30초 동안은 다시 읽지 않는다(모든 화면이 DB를 기다리지 않게)', async () => {
    fails();
    await getFullMaintenance(DURING);
    await getFullMaintenance(after(29_999));
    expect(state.reads).toBe(1);
  });

  it('로그에 오류 내용(주소 등)을 남기지 않는다', async () => {
    fails();
    await getFullMaintenance(DURING);
    expect(logged).toHaveBeenCalled();
    expect(JSON.stringify(logged.mock.calls)).not.toContain('secret');
  });
});

describe('DB가 대답하지 않을 때', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  it('1초만 기다리고 평소처럼 열며, 같은 때 들어온 요청도 1초 넘게 기다리지 않는다', async () => {
    state.read = () => new Promise(() => {});
    const done = vi.fn();
    void getFullMaintenance(DURING).then(done);
    void getFullMaintenance(after(500)).then(done);
    await vi.advanceTimersByTimeAsync(999);
    expect(done).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(done.mock.calls).toEqual([[null], [null]]);

    // 그다음 요청은 바로 지나간다
    expect(await getFullMaintenance(after(1500))).toBeNull();
    expect(state.reads).toBe(1);
    expect(logged).toHaveBeenCalledTimes(1);
  });

  it('늦게 온 대답도 버리지 않고 다음 요청부터 쓴다', async () => {
    let reply: (window: OpenMaintenance) => void = () => {};
    state.read = () => new Promise((resolve) => (reply = resolve));
    const first = getFullMaintenance(DURING);
    await vi.advanceTimersByTimeAsync(1000);
    expect(await first).toBeNull();
    reply(FULL);
    await vi.advanceTimersByTimeAsync(0);
    expect(await getFullMaintenance(after(1100))).toEqual(ACTIVE);
    expect(state.reads).toBe(1);
  });

  it('제때 대답하면 기다리던 시계를 멈춘다(실패 로그가 남지 않는다)', async () => {
    expect(await getFullMaintenance(DURING)).toEqual(ACTIVE);
    await vi.advanceTimersByTimeAsync(5000);
    expect(logged).not.toHaveBeenCalled();
  });
});

describe('비상 스위치 MAINTENANCE_MODE', () => {
  it('full이면 DB를 읽지 않고 막는다. 끝 시각은 모른다', async () => {
    vi.stubEnv('MAINTENANCE_MODE', 'full');
    fails();
    expect(await getFullMaintenance(DURING)).toEqual({ endsAt: null, message: null });
    expect(state.reads).toBe(0);
  });

  it('payments_only면 DB에 전체 점검이 있어도 화면은 연다(DB보다 먼저 본다)', async () => {
    vi.stubEnv('MAINTENANCE_MODE', 'payments_only');
    expect(await getFullMaintenance(DURING)).toBeNull();
    expect(state.reads).toBe(0);
  });

  it('모르는 값이면 무시하고 DB를 본다', async () => {
    vi.stubEnv('MAINTENANCE_MODE', 'on');
    expect(await getFullMaintenance(DURING)).toEqual(ACTIVE);
  });
});
