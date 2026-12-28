// 운영자 화면의 끝 시각 (11/13 nnoinn, #1023 운-2). 밤 12시를 넘겨 끝나면 "00:30(익일)"로 보여야 한다.
// 원장님 화면의 같은 검사(src/app/owner/end-time.test.ts)를 운영자 화면에도 둔다. "시작~끝"의 끝에 formatKstTime을 바로 쓰면
// (익일)이 빠져서 같은 날 새벽으로 읽힌다. (익일)을 붙이는 규칙은 src/lib/time.test.ts가 본다

import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { expect, it } from 'vitest';

const ADMIN_DIR = fileURLToPath(new URL('.', import.meta.url));
/** "~{formatKstTime(…" 또는 "~${formatKstTime(…" */
const BARE_END_TIME = /~\s*\$?\{formatKstTime\(/;

it('운영자 화면의 "시작~끝"은 끝 시각에 formatEndTime을 써서 다음 날이면 (익일)이 붙는다', () => {
  const files = readdirSync(ADMIN_DIR, { recursive: true, encoding: 'utf-8' }).filter(
    (file) => /\.tsx?$/.test(file) && !/\.test\.tsx?$/.test(file),
  );
  expect(files.length).toBeGreaterThan(100);
  const bare = files.filter((file) =>
    BARE_END_TIME.test(readFileSync(path.join(ADMIN_DIR, file), 'utf-8')),
  );
  expect(bare).toEqual([]);
});
