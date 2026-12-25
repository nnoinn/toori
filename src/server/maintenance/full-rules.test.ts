// 전체 점검 때 무엇을 막고 무엇을 열어 두는지(A-117, OPS-22). 기댓값의 근거: docs/stage3-spec.md A-117 '늘 열어 두는 것', #881(12/17 nnoinn)

import { describe, expect, it } from 'vitest';

import { fullMaintenanceAnswer, isApiPath } from './full-rules';

const BROWSER = 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8';

function answer(
  path: string,
  { method = 'GET', accept = BROWSER as string | null, serverAction = false } = {},
) {
  const { pathname, search } = new URL(path, 'https://toori.kr');
  return fullMaintenanceAnswer({ pathname, search, method, accept, serverAction });
}

describe('늘 열어 두는 것', () => {
  it.each(['/admin', '/admin/login', '/admin/login?next=%2Fadmin', '/admin/payment-issues'])(
    '운영자 화면과 운영자 로그인: %s',
    (path) => {
      expect(answer(path)).toBe('open');
      // 운영자 화면의 서버 함수(점검 끝내기 등)
      expect(answer(path, { method: 'POST', accept: 'text/x-component' })).toBe('open');
    },
  );

  it('운영자 입구에서 시작한 로그인을 마치고 돌아오는 주소', () => {
    expect(answer('/api/auth/callback?mode=admin&next=%2Fadmin&code=abc')).toBe('open');
  });

  it('네이버 로그인 때 Supabase 서버가 부르는 주소', () => {
    expect(answer('/api/auth/naver/userinfo', { accept: '*/*' })).toBe('open');
  });

  it('PG 결제 웹훅과 예약 작업(스스로 쉰다)', () => {
    expect(answer('/api/webhooks/portone', { method: 'POST', accept: '*/*' })).toBe('open');
    expect(answer('/api/cron/reminders', { method: 'POST', accept: null })).toBe('open');
  });
});

describe('막는 것', () => {
  it.each([
    '/',
    '/home',
    '/login?mode=owner',
    '/slots/abc',
    '/reservations/abc',
    '/owner',
    '/owner/join',
    // 이름이 비슷해도 운영자 화면이 아니다
    '/administrator',
    '/owner/admin',
  ])('손님·원장님 화면은 안내 화면이다: %s', (path) => {
    expect(answer(path)).toBe('page');
    expect(answer(path, { method: 'HEAD' })).toBe('page');
    // 화면 이동 때 Next.js가 부르는 요청(accept가 */*)도 화면이다
    expect(answer(path, { accept: '*/*' })).toBe('page');
    expect(answer(path, { accept: null })).toBe('page');
  });

  it('화면에서 부른 서버 함수(next-action)는 글자로만, 그 밖의 POST는 JSON 503으로 답한다', () => {
    const action = { method: 'POST', accept: 'text/x-component', serverAction: true };
    expect(answer('/home', action)).toBe('text');
    expect(answer('/owner/slots/new', action)).toBe('text');
    expect(answer('/home', { method: 'POST' })).toBe('json');
    // 운영자 화면의 서버 함수는 점검 중에도 열어 둔다
    expect(answer('/admin/maintenance', action)).toBe('open');
  });

  it('서버 API는 503 글자로 답하고, 브라우저가 주소로 연 것이면 안내 화면이다', () => {
    expect(answer('/api/account-mode', { accept: '*/*' })).toBe('json');
    expect(answer('/api/account-mode', { accept: null })).toBe('json');
    expect(answer('/api/ads/abc/click')).toBe('page');
    expect(answer('/api/ads/abc/click', { method: 'POST' })).toBe('json');
  });

  it.each(['', '?mode=customer', '?mode=owner', '?mode=ADMIN', '?next=%2Fadmin%3Fmode%3Dadmin'])(
    '손님·원장님 로그인을 마치고 돌아오는 주소는 막는다: %s',
    (search) => {
      expect(answer(`/api/auth/callback${search}`)).toBe('page');
    },
  );

  it('주소에 mode=admin을 붙여도 로그인을 마치고 돌아오는 주소가 아니면 막는다', () => {
    expect(answer('/home?mode=admin')).toBe('page');
    expect(answer('/login?mode=admin')).toBe('page');
    expect(answer('/api/account-mode?mode=admin', { accept: '*/*' })).toBe('json');
    expect(answer('/api/auth/callback/other?mode=admin')).toBe('page');
  });
});

describe('isApiPath', () => {
  it('/api 아래만 API다', () => {
    expect(isApiPath('/api/account-mode')).toBe(true);
    expect(isApiPath('/apiary')).toBe(false);
    expect(isApiPath('/home')).toBe(false);
  });
});
