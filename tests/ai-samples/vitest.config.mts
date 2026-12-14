// AI 견본 품질 시험(A-115 등록증, S-109 메뉴판) 전용 설정. 진짜 AI(Claude API)를 불러서 돈이 든다.
// - npm test와 GitHub 검사는 레포 뿌리의 vitest.config.mts를 쓰고 *.test.ts만 돌린다. 이 설정의 *.sample.ts는 거기서 돌지 않는다
// - 키는 .env.local의 ANTHROPIC_API_KEY 한 줄만 읽는다. DB·국세청 키는 쓰지 않는다
// 실행법과 규칙은 tests/ai-samples/README.md

import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseEnv } from 'node:util';

import { defineConfig } from 'vitest/config';

const root = fileURLToPath(new URL('../../', import.meta.url));
const envFile = `${root}.env.local`;
const localEnv = existsSync(envFile) ? parseEnv(readFileSync(envFile, 'utf8')) : {};

export default defineConfig({
  root,
  resolve: {
    alias: {
      '@': `${root}src`,
      'server-only': `${root}node_modules/next/dist/compiled/server-only/empty.js`,
    },
  },
  test: {
    include: ['tests/ai-samples/**/*.sample.ts'],
    environment: 'node',
    // 한 장씩 차례로 부른다. 34장이면 몇 분 걸린다
    testTimeout: 30 * 60 * 1000,
    fileParallelism: false,
    env: {
      ANTHROPIC_API_KEY: localEnv.ANTHROPIC_API_KEY ?? '',
      DATABASE_URL: '',
      NTS_SERVICE_KEY: '',
    },
  },
});
