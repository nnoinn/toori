// proxy (#47 3장, #303): 팀 접속 코드 잠금이 로그인 세션 갱신보다 먼저 도는지, 잠금 중 검색 차단 머리말이 붙는지,
// 전체 점검(A-117) 때 무엇을 503으로 막고 무엇을 열어 두는지.
// 로그인 세션 갱신(Supabase)과 점검 표 읽기(DB)는 가짜로 바꾼다.
// 읽은 점검은 30초 동안 기억하므로, 테스트마다 proxy를 새로 불러와 처음 상태로 만든다.

import { unstable_doesMiddlewareMatch as runsProxy } from 'next/experimental/testing/server';
import { NextRequest, NextResponse } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { siteAccessToken } from '@/lib/site-lock';
import { ACCOUNT_MODE_COOKIE } from '@/server/auth/account-mode';

import { config } from './proxy';

const refreshSession = vi.hoisted(() => vi.fn());
vi.mock('@/server/supabase/proxy-session', () => ({ refreshSession }));

const readOpenMaintenance = vi.hoisted(() => vi.fn());
vi.mock('@/db', () => ({ getDb: () => 'db' }));
vi.mock('@/server/maintenance/store', () => ({ readOpenMaintenance }));

let proxy: typeof import('./proxy').proxy;

// 테스트용 코드. 실제 팀 접속 코드는 Vercel에만 있다
const CODE = 'green wind blue river';
const ORIGIN = 'https://toori.kr';

function visit(
  path: string,
  {
    cookie,
    method = 'GET',
    accountMode,
    accept,
    action,
  }: {
    cookie?: string;
    method?: string;
    accountMode?: string;
    accept?: string;
    action?: string;
  } = {},
) {
  const cookies = [
    ...(cookie ? [`site_access=${cookie}`] : []),
    ...(accountMode ? [`${ACCOUNT_MODE_COOKIE}=${accountMode}`] : []),
  ];
  return proxy(
    new NextRequest(new URL(path, ORIGIN), {
      method,
      headers: {
        ...(cookies.length > 0 ? { cookie: cookies.join('; ') } : {}),
        ...(accept ? { accept } : {}),
        ...(action ? { 'next-action': action } : {}),
      },
    }),
  );
}

beforeEach(async () => {
  vi.resetModules();
  ({ proxy } = await import('./proxy'));
  vi.stubEnv('MAINTENANCE_MODE', '');
  // 끝나지 않은 점검이 없다
  readOpenMaintenance.mockResolvedValue(null);
  // 로그인하지 않은 사람으로 세션 갱신을 마친 것처럼 한다
  refreshSession.mockImplementation(async (request: NextRequest) => ({
    response: NextResponse.next({ request }),
    userId: null,
  }));
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  refreshSession.mockReset();
  readOpenMaintenance.mockReset();
});

describe('잠금이 꺼져 있을 때(SITE_LOCK_CODE 없음, 로컬)', () => {
  beforeEach(() => {
    vi.stubEnv('SITE_LOCK_CODE', '');
  });

  it('지금처럼 세션을 갱신하고 화면을 보여주며, 검색 차단 머리말을 붙이지 않는다', async () => {
    const res = await visit('/home');
    expect(refreshSession).toHaveBeenCalledTimes(1);
    expect(res.headers.get('location')).toBeNull();
    expect(res.headers.get('x-robots-tag')).toBeNull();
  });

  it('잠금 화면 주소로 들어오면 가려던 화면으로 보낸다', async () => {
    const res = await visit('/coming-soon?next=%2Fhome');
    expect(res.headers.get('location')).toBe(`${ORIGIN}/home`);
  });
});

