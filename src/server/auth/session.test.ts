// 로그인 시작·로그아웃·계정 전환 (#47 3장). Supabase·쿠키·화면 이동은 가짜로 바꿔서 DB 없이 돈다.

import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { CurrentAccount } from './current-account';
import { signInWithProvider, signOut, switchAccountMode } from './session';

const state = vi.hoisted(() => ({
  origin: 'http://localhost:3000' as string | null,
  userId: null as string | null,
  account: null as Partial<CurrentAccount> | null,
  cookieSet: vi.fn(),
  cookieDelete: vi.fn(),
  signInWithOAuth: vi.fn(),
  signOut: vi.fn(),
}));

vi.mock('next/headers', () => ({
  headers: async () => ({ get: (name: string) => (name === 'origin' ? state.origin : null) }),
  cookies: async () => ({
    get: () => undefined,
    getAll: () =>
      [
        'sb-abc-auth-token.0',
        'sb-abc-auth-token.1',
        'sb-abc-auth-token-code-verifier',
        'other',
      ].map((name) => ({ name, value: 'x' })),
    set: state.cookieSet,
    delete: state.cookieDelete,
  }),
}));
vi.mock('next/navigation', () => ({
  redirect: (url: string) => {
    throw new Error(`redirect:${url}`);
  },
}));
vi.mock('@/server/supabase/server', () => ({
  createSupabaseServerClient: async () => ({
    auth: { signInWithOAuth: state.signInWithOAuth, signOut: state.signOut },
  }),
}));
vi.mock('@/db', () => ({ getDb: () => ({}) }));
vi.mock('./current-account', () => ({
  checkSessionUser: async () => ({
    user: state.userId ? { userId: state.userId, name: null } : null,
    unchecked: false,
  }),
  loadAccount: async () => state.account,
}));

