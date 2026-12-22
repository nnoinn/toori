// 샘플 계정으로 로그인시키는 서버 함수. 쿠키·Supabase·DB는 가짜로 바꾸고, 여는 곳 규칙(sample-login.ts)은 진짜를 쓴다.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { SITE_ACCESS_COOKIE, siteAccessToken } from '@/lib/site-lock';
import { ACCOUNT_MODE_COOKIE } from '@/server/auth/account-mode';
import type { CurrentAccount } from '@/server/auth/current-account';

import { signInWithSampleAccount } from './actions';

const state = vi.hoisted(() => ({
  /** 요청에 들어 있던 쿠키 */
  sent: {} as Record<string, string>,
  /** 개발 DB에서 그 이메일로 찾은 로그인 정보 */
  profiles: [] as { id: string }[],
  account: null as Partial<CurrentAccount> | null,
  cookieSet: vi.fn(),
  cookieDelete: vi.fn(),
  generateLink: vi.fn(),
  verifyOtp: vi.fn(),
}));

vi.mock('next/headers', () => ({
  cookies: async () => ({
    get: (name: string) => (name in state.sent ? { name, value: state.sent[name] } : undefined),
    set: state.cookieSet,
    delete: state.cookieDelete,
  }),
}));
vi.mock('@/server/supabase/admin', () => ({
  createSupabaseAdminClient: () => ({ auth: { admin: { generateLink: state.generateLink } } }),
}));
vi.mock('@/server/supabase/server', () => ({
  createSupabaseServerClient: async () => ({ auth: { verifyOtp: state.verifyOtp } }),
}));
vi.mock('@/db', () => ({
  getDb: () => ({ select: () => ({ from: () => ({ where: async () => state.profiles }) }) }),
}));
vi.mock('@/server/auth/current-account', () => ({ loadAccount: async () => state.account }));

const CUSTOMER = { customerId: 'customer', ownerId: null, shopId: null };
const DESIGNER = { customerId: null, ownerId: 'owner', shopId: 'shop' };
const NO_SHOP = { customerId: null, ownerId: 'owner', shopId: null };

/** 로그인 값을 만들지도, 쿠키를 굽지도 않았는지 */
function expectNoLogin() {
  expect(state.generateLink).not.toHaveBeenCalled();
  expect(state.verifyOtp).not.toHaveBeenCalled();
  expect(state.cookieSet).not.toHaveBeenCalled();
}