describe('잠금이 켜져 있을 때', () => {
  beforeEach(() => {
    vi.stubEnv('SITE_LOCK_CODE', CODE);
  });

  it('입장 쿠키가 없으면 세션을 갱신하지 않고 잠금 화면으로 보낸다', async () => {
    const res = await visit('/slots/abc?from=map');
    expect(refreshSession).not.toHaveBeenCalled();
    expect(res.status).toBe(307);
    expect(res.headers.get('location')).toBe(
      `${ORIGIN}/coming-soon?next=%2Fslots%2Fabc%3Ffrom%3Dmap`,
    );
    expect(res.headers.get('x-robots-tag')).toBe('noindex, nofollow');
  });

  it('잠금 화면은 세션 갱신 없이 그대로 보여준다(코드 입력 POST 포함)', async () => {
    for (const method of ['GET', 'POST']) {
      const res = await visit('/coming-soon?next=%2Fhome', { method });
      expect(res.headers.get('location')).toBeNull();
      expect(res.headers.get('x-middleware-next')).toBe('1');
      expect(res.headers.get('x-robots-tag')).toBe('noindex, nofollow');
    }
    expect(refreshSession).not.toHaveBeenCalled();
  });

  it('입장한 팀원은 지금처럼 세션을 갱신하고 화면을 본다', async () => {
    const res = await visit('/home', { cookie: siteAccessToken(CODE) });
    expect(refreshSession).toHaveBeenCalledTimes(1);
    expect(res.headers.get('location')).toBeNull();
    expect(res.headers.get('x-robots-tag')).toBe('noindex, nofollow');
  });

  it('입장한 뒤에도 원장님·운영자 화면 1차 확인은 그대로다', async () => {
    const cookie = siteAccessToken(CODE);
    const owner = await visit('/owner', { cookie });
    expect(owner.headers.get('location')).toBe(`${ORIGIN}/login?mode=owner&next=%2Fowner`);
    expect(owner.headers.get('x-robots-tag')).toBe('noindex, nofollow');

    // 운영자 화면은 운영자 모드가 아니면 운영자 입구로 보낸다(#372)
    const admin = await visit('/admin', { cookie });
    expect(admin.headers.get('location')).toBe(`${ORIGIN}/admin/login?next=%2Fadmin`);
    expect(admin.headers.get('x-robots-tag')).toBe('noindex, nofollow');
  });

  it('코드를 바꾸면 전에 받은 쿠키로는 들어오지 못한다', async () => {
    const res = await visit('/home', { cookie: siteAccessToken('old team code') });
    expect(refreshSession).not.toHaveBeenCalled();
    expect(res.headers.get('location')).toBe(`${ORIGIN}/coming-soon?next=%2Fhome`);
  });
});

describe('버튼이 서버 함수를 부른 요청 (AUTH-35, #1224)', () => {
  const action = { method: 'POST', action: 'abc' };

  beforeEach(() => {
    vi.stubEnv('SITE_LOCK_CODE', '');
  });

  it('로그인이 풀렸거나 고객으로 바뀌었어도 로그인 화면으로 보내지 않고 서버 함수까지 간다', async () => {
    for (const path of ['/owner/settings/shop', '/admin/notices']) {
      for (const accountMode of [undefined, 'customer']) {
        const res = await visit(path, { ...action, accountMode });
        expect(res.headers.get('location'), path).toBeNull();
        expect(res.headers.get('x-middleware-next'), path).toBe('1');
      }
    }
    // 서버 함수도 갱신된 로그인을 읽어야 해서 세션은 그대로 갱신한다
    expect(refreshSession).toHaveBeenCalledTimes(4);
  });

  it('머리글만 붙여 화면을 여는 요청과 머리글 없는 POST는 지금처럼 로그인 화면으로 보낸다', async () => {
    const login = `${ORIGIN}/login?mode=owner&next=%2Fowner%2Fslots`;
    const opened = await visit('/owner/slots', { action: 'abc' });
    expect(opened.headers.get('location')).toBe(login);
    const posted = await visit('/owner/slots', { method: 'POST' });
    expect(posted.headers.get('location')).toBe(login);
  });

  it('팀 접속 코드를 넣지 않았으면 서버 함수도 잠금 화면에서 막힌다', async () => {
    vi.stubEnv('SITE_LOCK_CODE', CODE);
    const res = await visit('/owner/slots', action);
    expect(refreshSession).not.toHaveBeenCalled();
    expect(res.headers.get('location')).toBe(`${ORIGIN}/coming-soon?next=%2Fowner%2Fslots`);
  });
});