beforeEach(() => {
  state.origin = 'http://localhost:3000';
  state.userId = null;
  state.account = null;
  vi.clearAllMocks();
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

describe('signInWithProvider', () => {
  it('고른 모드·돌아갈 주소·로그인 방식을 콜백 주소에 붙여 카카오·구글 로그인 화면으로 보낸다', async () => {
    state.signInWithOAuth.mockResolvedValue({ data: { url: 'https://kauth.example/a' } });

    await expect(
      signInWithProvider({ provider: 'kakao', mode: 'owner', next: '/owner/slots' }),
    ).rejects.toThrow('redirect:https://kauth.example/a');
    expect(state.signInWithOAuth).toHaveBeenCalledWith({
      provider: 'kakao',
      options: {
        redirectTo:
          'http://localhost:3000/api/auth/callback?mode=owner&next=%2Fowner%2Fslots&provider=kakao',
      },
    });
  });

  it('운영자 입구에서는 운영자 모드로 시작하고, 돌아갈 주소가 없으면 운영자 첫 화면(#372)', async () => {
    state.signInWithOAuth.mockResolvedValue({ data: { url: 'https://kauth.example/c' } });

    await expect(signInWithProvider({ provider: 'kakao', mode: 'admin' })).rejects.toThrow(
      'redirect:https://kauth.example/c',
    );
    expect(state.signInWithOAuth).toHaveBeenCalledWith({
      provider: 'kakao',
      options: {
        redirectTo:
          'http://localhost:3000/api/auth/callback?mode=admin&next=%2Fadmin&provider=kakao',
      },
    });
  });

  it('다른 사이트 주소는 돌아갈 주소로 쓰지 않는다(고객 기본 /home, #215)', async () => {
    state.signInWithOAuth.mockResolvedValue({ data: { url: 'https://accounts.example/b' } });

    await expect(
      signInWithProvider({ provider: 'google', mode: 'customer', next: '//evil.example' }),
    ).rejects.toThrow('redirect:');
    expect(state.signInWithOAuth.mock.calls[0][0].options.redirectTo).toBe(
      'http://localhost:3000/api/auth/callback?mode=customer&next=%2Fhome&provider=google',
    );
  });

  it('네이버는 Supabase 커스텀 제공자 custom:naver로 시작한다(W21)', async () => {
    state.signInWithOAuth.mockResolvedValue({ data: { url: 'https://nid.example/d' } });

    await expect(signInWithProvider({ provider: 'naver', mode: 'customer' })).rejects.toThrow(
      'redirect:https://nid.example/d',
    );
    expect(state.signInWithOAuth.mock.calls[0][0].provider).toBe('custom:naver');
    // 최근 로그인 표시는 화면의 버튼 이름(naver)으로 기억한다(AUTH-15)
    expect(state.signInWithOAuth.mock.calls[0][0].options.redirectTo).toBe(
      'http://localhost:3000/api/auth/callback?mode=customer&next=%2Fhome&provider=naver',
    );
  });

  it('지원하지 않는 로그인 방법이면 INVALID_INPUT', async () => {
    const result = await signInWithProvider({
      provider: 'toss' as 'kakao',
      mode: 'customer',
    });
    expect(result.ok || result.error.code).toBe('INVALID_INPUT');
    expect(state.signInWithOAuth).not.toHaveBeenCalled();
  });

  it('로그인을 시작하지 못하면 LOGIN_UNAVAILABLE', async () => {
    state.signInWithOAuth.mockResolvedValue({ data: { url: null }, error: new Error('down') });
    const result = await signInWithProvider({ provider: 'google', mode: 'customer' });
    expect(result.ok || result.error.code).toBe('LOGIN_UNAVAILABLE');

    state.origin = null;
    const noOrigin = await signInWithProvider({ provider: 'google', mode: 'customer' });
    expect(noOrigin.ok || noOrigin.error.code).toBe('LOGIN_UNAVAILABLE');
  });
});

describe('signOut', () => {
  it('이 브라우저의 로그인만 끝내고 계정 모드·가입 직후 안내 쿠키를 지운다', async () => {
    state.signOut.mockResolvedValue({ error: null });
    expect(await signOut()).toEqual({ ok: true, data: null });
    expect(state.signOut).toHaveBeenCalledWith({ scope: 'local' });
    expect(state.cookieDelete).toHaveBeenCalledWith('account_mode');
    expect(state.cookieDelete).toHaveBeenCalledWith('marketing_consent_notice');
  });

  // 이 브라우저에 남은 로그인 쿠키까지 지운 것. 다른 쿠키는 그대로 둔다
  const DELETED_ALL = [
    ['account_mode'],
    ['marketing_consent_notice'],
    ['sb-abc-auth-token.0'],
    ['sb-abc-auth-token.1'],
  ];

  it('로그인 서버가 실패로 답해도 이 브라우저의 로그인 쿠키를 지우고 로그아웃한다(AUTH-26)', async () => {
    state.signOut.mockResolvedValue({ error: new Error('down') });
    expect(await signOut()).toEqual({ ok: true, data: null });
    expect(state.cookieDelete.mock.calls).toEqual(DELETED_ALL);
  });

  it('로그인 서버가 답하지 않으면 정한 시간(5초)까지만 기다리고 이 브라우저의 로그인 쿠키를 지운다(AUTH-26)', async () => {
    const stop = new AbortController();
    const timeout = vi.spyOn(AbortSignal, 'timeout').mockReturnValue(stop.signal);
    state.signOut.mockReturnValue(new Promise(() => {}));
    const pending = signOut();
    stop.abort();
    expect(await pending).toEqual({ ok: true, data: null });
    expect(timeout).toHaveBeenCalledWith(5000);
    expect(state.cookieDelete.mock.calls).toEqual(DELETED_ALL);
    timeout.mockRestore();
  });
});

describe('switchAccountMode', () => {
  it('로그인하지 않았으면 UNAUTHENTICATED이고 쿠키를 바꾸지 않는다', async () => {
    const result = await switchAccountMode('owner');
    expect(result.ok || result.error.code).toBe('UNAUTHENTICATED');
    expect(state.cookieSet).not.toHaveBeenCalled();
  });

  it('쿠키를 바꾸고 그 모드의 계정이 있는지 알려 준다', async () => {
    state.userId = 'user-1';
    state.account = { customerId: 'customer-1', ownerId: null, shopId: null };

    expect(await switchAccountMode('owner')).toEqual({
      ok: true,
      data: { mode: 'owner', hasAccount: false },
    });
    expect(state.cookieSet).toHaveBeenCalledWith(
      'account_mode',
      'owner',
      expect.objectContaining({ httpOnly: true }),
    );
    expect(await switchAccountMode('customer')).toEqual({
      ok: true,
      data: { mode: 'customer', hasAccount: true },
    });
  });

  it('운영자 모드로는 바꿀 수 없고(운영자 입구로만 들어온다, #372) 이상한 모드 값도 INVALID_INPUT', async () => {
    state.userId = 'user-1';
    let result = await switchAccountMode('admin');
    expect(result.ok || result.error.code).toBe('INVALID_INPUT');
    result = await switchAccountMode('root' as 'owner');
    expect(result.ok || result.error.code).toBe('INVALID_INPUT');
    expect(state.cookieSet).not.toHaveBeenCalled();
  });
});
