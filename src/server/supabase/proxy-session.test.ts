// 화면마다 도는 로그인 확인(AUTH-26, 3-1 공-6). 진짜 Supabase 라이브러리에 가짜 로그인 서버를 붙여서, 서버가 답하지 않거나 고장 나도
// 정한 시간 안에 끝나고 로그인 쿠키를 지우지 않는지 본다. 기다리는 시간은 0.5초(버튼·알림은 0.1초)로 줄여서 본다.

import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  answeringServer,
  type FakeAuthServer,
  loginCookie,
  signedToken,
  silentServer,
} from '../../../tests/auth/fake-auth-server';

const { LIMIT_MS, SHORT_MS, WINDOW_MS } = vi.hoisted(() => ({
  LIMIT_MS: 500,
  SHORT_MS: 100,
  WINDOW_MS: 30_000,
}));
vi.mock('@/server/policy', () => ({
  AUTH_TIMEOUT_MS: LIMIT_MS,
  AUTH_DOWN_ACTION_TIMEOUT_MS: SHORT_MS,
  AUTH_DOWN_WINDOW_MS: WINDOW_MS,
}));

let server: FakeAuthServer | undefined;

let refreshSession: typeof import('./proxy-session').refreshSession;

beforeEach(async () => {
  // 로그인 서버가 답하지 않은 때를 서버가 기억하므로 테스트마다 새로 불러온다
  vi.resetModules();
  ({ refreshSession } = await import('./proxy-session'));
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY', 'test-key');
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  server?.close();
  server = undefined;
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

const seconds = () => Math.floor(Date.now() / 1000);

/** 화면을 열거나(GET) 버튼을 누른다(POST). 걸린 시간(ms)과 결과를 돌려준다 */
async function open(authServer: FakeAuthServer, cookie?: string, method = 'GET') {
  server = authServer;
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', authServer.url);
  const startedAt = performance.now();
  const result = await refreshSession(
    new NextRequest('https://toori.kr/home', { method, headers: cookie ? { cookie } : {} }),
  );
  return { ...result, tookMs: performance.now() - startedAt };
}

/** 화면이 받는 요청 머리글(NextResponse.next가 넘긴 것) */
const passedOn = (response: Response, name: string) =>
  response.headers.get(`x-middleware-request-${name}`);

async function expired(kid: string) {
  const expiresAt = seconds() - 60;
  const { token } = await signedToken({ userId: 'user-1', kid, expiresAt });
  return loginCookie(token, expiresAt);
}

describe('로그인 서버가 답하지 않거나 고장 났을 때', () => {
  it.each([
    ['답하지 않으면', () => silentServer()],
    ['503을 바로 주면(라이브러리가 25초 동안 다시 시도한다)', () => answeringServer(503, {})],
  ])('토큰이 만료된 사람: %s 정한 시간에 멈추고 확인 못 함이다', async (_case, start) => {
    const cookie = await expired('expired');
    const { response, userId, unchecked, tookMs } = await open(await start(), cookie);
    expect({ userId, unchecked }).toEqual({ userId: null, unchecked: true });
    expect(tookMs).toBeGreaterThan(LIMIT_MS - 50);
    expect(tookMs).toBeLessThan(LIMIT_MS + 1000);
    // 로그인 쿠키를 지우지 않고, 화면에는 확인하지 못했다고 알린다
    expect(response.headers.get('set-cookie')).toBeNull();
    expect(passedOn(response, 'cookie')).toBe(cookie);
    expect(passedOn(response, 'x-login-unchecked')).toBe('1');
  });

  it('멈춘 뒤에는 로그인 서버를 더 부르지 않는다', async () => {
    const broken = await answeringServer(503, {});
    await open(broken, await expired('stopped'));
    const calls = broken.calls();
    // 다시 시도 간격은 0.2초, 0.4초, 0.8초로 늘어난다
    await new Promise((resolve) => setTimeout(resolve, 1200));
    expect(broken.calls()).toBe(calls);
  });

  it('토큰이 멀쩡해도 서명 키를 받지 못하면 확인 못 함이다', async () => {
    const expiresAt = seconds() + 3600;
    const { token } = await signedToken({ userId: 'user-1', kid: 'no-key', expiresAt });
    const result = await open(await silentServer(), loginCookie(token, expiresAt));
    expect({ userId: result.userId, unchecked: result.unchecked }).toEqual({
      userId: null,
      unchecked: true,
    });
    expect(result.tookMs).toBeLessThan(LIMIT_MS + 1000);
  });
});

describe('답하지 않은 직후의 버튼·알림 요청 (브라우저가 한 번에 하나씩 보낸다)', () => {
  it('화면을 열다가 답이 없었으면 뒤따르는 버튼·알림 요청은 짧게만 기다리고, 화면은 늘 끝까지 기다린다', async () => {
    const cookie = await expired('queue');
    const silent = await silentServer();
    await open(silent, cookie);
    for (let i = 0; i < 2; i += 1) {
      const action = await open(silent, cookie, 'POST');
      expect(action.unchecked).toBe(true);
      expect(action.tookMs).toBeLessThan(LIMIT_MS - 50);
    }
    expect((await open(silent, cookie)).tookMs).toBeGreaterThan(LIMIT_MS - 50);
  });

  it('처음 답이 없을 때와 시간이 지난 뒤에는 버튼·알림 요청도 끝까지 기다린다', async () => {
    const cookie = await expired('window');
    const silent = await silentServer();
    expect((await open(silent, cookie, 'POST')).tookMs).toBeGreaterThan(LIMIT_MS - 50);
    const now = Date.now.bind(Date);
    let passedMs = WINDOW_MS - 5000;
    vi.spyOn(Date, 'now').mockImplementation(() => now() + passedMs);
    // 짧게 기다린 요청은 기억하는 시간을 늘리지 않는다
    expect((await open(silent, cookie, 'POST')).tookMs).toBeLessThan(LIMIT_MS - 50);
    passedMs = WINDOW_MS;
    expect((await open(silent, cookie, 'POST')).tookMs).toBeGreaterThan(LIMIT_MS - 50);
  });

  it('그 사이 로그인 서버가 돌아오면 버튼·알림 요청도 바로 로그인한 사람으로 본다', async () => {
    const silent = await silentServer();
    await open(silent, await expired('back'));
    silent.close();
    const expiresAt = seconds() + 3600;
    const { token, jwks } = await signedToken({ userId: 'user-1', kid: 'back-again', expiresAt });
    const action = await open(
      await answeringServer(200, jwks),
      loginCookie(token, expiresAt),
      'POST',
    );
    expect(action).toMatchObject({ userId: 'user-1', unchecked: false });
  });
});

describe('로그인 서버가 답할 때', () => {
  it('토큰이 맞으면 로그인한 사람이다', async () => {
    const expiresAt = seconds() + 3600;
    const { token, jwks } = await signedToken({ userId: 'user-1', kid: 'good', expiresAt });
    const result = await open(await answeringServer(200, jwks), loginCookie(token, expiresAt));
    expect({ userId: result.userId, unchecked: result.unchecked }).toEqual({
      userId: 'user-1',
      unchecked: false,
    });
    expect(passedOn(result.response, 'x-login-unchecked')).toBeNull();
  });

  it('갱신을 거절하면(다른 곳에서 로그아웃) 확인 못 함이 아니라 로그인 안 함이고 쿠키를 지운다', async () => {
    const rejected = await answeringServer(400, { code: 'refresh_token_not_found', message: 'x' });
    const result = await open(rejected, await expired('rejected'));
    expect({ userId: result.userId, unchecked: result.unchecked }).toEqual({
      userId: null,
      unchecked: false,
    });
    expect(result.response.headers.get('set-cookie')).toContain('sb-127-auth-token=;');
  });

  it('로그인하지 않은 사람은 로그인 서버를 부르지 않고 바로 끝난다', async () => {
    const silent = await silentServer();
    const result = await open(silent);
    expect({ userId: result.userId, unchecked: result.unchecked }).toEqual({
      userId: null,
      unchecked: false,
    });
    expect(silent.calls()).toBe(0);
  });
});
