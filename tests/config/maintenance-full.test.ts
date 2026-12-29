// 전체 점검(A-117, OPS-22) 때 서버 API마다 어떻게 하는지 적어 두고, 새 API가 빠지지 않게 막는다.
// 새 route.ts를 만들었는데 이 검사가 실패하면 ROUTES에 한 줄을 더한다. 특별한 이유가 없으면 '막힘'이다.
// 열어 두려면 src/server/maintenance/full-rules.ts를 고치고, 점검 중에도 받아야 하는 이유를 적는다.

import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { unstable_doesMiddlewareMatch as runsProxy } from 'next/experimental/testing/server';
import { describe, expect, it, vi } from 'vitest';

import { config } from '@/proxy';
import { fullMaintenanceAnswer } from '@/server/maintenance/full-rules';

vi.mock('@/db', () => ({ getDb: () => null }));

const API_DIR = fileURLToPath(new URL('../../src/app/api', import.meta.url));

/** 막힘: 503으로 답한다 · 열림: proxy가 그대로 보낸다 · 거치지 않음: proxy가 아예 돌지 않는다 */
type OnFullMaintenance = '막힘' | '열림' | '거치지 않음';

const ROUTES: Record<string, OnFullMaintenance> = {
  '/api/account-mode': '막힘',
  '/api/ads/[adId]/click': '막힘',
  // 운영자 입구에서 시작한 로그인(?mode=admin)만 열려 있다. full-rules.test.ts가 본다
  '/api/auth/callback': '막힘',
  // 네이버 로그인 때 Supabase 서버가 부르고, 어느 계정으로 들어오는지 알 수 없다
  '/api/auth/naver/userinfo': '열림',
  // 화면이 저절로 묻는 것(askServer). 막히면 보던 표시를 그대로 두고 다음 번에 다시 묻는다
  '/api/holds/mine': '막힘',
  '/api/holds/slot': '막힘',
  '/api/holds/window': '막힘',
  '/api/notifications/new': '막힘',
  '/api/notifications/unread': '막힘',
  '/api/ratings/prompt': '막힘',
  // PG 결제 결과는 점검 중에도 받는다
  '/api/webhooks/portone': '거치지 않음',
  // 예약 작업은 proxy가 막지 않고 작업이 스스로 쉰다
  '/api/cron/business-doc-waits': '거치지 않음',
  '/api/cron/condition-alerts': '거치지 않음',
  '/api/cron/payments-sweep': '거치지 않음',
  '/api/cron/reminders': '거치지 않음',
  '/api/cron/settlement-batch': '거치지 않음',
  '/api/cron/slot-digest': '거치지 않음',
  '/api/cron/weekly-suggest': '거치지 않음',
};

const routes = readdirSync(API_DIR, { recursive: true, encoding: 'utf8' })
  .filter((file) => path.basename(file) === 'route.ts')
  .map((file) => `/api/${path.dirname(file).split(path.sep).join('/')}`)
  .sort();

const cronRoutes = routes.filter((route) => route.startsWith('/api/cron/'));

function onFullMaintenance(pathname: string): OnFullMaintenance {
  const url = `https://toori.kr${pathname}`;
  if (!runsProxy({ config, nextConfig: {}, url })) return '거치지 않음';
  const answer = fullMaintenanceAnswer({
    pathname,
    search: '',
    method: 'POST',
    accept: '*/*',
    serverAction: false,
  });
  return answer === 'open' ? '열림' : '막힘';
}

describe('전체 점검 때 서버 API', () => {
  it('모든 API에 어떻게 할지 적혀 있다(없어진 API도 남아 있지 않다)', () => {
    expect(routes).toEqual(Object.keys(ROUTES).sort());
  });

  it.each(Object.entries(ROUTES))('%s: %s', (pathname, expected) => {
    expect(onFullMaintenance(pathname.replace(/\[\w+\]/g, 'abc'))).toBe(expected);
  });

  // 쉬는지는 작업마다 route.test.ts의 '서비스 점검' 테스트가 본다
  it.each(cronRoutes)('%s: 전체 점검 때 쉬는 공통 길(runCronJob)로 작업을 돌린다', (route) => {
    const source = readFileSync(
      path.join(API_DIR, route.slice('/api/'.length), 'route.ts'),
      'utf8',
    );
    expect(source).toMatch(/await runCronJob\(/);
    expect(source).not.toContain('recordCronRun');
  });
});
