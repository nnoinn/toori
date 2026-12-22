import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';

import { describe, expect, it } from 'vitest';

import { DAILY_CHECKS, MANUAL_GROUPS, WEEKLY_CHECKS } from './manual';

// 운영자 이용 매뉴얼(A-114, OPS-25). 화면이 늘거나 버튼 이름이 바뀌었는데 매뉴얼이 그대로면 실패한다

const ADMIN_DIR = join(process.cwd(), 'src/app/admin');
/** 매뉴얼에 설명을 두지 않는 화면: 운영자 입구, 매뉴얼 자신 */
const NOT_IN_MANUAL = ['/admin/login', '/admin/manual'];

const files = readdirSync(ADMIN_DIR, { recursive: true, encoding: 'utf8' }).map((file) =>
  file.split(sep).join('/'),
);

/** 주소에 id가 들어가지 않는 운영자 화면 주소. 상세 화면([...])은 목록에서 들어가므로 뺀다 */
const screens = files
  .filter((file) => (file === 'page.tsx' || file.endsWith('/page.tsx')) && !file.includes('['))
  .map((file) => `/admin/${file.replace(/\/?page\.tsx$/, '')}`.replace(/\/$/, ''))
  .filter((path) => !NOT_IN_MANUAL.includes(path));

const sections = MANUAL_GROUPS.flatMap((group) => group.sections);
const sorted = (values: Iterable<string>) => [...values].sort();

/** 운영자 화면 코드(매뉴얼·테스트 빼고, 주석 빼고). 버튼 이름이 진짜 있는지 볼 때 쓴다 */
function readAdminScreens() {
  return files
    .filter(
      (file) => /\.tsx?$/.test(file) && !file.includes('.test.') && !file.startsWith('manual/'),
    )
    .map((file) => readFileSync(join(ADMIN_DIR, file), 'utf8'))
    .join('\n')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/^\s*\/\/.*$/gm, '');
}

describe('운영자 이용 매뉴얼', () => {
  it('운영자 화면을 찾는 방법이 맞다(폴더를 잘못 읽어 빈 목록끼리 견주지 않게)', () => {
    expect(relative(process.cwd(), ADMIN_DIR).split(sep).join('/')).toBe('src/app/admin');
    expect(screens).toContain('/admin');
    expect(screens).toContain('/admin/shops/inactive');
    expect(screens).not.toContain('/admin/login');
  });

  it('운영자 화면마다 설명이 하나씩 있고, 없는 화면은 적지 않는다', () => {
    const written = sections.flatMap((section) => (section.href ? [section.href] : []));
    expect(sorted(written)).toEqual(sorted(screens));
  });

  it('날마다·정산 전에 볼 것은 매뉴얼에 있는 화면으로 간다', () => {
    const links = [...DAILY_CHECKS, ...WEEKLY_CHECKS].map((check) => check.href);
    expect(links.filter((href) => !screens.includes(href))).toEqual([]);
  });

  it('목차에서 가는 자리가 겹치지 않는다', () => {
    const ids = sections.map((section) => section.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids.filter((id) => !/^[a-z]+(-[a-z]+)*$/.test(id))).toEqual([]);
  });

  it('[ ] 안에 적은 버튼과 칸 이름이 운영자 화면에 그대로 있다', () => {
    const code = readAdminScreens();
    const names = sections
      .flatMap((section) => [section.when, ...section.how, ...(section.careful ?? [])])
      .flatMap((text) => [...text.matchAll(/\[([^\]]+)\]/g)].map((match) => match[1]));
    expect(names.length).toBeGreaterThan(30);
    expect([...new Set(names)].filter((name) => !code.includes(name))).toEqual([]);
  });
});
