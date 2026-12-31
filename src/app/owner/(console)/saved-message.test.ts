import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

// 저장 안내를 상태(kind: 'saved')로 두는 원장님 화면은 모두 떠날 때 지운다(ERR-10).
// 지우는 것 자체는 tests/e2e/owner-leave-return.spec.ts가 본다
const OWNER = fileURLToPath(new URL('../', import.meta.url));

const formsWithSavedMessage = readdirSync(OWNER, { recursive: true, encoding: 'utf8' })
  .filter((file) => file.endsWith('.tsx'))
  .map((file) => ({ file, code: readFileSync(path.join(OWNER, file), 'utf8') }))
  .filter(({ code }) => /setStatus\(\{\s*kind: 'saved'/.test(code));

describe('저장 안내', () => {
  it('저장 안내를 보여 주는 원장님 화면은 떠날 때 그 안내를 지운다', () => {
    expect(formsWithSavedMessage.length, '저장 안내가 있는 화면').toBeGreaterThanOrEqual(5);
    expect(
      formsWithSavedMessage
        .filter(({ code }) => !code.includes('useClearSavedOnLeave(setStatus'))
        .map(({ file }) => file),
      'useClearSavedOnLeave(saved-message.ts)를 써 주세요',
    ).toEqual([]);
  });
});
