// 브라우저 코드에 DB 코드가 실리지 않게 막는다(12/1 nnoinn, #682·#686).
// 'use client' 파일에서 시작해, 빌드 뒤에도 남는 import(값으로 쓰는 것)만 따라간다. 타입만 쓰는 import는 빌드에서 빠져서 따라가지 않는다.
// src/db/ 아래 파일(DB 표 정의·연결)이나 drizzle-orm·postgres 패키지에 닿으면 실패한다.
// DB 표 정의가 브라우저로 실리면 그 화면의 JS가 크게 늘어난다(#686에서 화면마다 압축 약 21KB).
// 'use server' 파일(서버 함수)은 브라우저에 부르는 이름만 가므로 그 안은 따라가지 않는다.
// 고치는 법은 docs/conventions.md '화면과 서버 코드'의 "브라우저 코드와 DB 코드": 타입은 import type으로, 값(목록·이름표)은 DB 표 정의를 가져오지 않는 파일에서 가져온다.

import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import ts from 'typescript';
import { describe, expect, it } from 'vitest';

const SRC = fileURLToPath(new URL('../../src', import.meta.url));
const ROOT = path.dirname(SRC);
const DB_DIR = path.join(SRC, 'db') + path.sep;
const DB_PACKAGES = ['drizzle-orm', 'postgres'];
const EXTENSIONS = ['.ts', '.tsx', '.js', '.jsx', '.mjs'];

type ModuleInfo = { directive: 'use client' | 'use server' | null; specifiers: string[] };

const cache = new Map<string, ModuleInfo>();

/** 화면 코드 파일 목록(테스트 파일은 빌드에 들어가지 않아서 뺀다) */
function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) return sourceFiles(full);
    if (!/\.(ts|tsx)$/.test(name) || /\.test\.tsx?$/.test(name) || name.endsWith('.d.ts'))
      return [];
    return [full];
  });
}

/**
 * 빌드처럼 바꾼 코드(TypeScript transpileModule). 타입만 쓰는 import(import type, 타입으로만 쓴 이름)는 여기서 빠진다.
 * 주석도 지워서 설명 글 속 import를 잘못 읽지 않는다
 */
function built(source: string, fileName: string): string {
  return ts.transpileModule(source, {
    fileName,
    compilerOptions: {
      module: ts.ModuleKind.ESNext,
      target: ts.ScriptTarget.ES2022,
      jsx: ts.JsxEmit.Preserve,
      removeComments: true,
      isolatedModules: true,
    },
  }).outputText;
}

/** 파일 하나의 맨 위 표시('use client'·'use server')와 빌드 뒤에도 남는 import */
function moduleInfo(file: string): ModuleInfo {
  const cached = cache.get(file);
  if (cached) return cached;
  const output = built(readFileSync(file, 'utf8'), file);
  const head = output.trimStart().match(/^['"](use client|use server)['"]/);
  const specifiers = [
    ...output.matchAll(/\b(?:import|export)\s[^'"`;]*?\bfrom\s*['"]([^'"]+)['"]/g),
    ...output.matchAll(/\bimport\s*['"]([^'"]+)['"]/g),
    ...output.matchAll(/\bimport\(\s*['"]([^'"]+)['"]\s*\)/g),
  ].map((match) => match[1]);
  const info: ModuleInfo = {
    directive: head ? (head[1] as ModuleInfo['directive']) : null,
    specifiers,
  };
  cache.set(file, info);
  return info;
}

/** import 글자 → 레포 안 파일 경로. 패키지면 null */
function resolveLocal(from: string, specifier: string): string | null {
  let base: string;
  if (specifier.startsWith('@/')) base = path.join(SRC, specifier.slice(2));
  else if (specifier.startsWith('.')) base = path.resolve(path.dirname(from), specifier);
  else return null;
  const candidates = [
    base,
    ...EXTENSIONS.map((ext) => base + ext),
    ...EXTENSIONS.map((ext) => path.join(base, `index${ext}`)),
  ];
  return candidates.find((file) => existsSync(file) && statSync(file).isFile()) ?? null;
}

function isDbPackage(specifier: string): boolean {
  return DB_PACKAGES.some((name) => specifier === name || specifier.startsWith(`${name}/`));
}

const relative = (file: string) => path.relative(ROOT, file).split(path.sep).join('/');

/**
 * 'use client' 파일 하나에서 닿는 DB 코드. 찾은 곳마다 "브라우저 파일 → … → DB 코드" 한 줄.
 * 가장 짧은 길을 보여 주려고 넓게 먼저 찾는다(BFS)
 */
function dbReachableFrom(entry: string): string[] {
  const parent = new Map<string, string | null>([[entry, null]]);
  const queue = [entry];
  const found: string[] = [];
  const chain = (file: string) => {
    const names: string[] = [];
    for (let at: string | null = file; at; at = parent.get(at) ?? null) names.unshift(relative(at));
    return names;
  };
  while (queue.length > 0) {
    const file = queue.shift()!;
    for (const specifier of moduleInfo(file).specifiers) {
      if (isDbPackage(specifier)) {
        found.push([...chain(file), specifier].join(' → '));
        continue;
      }
      const next = resolveLocal(file, specifier);
      if (!next || parent.has(next)) continue;
      parent.set(next, file);
      if (next.startsWith(DB_DIR)) {
        found.push(chain(next).join(' → '));
        continue;
      }
      // 서버 함수 파일은 브라우저에 부르는 이름만 간다
      if (moduleInfo(next).directive === 'use server') continue;
      queue.push(next);
    }
  }
  return found;
}

describe('브라우저 코드와 DB 코드 (12/1, #682·#686)', () => {
  const clientFiles = sourceFiles(SRC).filter(
    (file) => moduleInfo(file).directive === 'use client',
  );

  it("'use client' 파일을 찾는다(검사가 아무것도 안 보고 통과하지 않게)", () => {
    expect(clientFiles.length).toBeGreaterThan(50);
    expect(clientFiles.map(relative)).toContain('src/components/ui/dialog.tsx');
  });

  it("'use client' 파일에서 값으로 따라가는 import가 src/db/나 drizzle-orm·postgres에 닿지 않는다", () => {
    const violations = clientFiles.flatMap(dbReachableFrom);
    // 실패하면 아래 줄이 길을 보여 준다. 그 길에서 DB 표 정의를 값으로 가져오는 곳을 import type이나 DB를 가져오지 않는 파일로 바꾼다
    expect(violations).toEqual([]);
    // 화면 파일을 모두 읽어서 다른 일과 겹치면 기본 5초를 넘긴다(12/24)
  }, 30_000);

  it('타입만 쓰는 import는 따라가지 않고, 값으로 쓰는 import는 따라간다(검사 자체 확인)', () => {
    const keepsSchema = (source: string) => built(source, 'check.tsx').includes('@/db/schema');
    expect(
      keepsSchema(`import type { Shop } from '@/db/schema';\nexport const a = (s: Shop) => s;`),
    ).toBe(false);
    // 타입 자리에만 쓴 이름도 빌드에서 빠진다
    expect(
      keepsSchema(`import { Shop } from '@/db/schema';\nexport const a = (s: Shop) => s;`),
    ).toBe(false);
    expect(keepsSchema(`import { shops } from '@/db/schema';\nexport const a = shops;`)).toBe(true);
    expect(
      keepsSchema(`import { type Shop, shops } from '@/db/schema';\nexport const a = shops;`),
    ).toBe(true);
    expect(keepsSchema(`export { shops } from '@/db/schema';`)).toBe(true);
  });
});
