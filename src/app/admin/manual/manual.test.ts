import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';

import ts from 'typescript';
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
const shots = sections.flatMap((section) => section.screens.map((screen) => screen.shot));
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

/** 화면에 보이는 한글(문자열과 JSX 글자). 주석은 빠지고 같은 글은 한 번만 */
function koreanTexts(source: string): string[] {
  const texts = new Set<string>();
  const visit = (node: ts.Node) => {
    if (
      ts.isStringLiteralLike(node) ||
      ts.isJsxText(node) ||
      ts.isTemplateHead(node) ||
      ts.isTemplateMiddleOrTemplateTail(node)
    ) {
      const text = node.text.trim().replace(/\s+/g, ' ');
      if (/[가-힣]/.test(text)) texts.add(text);
    }
    ts.forEachChild(node, visit);
  };
  visit(
    ts.createSourceFile('screen.tsx', source, ts.ScriptTarget.Latest, false, ts.ScriptKind.TSX),
  );
  return [...texts];
}

/** 운영자 화면 폴더마다 화면에 보이는 글. 첫 화면과 위 줄은 home으로 모은다. 로그인과 매뉴얼은 뺀다 */
function screenTexts(): Map<string, string[]> {
  const byScreen = new Map<string, string[]>();
  for (const file of files.filter((name) => /\.tsx?$/.test(name) && !name.includes('.test.'))) {
    const screen = file.includes('/') ? file.slice(0, file.indexOf('/')) : 'home';
    if (screen === 'login' || screen === 'manual') continue;
    const texts = koreanTexts(readFileSync(join(ADMIN_DIR, file), 'utf8'));
    byScreen.set(screen, [...(byScreen.get(screen) ?? []), ...texts]);
  }
  return byScreen;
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

  it('목차에서 가는 자리와 사진 이름이 겹치지 않는다', () => {
    for (const names of [sections.map((section) => section.id), shots]) {
      expect(new Set(names).size).toBe(names.length);
      expect(names.filter((name) => !/^[a-z]+(-[a-z]+)*$/.test(name))).toEqual([]);
    }
  });

  it('설명마다 사진이 있고, 사진마다 번호 붙은 순서가 있다', () => {
    expect(sections.filter((section) => section.screens.length === 0)).toEqual([]);
    const empty = sections.flatMap((section) => section.screens).filter((s) => !s.steps.length);
    expect(empty).toEqual([]);
  });

  // 운영자 화면의 글이 바뀌면 실패해서, 매뉴얼을 같은 PR에서 보게 한다(12/23 nnoinn). 사진은 머지 뒤 저절로 새로 찍힌다
  for (const [screen, texts] of screenTexts()) {
    it(`화면의 글이 바뀌면 매뉴얼을 다시 본다: ${screen}`, async () => {
      const text = `${sorted(new Set(texts)).join('\n')}\n`;
      await expect(
        text,
        `운영자 화면(${screen})의 글이 바뀌었어요. src/app/admin/manual/manual.ts의 설명과 사진에 표시할 이름(at)이 아직 맞는지 보고 고친 뒤, npm run manual:texts로 바뀐 글을 남겨 주세요`,
      ).toMatchFileSnapshot(`./screen-texts/${screen}.txt`);
    });
  }

  it('[ ] 안에 적은 버튼과 칸 이름이 운영자 화면에 그대로 있다', () => {
    const code = readAdminScreens();
    const names = sections
      .flatMap((section) => [
        section.when,
        ...section.screens.flatMap((screen) => screen.steps.map((step) => step.text)),
        ...(section.how ?? []),
        ...(section.careful ?? []),
      ])
      .flatMap((text) => [...text.matchAll(/\[([^\]]+)\]/g)].map((match) => match[1]));
    expect(names.length).toBeGreaterThan(30);
    expect([...new Set(names)].filter((name) => !code.includes(name))).toEqual([]);
  });
});
