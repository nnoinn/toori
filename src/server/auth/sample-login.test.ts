// 샘플 계정 로그인(/dev/login)을 여는 곳. 간편 로그인을 거치지 않고 들어가는 화면이라 운영 주소에서는 어떤 값이어도 열리면 안 된다.

import { afterEach, describe, expect, it, vi } from 'vitest';

import { siteAccessToken } from '@/lib/site-lock';

import { canUseSampleLogin, isSampleLoginOpen, sampleLoginHref } from './sample-login';

const REMOTE_SUPABASE = 'https://example.supabase.co';
const LOCAL_SUPABASE = 'http://127.0.0.1:54321';
const TEAM_CODE = '시험 코드';

/** 서버가 켜진 곳의 환경변수. 아무것도 안 넘기면 Vercel이 아닌 곳의 운영 빌드다 */
function serverAt({
  vercelEnv = '',
  nodeEnv = 'production',
  supabaseUrl = REMOTE_SUPABASE,
  teamCode = '',
} = {}) {
  vi.stubEnv('VERCEL_ENV', vercelEnv);
  vi.stubEnv('NODE_ENV', nodeEnv);
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', supabaseUrl);
  vi.stubEnv('SITE_LOCK_CODE', teamCode);
}

afterEach(() => vi.unstubAllEnvs());

describe('샘플 계정 로그인을 여는 곳 (12/22)', () => {
  it('운영 주소에서는 팀 접속 코드로 잠겨 있어도, 다른 값이 개발용이어도 열리지 않는다', () => {
    serverAt({ vercelEnv: 'production', teamCode: TEAM_CODE });
    expect(isSampleLoginOpen()).toBe(false);
    expect(canUseSampleLogin(siteAccessToken(TEAM_CODE))).toBe(false);
    expect(sampleLoginHref(null)).toBeNull();

    serverAt({ vercelEnv: 'production', nodeEnv: 'development', supabaseUrl: LOCAL_SUPABASE });
    expect(isSampleLoginOpen()).toBe(false);
  });

  it('미리보기에서는 팀 접속 코드로 잠겨 있을 때만 열린다', () => {
    serverAt({ vercelEnv: 'preview', teamCode: TEAM_CODE });
    expect(isSampleLoginOpen()).toBe(true);

    serverAt({ vercelEnv: 'preview' });
    expect(isSampleLoginOpen()).toBe(false);
    // 빈칸만 넣은 코드는 잠금이 꺼진 것이다(siteLockCode)
    serverAt({ vercelEnv: 'preview', teamCode: '   ' });
    expect(isSampleLoginOpen()).toBe(false);
  });

  it('Vercel이 아니면 개발 서버와 로컬 Supabase를 쓰는 E2E에서만 열린다', () => {
    serverAt({ nodeEnv: 'development' });
    expect(isSampleLoginOpen()).toBe(true);
    for (const supabaseUrl of [LOCAL_SUPABASE, 'http://localhost:54321']) {
      serverAt({ supabaseUrl });
      expect(isSampleLoginOpen()).toBe(true);
    }

    // 운영 빌드를 다른 곳에서 켠 것. 주소를 읽지 못하거나 로컬인 척하는 주소도 닫혀 있다
    for (const supabaseUrl of [REMOTE_SUPABASE, '', '127.0.0.1', 'https://127.0.0.1.example.com']) {
      serverAt({ supabaseUrl });
      expect(isSampleLoginOpen()).toBe(false);
    }
  });

  it('잠긴 곳에서는 팀 접속 코드를 넣은 사람만 로그인시킨다', () => {
    serverAt({ vercelEnv: 'preview', teamCode: TEAM_CODE });
    expect(canUseSampleLogin(undefined)).toBe(false);
    expect(canUseSampleLogin(siteAccessToken('다른 코드'))).toBe(false);
    expect(canUseSampleLogin(siteAccessToken(TEAM_CODE))).toBe(true);

    // 내 컴퓨터에는 잠금이 없다
    serverAt({ nodeEnv: 'development' });
    expect(canUseSampleLogin(undefined)).toBe(true);
  });

  it('로그인 화면의 링크는 로그인하고 갈 화면을 이어 준다', () => {
    serverAt({ nodeEnv: 'development' });
    expect(sampleLoginHref(null)).toBe('/dev/login');
    expect(sampleLoginHref('/owner/slots?tab=closed')).toBe(
      '/dev/login?next=%2Fowner%2Fslots%3Ftab%3Dclosed',
    );
  });
});