describe('서비스 점검 중 (A-117, OPS-22)', () => {
  const BROWSER = 'text/html,*/*;q=0.8';
  const FULL = {
    mode: 'full',
    startsAt: new Date('2026-12-20T02:00:00+09:00'),
    endsAt: new Date('2026-12-20T04:00:00+09:00'),
    message: '새 기능을 <b>준비</b>하고 있어요.',
  };

  beforeEach(() => {
    vi.stubEnv('SITE_LOCK_CODE', '');
    // 점검이 끝나기 1시간 전
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-20T03:00:00+09:00') });
    readOpenMaintenance.mockResolvedValue(FULL);
  });

  it.each(['/', '/home', '/login?mode=owner', '/slots/abc', '/owner', '/owner/join'])(
    '손님·원장님 화면은 503 안내 한 장이다: %s',
    async (path) => {
      const res = await visit(path, { accept: BROWSER });
      expect(res.status).toBe(503);
      expect(res.headers.get('retry-after')).toBe('3600');
      expect(res.headers.get('cache-control')).toBe('no-store');
      expect(res.headers.get('content-type')).toBe('text/html; charset=utf-8');
      // 다른 화면으로 넘기지(rewrite) 않고 바로 답한다. 넘기면 배포용 빌드가 200으로 바꿔 내보낸다
      expect(res.headers.get('x-middleware-rewrite')).toBeNull();
      const html = await res.text();
      expect(html).toContain('서비스 점검 중이에요');
      expect(html).toContain('04:00에 다시 열어요');
      expect(html).toContain('새 기능을 &lt;b&gt;준비&lt;/b&gt;하고 있어요.');
      // 로그인 서버(Supabase)가 점검 중이어도 안내가 나오게, 세션을 갱신하지 않는다
      expect(refreshSession).not.toHaveBeenCalled();
    },
  );

  it('서버 API와 서버 함수가 아닌 보내기(POST)는 503과 JSON 문구로 답한다', async () => {
    for (const res of [
      await visit('/api/account-mode', { accept: '*/*' }),
      await visit('/home', { method: 'POST', accept: '*/*' }),
    ]) {
      expect(res.status).toBe(503);
      expect(res.headers.get('retry-after')).toBe('3600');
      expect(res.headers.get('cache-control')).toBe('no-store');
      expect(await res.json()).toEqual({
        ok: false,
        error: {
          code: 'MAINTENANCE',
          message: '서비스 점검 중이에요. 04:00 뒤에 다시 시도해 주세요.',
        },
      });
    }
    expect(refreshSession).not.toHaveBeenCalled();
  });

  it('화면에서 부른 서버 함수에는 문구를 글자로만 답한다. 답 종류가 정확히 text/plain이어야 Next.js가 화면에 넘긴다(#1053)', async () => {
    const res = await visit('/slots/1', {
      method: 'POST',
      accept: 'text/x-component',
      action: 'action-id',
    });
    expect(res.status).toBe(503);
    expect(res.headers.get('content-type')).toBe('text/plain');
    expect(res.headers.get('retry-after')).toBe('3600');
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(await res.text()).toBe('서비스 점검 중이에요. 04:00 뒤에 다시 시도해 주세요.');
    expect(refreshSession).not.toHaveBeenCalled();
  });

  it('비상 스위치로 켜면 DB를 읽지 않고 막고, 다시 여는 시각 대신 "잠시 뒤"라고 알린다', async () => {
    vi.stubEnv('MAINTENANCE_MODE', 'full');
    const res = await visit('/home', { accept: BROWSER });
    expect(res.status).toBe(503);
    expect(res.headers.get('retry-after')).toBe('300');
    expect(await res.text()).toContain('잠시 뒤 다시 열어요');
    expect(readOpenMaintenance).not.toHaveBeenCalled();
  });

  it("'결제만 멈춤'이거나 점검이 없거나 DB를 읽지 못하면 화면과 API를 평소처럼 연다", async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const reads = [
      async () => ({ ...FULL, mode: 'payments_only' }),
      async () => null,
      async () => {
        throw new Error('DB');
      },
    ];
    for (const [index, read] of reads.entries()) {
      vi.resetModules();
      ({ proxy } = await import('./proxy'));
      readOpenMaintenance.mockImplementation(read);
      refreshSession.mockClear();
      expect((await visit('/home', { accept: BROWSER })).status).toBe(200);
      expect(refreshSession).toHaveBeenCalledTimes(1);
      const api = await visit('/api/account-mode', { accept: '*/*' });
      expect([index, api.status, api.headers.get('x-middleware-next')]).toEqual([index, 200, '1']);
      // /api는 지금처럼 주소마다 로그인을 확인한다. proxy가 세션을 갱신하지 않는다
      expect(refreshSession).toHaveBeenCalledTimes(1);
    }
    vi.restoreAllMocks();
  });

  it.each(['payments_only', 'full'])(
    '%s이어도 운영자 로그인 화면은 열려 있고, 운영자로 들어온 사람은 운영자 화면을 본다',
    async (mode) => {
      readOpenMaintenance.mockResolvedValue({ ...FULL, mode });
      expect((await visit('/admin/login')).headers.get('location')).toBeNull();

      refreshSession.mockImplementation(async (request: NextRequest) => ({
        response: NextResponse.next({ request }),
        userId: 'admin-user',
      }));
      for (const path of ['/admin', '/admin/payment-issues']) {
        // 점검 끝내기 같은 운영자 화면의 서버 함수(POST)도 막지 않는다
        for (const method of ['GET', 'POST']) {
          const res = await visit(path, { accountMode: 'admin', method });
          expect([path, res.status, res.headers.get('location')]).toEqual([path, 200, null]);
        }
      }
      const callback = await visit('/api/auth/callback?mode=admin&code=abc', { accept: BROWSER });
      expect(callback.headers.get('x-middleware-next')).toBe('1');
      // 열어 두는 주소는 점검 표도 읽지 않는다. DB가 느려도 운영자 화면이 늦어지지 않게
      expect(readOpenMaintenance).not.toHaveBeenCalled();
    },
  );

  it('팀 접속 코드 잠금이 켜져 있으면 잠금 화면이 먼저다', async () => {
    vi.stubEnv('SITE_LOCK_CODE', CODE);
    const outside = await visit('/home', { accept: BROWSER });
    expect(outside.headers.get('location')).toBe(`${ORIGIN}/coming-soon?next=%2Fhome`);
    expect(readOpenMaintenance).not.toHaveBeenCalled();

    const member = await visit('/home', { cookie: siteAccessToken(CODE), accept: BROWSER });
    expect(member.status).toBe(503);
    expect(member.headers.get('x-robots-tag')).toBe('noindex, nofollow');
  });
});

