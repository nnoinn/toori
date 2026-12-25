// 손님·원장님 화면에 보일 점검 문구(A-117, OPS-22): 배너, [예약하기] 자리, 돈이 움직이는 버튼 자리.
// 문구와 경계 시각은 rules.test.ts, 30초 기억과 읽기 실패는 full-status.test.ts가 자세히 본다. 여기서는 어느 문구가 어디에 이어지는지 본다.

import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import type { OpenMaintenance } from './rules';

const kst = (text: string) => new Date(`2026-12-${text}+09:00`);
const WINDOW: OpenMaintenance = {
  mode: 'payments_only',
  startsAt: kst('20T02:00'),
  endsAt: kst('20T04:00'),
  message: null,
};

const state = vi.hoisted(() => ({ now: new Date(0), window: null as unknown, reads: 0 }));

vi.mock('@/db', () => ({ getDb: () => 'db' }));
vi.mock('@/lib/request-time', () => ({ getRequestNow: async () => state.now }));
vi.mock('./store', () => ({
  readOpenMaintenance: async () => {
    state.reads += 1;
    if (state.window instanceof Error) throw state.window;
    return state.window;
  },
}));

let screen: typeof import('./screen-status');

/** 그 시각에 세 자리에 보이는 문구 */
async function shownAt(now: Date) {
  state.now = now;
  return {
    banner: (await screen.getMaintenanceBanner())?.text ?? null,
    hold: await screen.getHoldPauseLabel(),
    payment: await screen.getPaymentPauseLabel(),
  };
}

beforeEach(async () => {
  // 기억한 값은 서버마다 들고 있어서, 테스트마다 파일을 새로 불러와 처음 상태로 만든다
  vi.resetModules();
  screen = await import('./screen-status');
  state.window = WINDOW;
  state.reads = 0;
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

it('점검 전날에는 배너만, 시작 10분 전부터는 [예약하기] 자리, 시작하면 모든 자리에 보인다', async () => {
  const soon = '12/20(일) 02:00~04:00 결제 점검이 있어요';
  const during = '결제 점검 중이에요 · 04:00까지';
  expect(await shownAt(kst('20T01:49'))).toEqual({ banner: soon, hold: null, payment: null });
  expect(await shownAt(kst('20T01:50'))).toEqual({
    banner: soon,
    hold: '곧 결제 점검을 시작해요 · 04:00까지',
    payment: null,
  });
  expect(await shownAt(kst('20T02:00'))).toEqual({ banner: during, hold: during, payment: during });
  expect(await shownAt(kst('20T04:00'))).toEqual({ banner: null, hold: null, payment: null });
});

it('세 자리가 30초에 한 번 읽은 값을 같이 쓴다(화면을 열 때마다 DB를 읽지 않게)', async () => {
  await shownAt(kst('20T02:00:00'));
  await shownAt(kst('20T02:00:29'));
  expect(state.reads).toBe(1);
  await shownAt(kst('20T02:00:30'));
  expect(state.reads).toBe(2);
});

it('점검이 없거나 DB를 읽지 못하면 아무것도 보이지 않고 화면은 그대로 열린다', async () => {
  const nothing = { banner: null, hold: null, payment: null };
  state.window = null;
  expect(await shownAt(kst('20T02:00'))).toEqual(nothing);
  state.window = new Error('db');
  expect(await shownAt(kst('20T03:00'))).toEqual(nothing);
});

it('배너는 만든 서버 시각과, 열어 둔 화면이 스스로 새로 읽을 다음 시각을 같이 넘긴다(#1053)', async () => {
  const refreshAtOf = async (now: Date) => {
    state.now = now;
    const banner = await screen.getMaintenanceBanner();
    expect(banner?.serverNow).toBe(now.toISOString());
    return banner?.refreshAt;
  };
  expect(await refreshAtOf(kst('20T01:00'))).toBe(kst('20T01:50').toISOString());
  expect(await refreshAtOf(kst('20T01:50'))).toBe(kst('20T02:00').toISOString());
  expect(await refreshAtOf(kst('20T02:00'))).toBe(kst('20T04:00').toISOString());

  // 알릴 때가 아니면 배너 자체가 없다. 빈 띠가 공지 띠 자리를 차지하지 않는다
  for (const now of [kst('19T01:59'), kst('20T04:00')]) {
    state.now = now;
    expect(await screen.getMaintenanceBanner()).toBeNull();
  }

  // 비상 스위치는 언제 끝날지 몰라서 스스로 새로 읽지 않는다
  vi.stubEnv('MAINTENANCE_MODE', 'payments_only');
  expect(await refreshAtOf(kst('20T02:00'))).toBeNull();
});

it('비상 스위치로 켜면 DB를 읽지 않고 끝 시각 없이 알린다', async () => {
  vi.stubEnv('MAINTENANCE_MODE', 'payments_only');
  const during = '결제 점검 중이에요';
  expect(await shownAt(kst('10T00:00'))).toEqual({ banner: during, hold: during, payment: during });
  expect(state.reads).toBe(0);
});