beforeEach(() => {
  vi.clearAllMocks();
  state.sent = {};
  state.profiles = [{ id: 'user' }];
  state.account = DESIGNER;
  state.generateLink.mockResolvedValue({
    data: { properties: { hashed_token: 'one-time' } },
    error: null,
  });
  state.verifyOtp.mockResolvedValue({ error: null });
  // 내 컴퓨터의 개발 서버
  vi.stubEnv('VERCEL_ENV', '');
  vi.stubEnv('NODE_ENV', 'development');
  vi.stubEnv('SITE_LOCK_CODE', '');
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => vi.unstubAllEnvs());

describe('signInWithSampleAccount', () => {
  it('운영 주소에서는 서버 함수를 직접 불러도 로그인시키지 않는다', async () => {
    vi.stubEnv('VERCEL_ENV', 'production');
    const result = await signInWithSampleAccount({ key: 'designer-jisu' });
    expect(result).toMatchObject({ ok: false, error: { code: 'SAMPLE_LOGIN_CLOSED' } });
    expectNoLogin();
  });

  it('미리보기에서는 팀 접속 코드를 넣은 사람만 로그인시킨다', async () => {
    vi.stubEnv('VERCEL_ENV', 'preview');
    vi.stubEnv('SITE_LOCK_CODE', '시험 코드');
    const closed = await signInWithSampleAccount({ key: 'designer-jisu' });
    expect(closed).toMatchObject({ ok: false, error: { code: 'SAMPLE_LOGIN_CLOSED' } });
    expectNoLogin();

    state.sent = { [SITE_ACCESS_COOKIE]: siteAccessToken('시험 코드') };
    expect(await signInWithSampleAccount({ key: 'designer-jisu' })).toMatchObject({ ok: true });
  });

  it('목록에 있는 이름만 받는다. 이메일이나 운영자 시드로는 들어갈 수 없다', async () => {
    for (const key of [
      'someone@example.com',
      'designer-jisu@seed.test',
      'admin-a',
      '__proto__',
      '',
    ]) {
      const result = await signInWithSampleAccount({ key });
      expect(result).toMatchObject({ ok: false, error: { code: 'INVALID_INPUT' } });
    }
    expectNoLogin();
  });

  it('개발 DB에 없는 계정이면 로그인 정보를 새로 만들지 않고 알려 준다', async () => {
    state.profiles = [];
    const result = await signInWithSampleAccount({ key: 'designer-jisu' });
    expect(result).toMatchObject({ ok: false, error: { code: 'SAMPLE_ACCOUNT_MISSING' } });
    expectNoLogin();
  });

  it('고른 계정으로 로그인하고 그 계정이 들어가는 쪽으로 바꾼다. 디자이너는 원장님 쪽이다', async () => {
    expect(await signInWithSampleAccount({ key: 'designer-jisu' })).toEqual({
      ok: true,
      data: { to: '/owner' },
    });
    expect(state.generateLink).toHaveBeenCalledWith({
      type: 'magiclink',
      email: 'designer-jisu@seed.test',
    });
    expect(state.verifyOtp).toHaveBeenCalledWith({ type: 'magiclink', token_hash: 'one-time' });
    expect(state.cookieSet).toHaveBeenCalledWith(
      ACCOUNT_MODE_COOKIE,
      'owner',
      expect.objectContaining({ httpOnly: true }),
    );

    state.account = CUSTOMER;
    expect(await signInWithSampleAccount({ key: 'customer-a' })).toEqual({
      ok: true,
      data: { to: '/home' },
    });
    expect(state.cookieSet).toHaveBeenLastCalledWith(
      ACCOUNT_MODE_COOKIE,
      'customer',
      expect.anything(),
    );
  });

  it('주소의 next로 간다. 그 계정이 못 여는 화면이나 다른 사이트 주소면 그 계정의 첫 화면으로 간다', async () => {
    const to = async (next: string) => {
      const result = await signInWithSampleAccount({ key: 'designer-jisu', next });
      return result.ok ? result.data.to : result.error.code;
    };
    expect(await to('/owner/reservations')).toBe('/owner/reservations');
    expect(await to('/me')).toBe('/owner');
    expect(await to('//evil.example')).toBe('/owner');
  });

  it('샵이 없는 계정은 고르는 화면으로, 초대 링크에서 왔으면 그 초대 화면으로 간다 (S-415)', async () => {
    state.account = NO_SHOP;
    expect(await signInWithSampleAccount({ key: 'noshop-a' })).toEqual({
      ok: true,
      data: { to: '/owner/start' },
    });
    expect(await signInWithSampleAccount({ key: 'noshop-a', next: '/owner/invite/token' })).toEqual(
      { ok: true, data: { to: '/owner/invite/token' } },
    );
  });

  it('로그인 값을 만들지 못하거나 확인하지 못하면 계정 종류를 바꾸지 않는다', async () => {
    state.generateLink.mockResolvedValueOnce({ data: null, error: { name: 'AuthApiError' } });
    expect(await signInWithSampleAccount({ key: 'designer-jisu' })).toMatchObject({
      ok: false,
      error: { code: 'LOGIN_FAILED' },
    });
    state.verifyOtp.mockResolvedValueOnce({ error: { name: 'AuthApiError' } });
    expect(await signInWithSampleAccount({ key: 'designer-jisu' })).toMatchObject({
      ok: false,
      error: { code: 'LOGIN_FAILED' },
    });
    expect(state.cookieSet).not.toHaveBeenCalled();
  });
});
