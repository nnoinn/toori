import { describe, expect, it } from 'vitest';

import { type LoginError, ownerInvitePath } from '@/server/auth/paths';

import {
  continuePath,
  isInviteLogin,
  isPathForMode,
  LOGIN_ERROR_MESSAGES,
  nextForMode,
  parseLoginError,
  parseLoginMode,
  readNextParam,
} from './login-params';

describe('parseLoginMode', () => {
  it('owner만 원장님, 나머지는 모두 고객', () => {
    expect(parseLoginMode('owner')).toBe('owner');
    expect(parseLoginMode(['owner', 'customer'])).toBe('owner');
    for (const value of ['customer', 'OWNER', 'admin', '', undefined]) {
      expect(parseLoginMode(value)).toBe('customer');
    }
  });
});

// 안전한 주소인지는 공통 함수(src/lib/safe-next.ts)가 정하고 그 테스트가 따로 있다. 여기서는 연결만 본다
describe('readNextParam', () => {
  it('없으면 null(모드별 기본 주소로)', () => {
    expect(readNextParam(undefined)).toBeNull();
    expect(readNextParam('')).toBeNull();
  });

  it('우리 사이트 안 주소는 그대로', () => {
    expect(readNextParam('/slots/abc?from=map')).toBe('/slots/abc?from=map');
    expect(readNextParam(['/reservations', 'https://evil.example'])).toBe('/reservations');
  });

  it('다른 사이트 주소는 null', () => {
    expect(readNextParam('https://evil.example')).toBeNull();
    expect(readNextParam('//evil.example')).toBeNull();
  });
});

describe('로그인 실패 이유', () => {
  it('콜백이 보내는 두 가지만 문구로 바꾼다', () => {
    expect(parseLoginError('login_failed')).toBe('login_failed');
    expect(parseLoginError(['email_required', 'login_failed'])).toBe('email_required');
    for (const value of [undefined, '', 'unknown', 'toString', '__proto__', 'constructor']) {
      expect(parseLoginError(value)).toBeNull();
    }
  });

  it('서버의 실패 이유(LoginError)마다 화면 문구가 있다', () => {
    // 서버에 실패 이유가 더해지면 여기서 타입 오류가 나서 문구를 빠뜨리지 않는다
    const messages: Record<LoginError, string> = LOGIN_ERROR_MESSAGES;
    expect(Object.keys(messages).sort()).toEqual(['email_required', 'login_failed']);
    for (const text of Object.values(messages)) expect(text.length).toBeGreaterThan(0);
  });
});

describe('로그인하고 갈 곳: 고른 모드와 next가 맞지 않으면 그 모드의 기본 주소 (#207)', () => {
  it('고객 화면에서 넘어와 원장님을 고르면 /owner', () => {
    expect(nextForMode('owner', '/me')).toBe('/owner');
    expect(nextForMode('owner', '/slots/abc')).toBe('/owner');
    expect(nextForMode('owner', '/')).toBe('/owner');
  });

  it('원장님·운영자 화면에서 넘어와 고객을 고르면 고객 홈', () => {
    expect(nextForMode('customer', '/owner')).toBe('/home');
    expect(nextForMode('customer', '/owner/slots/new')).toBe('/home');
    expect(nextForMode('customer', '/admin/shops')).toBe('/home');
  });

  it('맞으면 보던 화면 그대로', () => {
    expect(nextForMode('customer', '/me')).toBe('/me');
    expect(nextForMode('customer', '/slots/abc?x=1')).toBe('/slots/abc?x=1');
    expect(nextForMode('owner', '/owner/slots/new')).toBe('/owner/slots/new');
    expect(nextForMode('owner', '/owner?tab=1')).toBe('/owner?tab=1');
  });

  it('next가 없으면 그 모드의 기본 주소', () => {
    expect(nextForMode('customer', null)).toBe('/home');
    expect(nextForMode('owner', null)).toBe('/owner');
  });

  it('/owner로 시작하는 다른 이름은 원장님 화면이 아니다', () => {
    expect(isPathForMode('/owners', 'owner')).toBe(false);
    expect(isPathForMode('/owners', 'customer')).toBe(true);
    expect(isPathForMode('/administrator', 'customer')).toBe(true);
  });

  it('원장님·운영자 화면은 주소 맨 앞으로만 가린다', () => {
    // 고객 화면 주소 뒤쪽에 /owner·/admin이 있어도 고객 화면이다
    expect(isPathForMode('/home/list?from=/owner', 'customer')).toBe(true);
    expect(isPathForMode('/home/list?from=/owner', 'owner')).toBe(false);
    expect(isPathForMode('/home/list?from=/admin', 'customer')).toBe(true);
    // /admin 그 자체는 운영자 화면이라 고객 화면이 아니다
    expect(isPathForMode('/admin', 'customer')).toBe(false);
  });
});

