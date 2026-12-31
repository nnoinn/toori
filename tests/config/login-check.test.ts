// 로그인하라는 실패(UNAUTHENTICATED)는 require.ts에서만 만든다(AUTH-26, 3-1 공-6). 문구도 거기서 화면에 맞게 고른다(#1238).
// 함수마다 getCurrentAccount()가 null인지 보고 직접 만들면, 로그인 서버가 답하지 않을 때도 로그인하라고 안내한다.
// 로그인한 사람만 쓰는 함수는 requireAccount·requireSessionUser나 require…()를 부르고 그 실패를 그대로 돌려준다

import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

import { expect, it } from 'vitest';

const ALLOWED = 'src/server/auth/require.ts';

const files = readdirSync('src', { recursive: true, encoding: 'utf8' })
  .map((name) => path.posix.join('src', name.split(path.sep).join('/')))
  .filter((name) => /\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name));

it('서버 함수가 로그인 실패를 직접 만들지 않는다', () => {
  expect(files).toContain(ALLOWED);
  const direct = files.filter(
    (name) => name !== ALLOWED && /fail\(\s*'UNAUTHENTICATED'/.test(readFileSync(name, 'utf8')),
  );
  expect(direct).toEqual([]);
});