describe('로그인 서버가 답하지 않을 때 (AUTH-26)', () => {
  beforeEach(() => {
    vi.stubEnv('SITE_LOCK_CODE', '');
    refreshSession.mockImplementation(async (request: NextRequest) => ({
      response: NextResponse.next({ request }),
      userId: null,
      unchecked: true,
    }));
  });

  it.each([
    ['/home', undefined],
    ['/owner', 'owner'],
    ['/owner/join', 'owner'],
    ['/admin/shops', 'admin'],
  ])('%s: 로그인 화면으로 보내지 않고 화면이 안내하게 넘긴다', async (path, accountMode) => {
    const res = await visit(path, { accountMode });
    expect(res.headers.get('location')).toBeNull();
    expect(res.headers.get('x-middleware-next')).toBe('1');
  });

  it('원장님·운영자로 들어온 적이 없는 브라우저는 지금처럼 로그인 화면으로 보낸다', async () => {
    expect((await visit('/owner')).headers.get('location')).toBe(
      `${ORIGIN}/login?mode=owner&next=%2Fowner`,
    );
    expect((await visit('/admin')).headers.get('location')).toBe(
      `${ORIGIN}/admin/login?next=%2Fadmin`,
    );
  });
});

describe('proxy가 도는 주소 (matcher)', () => {
  const runs = (path: string) => runsProxy({ config, nextConfig: {}, url: `${ORIGIN}${path}` });

  it('화면과, 웹훅·예약 작업을 뺀 /api에서 돈다', () => {
    for (const path of ['/', '/home', '/owner/slots', '/admin/login', '/api/account-mode']) {
      expect([path, runs(path)]).toEqual([path, true]);
    }
    expect(runs('/api/auth/callback?mode=owner')).toBe(true);
  });

  it('PG 결제 웹훅과 예약 작업은 거치지 않는다. proxy가 잘못돼도 결제 결과를 받게', () => {
    for (const path of ['/api/webhooks/portone', '/api/cron/reminders']) {
      expect([path, runs(path)]).toEqual([path, false]);
    }
  });

  it('안내에 쓰는 로고 같은 정적 파일은 거치지 않는다', () => {
    for (const path of ['/brand/wordmark/toori-wordmark-light.svg', '/sw.js', '/favicon.ico']) {
      expect([path, runs(path)]).toEqual([path, false]);
    }
  });
});