// 초대 링크(/owner/invite/토큰)에서 온 로그인(S-415). 로그인 콜백의 afterLoginPath(src/server/auth/paths.test.ts)와 같은 규칙이다
describe('초대에서 온 로그인 (S-415, MEMBER-02)', () => {
  const invite = ownerInvitePath('abc_123-XYZ');

  it('초대 주소에서 원장님 쪽을 고르면 로그인 뒤 초대 화면으로 돌아가고, 고객을 고르면 고객 홈이다', () => {
    expect(readNextParam(invite)).toBe('/owner/invite/abc_123-XYZ');
    expect(nextForMode('owner', invite)).toBe(invite);
    expect(isInviteLogin('owner', invite)).toBe(true);
    expect(nextForMode('customer', invite)).toBe('/home');
    expect(isInviteLogin('customer', invite)).toBe(false);
  });

  it('이미 로그인한 사람이 [원장님으로 계속하기]를 누르면 원장님 쪽 계정이 없어도 입점 신청이 아니라 초대 화면으로 간다', () => {
    expect(continuePath('owner', invite, false)).toBe(invite);
    expect(continuePath('owner', invite, true)).toBe(invite);
  });

  it('초대에서 오지 않았으면 지금처럼: 계정이 없으면 가입 화면, 있으면 보던 화면', () => {
    expect(continuePath('owner', '/owner/slots', false)).toBe('/owner/join');
    expect(continuePath('owner', '/owner/slots', true)).toBe('/owner/slots');
    expect(continuePath('owner', null, false)).toBe('/owner/join');
    expect(continuePath('owner', null, true)).toBe('/owner');
    expect(continuePath('customer', '/slots/a', false)).toBe('/join?next=%2Fslots%2Fa');
    expect(continuePath('customer', '/slots/a', true)).toBe('/slots/a');
    // 초대 주소에서 왔어도 고객을 고르면 고객 쪽 규칙이다(고객 홈, 계정이 없으면 고객 약관)
    expect(continuePath('customer', invite, false)).toBe('/join?next=%2Fhome');
    expect(continuePath('customer', invite, true)).toBe('/home');
  });

  it('초대 화면처럼 시작하지만 다른 주소로 풀리거나 이름이 다른 주소는 초대가 아니다', () => {
    // 돌아갈 주소는 safeNextPath로 정리한 값(readNextParam)만 쓴다. '..'는 먼저 풀린다
    const dotted = readNextParam('/owner/invite/../slots');
    expect(dotted).toBe('/owner/slots');
    expect(isInviteLogin('owner', dotted)).toBe(false);
    expect(continuePath('owner', dotted, false)).toBe('/owner/join');
    for (const path of ['/owner/invite', '/owner/invited/abc', '/owner/invites/abc']) {
      expect(isInviteLogin('owner', path)).toBe(false);
      expect(continuePath('owner', path, false)).toBe('/owner/join');
    }
    expect(isInviteLogin('owner', null)).toBe(false);
    // 다른 사이트로 가는 주소는 readNextParam이 버린다
    expect(readNextParam('//evil.example/owner/invite/abc')).toBeNull();
  });
});
