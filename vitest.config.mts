import { fileURLToPath } from 'node:url';

import { defineConfig } from 'vitest/config';

// 계산 함수 테스트는 코드 옆에 *.test.ts로 둔다. 예: src/lib/time.test.ts
// 실제 DB가 필요한 테스트는 tests/db/의 describeDb로 쓴다(TEST_DATABASE_URL이 있을 때만 돈다. docs/tech-guide.md 3-4)
export default defineConfig({
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
      // Next.js가 자체로 들고 있는 server-only를 쓴다(설치 불필요). 테스트에서는 서버 표시만 하는 빈 모듈로 바꾼다
      'server-only': fileURLToPath(
        new URL('./node_modules/next/dist/compiled/server-only/empty.js', import.meta.url),
      ),
    },
  },
  test: {
    include: ['src/**/*.test.ts', 'tests/**/*.test.ts'],
    environment: 'node',
    // 검사(expect)가 하나도 없는 테스트는 실패로 본다. 아무것도 확인하지 않고 늘 통과하는 테스트를 막는다(docs/test-scenarios.md)
    expect: { requireAssertions: true },
    // 테스트 DB에 Supabase 흉내와 마이그레이션을 적용한다(TEST_DATABASE_URL이 없으면 아무것도 안 한다)
    globalSetup: ['tests/db/global-setup.ts'],
    env: {
      // 테스트 안의 서버 코드(getDb)는 개발 DB가 아니라 테스트 DB에만 접속한다. 테스트 DB가 없으면 비워 둔다
      DATABASE_URL: process.env.TEST_DATABASE_URL ?? '',
      // 테스트는 국세청 진위확인(#208)을 실제로 부르지 않는다. 키가 셸에 있어도 비워서 건너뛰게 한다(필요한 테스트는 가짜 응답을 넘긴다)
      NTS_SERVICE_KEY: '',
      // 테스트는 진짜 AI(Claude API, S-109·A-115)를 부르지 않는다. 키가 셸이나 .env.local에 있어도 비운다(11/30 nnoinn, AI 비용 안전장치)
      ANTHROPIC_API_KEY: '',
      // 같은 사람 표시(#154, src/server/accounts/identity.ts)의 가짜 키(32바이트 16진수). 진짜 키는 단톡방·Vercel에만 있다(11/23 nnoinn)
      ACCOUNT_IDENTITY_KEY: '0123456789abcdef'.repeat(4),
      // 서비스 점검 비상 스위치(A-117). 셸에 켜 둔 값이 테스트에 섞이지 않게 비운다
      MAINTENANCE_MODE: '',
      // 예약 작업 신호(OPS-45)를 진짜 Healthchecks.io에 보내지 않는다. 필요한 테스트는 가짜 열쇠와 가짜 fetch를 쓴다
      HEALTHCHECKS_PING_KEY: '',
    },
  },
});
