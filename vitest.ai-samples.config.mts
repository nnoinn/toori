import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseEnv } from 'node:util';

import { defineConfig } from 'vitest/config';

// AI 읽기 견본 시험(S-109 메뉴판·A-115 등록증, 12/13 #851, 연결 30 #756). 진짜 AI를 부른다.
// npm test(vitest.config.mts)는 AI 키를 비워 두고 *.test.ts만 돌리므로, 견본 시험은 이 설정으로 *.ai-samples.ts만 따로 돌린다.
// GitHub 검사는 npm test만 돌려서 이 시험은 돌지 않는다. 쓰는 법은 tests/ai-samples/README.md
const local = existsSync('.env.local') ? parseEnv(readFileSync('.env.local', 'utf8')) : {};
const fromEnv = (name: string) => process.env[name] ?? local[name] ?? '';

export default defineConfig({
  // vitest.config.mts와 같은 별칭
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
      'server-only': fileURLToPath(
        new URL('./node_modules/next/dist/compiled/server-only/empty.js', import.meta.url),
      ),
    },
  },
  test: {
    include: ['src/**/*.ai-samples.ts'],
    environment: 'node',
    // 견본 한 장에 AI를 한 번(실패하면 다시) 부른다. 한 장씩 차례로 돌린다
    testTimeout: 5 * 60_000,
    fileParallelism: false,
    env: {
      ANTHROPIC_API_KEY: fromEnv('ANTHROPIC_API_KEY'),
      AI_MODEL_OVERRIDE: fromEnv('AI_MODEL_OVERRIDE'),
      // 견본 시험은 DB를 쓰지 않는다(한도·기록은 결과표에 모은다)
      DATABASE_URL: '',
      NTS_SERVICE_KEY: '',
    },
  },
});
