// 오류 화면(error.tsx) 자리와 [다시 시도] (3-1, 12/24).
// 자기 묶음에 error.tsx가 없으면 맨 바깥 오류 화면이 나와서 메뉴까지 사라진다. 그래서 묶음마다 있는지 본다.
// [다시 시도]는 retry로 만든다. reset은 서버에서 다시 읽지 않아서, 서버가 돌아온 뒤에 눌러도 오류 화면 그대로다(12/24 직접 확인)

import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

const APP = fileURLToPath(new URL('../../src/app/', import.meta.url));

const files = readdirSync(APP, { recursive: true, encoding: 'utf8' }).map((file) =>
  file.split(sep).join('/'),
);
const pages = files.filter((file) => file.endsWith('/page.tsx'));
/** 메뉴나 틀을 같이 쓰는 화면 묶음 */
const GROUPS = ['(customer)/(tabs)/', '(customer)/(focus)/', 'owner/(console)/', 'admin/'];
const errorScreens = files.filter((file) => file === 'error.tsx' || file.endsWith('/error.tsx'));

/** 화면에서 위로 올라가며 처음 만나는 오류 화면이 있는 폴더. 맨 바깥(src/app/error.tsx)이면 빈 글자 */
function errorFolderOf(page: string): string {
  let folder = dirname(page);
  while (folder !== '.' && !existsSync(join(APP, folder, 'error.tsx'))) folder = dirname(folder);
  return folder === '.' ? '' : folder;
}

describe('오류 화면', () => {
  it('화면을 찾는 방법이 맞다(폴더를 잘못 읽어 빈 목록으로 통과하지 않게)', () => {
    expect(relative(process.cwd(), APP).split(sep).join('/')).toBe('src/app');
    expect(pages).toContain('(customer)/(tabs)/home/page.tsx');
    expect(pages).toContain('owner/(console)/page.tsx');
    expect(errorScreens.length).toBeGreaterThan(12);
  });

  it.each(GROUPS)('%s 아래 화면은 메뉴나 틀이 남는 자기 묶음의 오류 화면이 나온다', (group) => {
    const inGroup = pages.filter((page) => page.startsWith(group));
    expect(inGroup.length).toBeGreaterThan(0);
    expect(inGroup.filter((page) => !`${errorFolderOf(page)}/`.startsWith(group))).toEqual([]);
  });

  it('나머지 화면과 화면 틀이 실패했을 때 쓸 맨 바깥 오류 화면이 있다', () => {
    expect(errorScreens).toContain('error.tsx');
    expect(files).toContain('global-error.tsx');
  });

  it('[다시 시도]는 서버에서 다시 읽는 retry를 쓴다(reset은 다시 읽지 않는다)', () => {
    const sources = errorScreens.map((file) => ({
      file,
      source: readFileSync(join(APP, file), 'utf8').replace(/^\s*\/\/.*$/gm, ''),
    }));
    expect(sources.filter(({ source }) => /\breset\b/.test(source)).map((s) => s.file)).toEqual([]);
    expect(sources.filter(({ source }) => !/\bretry\b/.test(source)).map((s) => s.file)).toEqual(
      [],
    );
  });
});
