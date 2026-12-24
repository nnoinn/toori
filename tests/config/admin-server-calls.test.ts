// 운영자 화면에서 서버를 부르다가 연결이 끊겨도 화면이 통째로 오류 화면으로 바뀌지 않게 막는다(3-1 점검, OPS-34).
// 'use client' 파일에서 결과를 기다리는 곳(await)은 모두 try/catch 안이거나 .catch()가 붙어 있어야 한다.
// 잡지 않으면 startTransition 안에서는 화면 전체가 오류 화면으로 바뀌어 적던 글이 사라지고, 그 밖에서는 아무 안내 없이 멈춘다.
// 고치는 법: catch에서 창과 적던 글은 그대로 두고 그 자리에 문구를 보여 준다(src/app/admin/result-unknown.ts).

import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import ts from 'typescript';
import { describe, expect, it } from 'vitest';

const ADMIN = fileURLToPath(new URL('../../src/app/admin', import.meta.url));

function screenFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) return screenFiles(full);
    return /\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name) ? [full] : [];
  });
}

function isClientFile(file: ts.SourceFile): boolean {
  const first = file.statements[0];
  return (
    first !== undefined &&
    ts.isExpressionStatement(first) &&
    ts.isStringLiteral(first.expression) &&
    first.expression.text === 'use client'
  );
}

/** 끊김을 잡지 않는 await의 "줄 번호: 코드". 'use client' 파일이 아니면 빈 목록 */
function uncaughtAwaits(source: string): string[] {
  const file = ts.createSourceFile(
    'screen.tsx',
    source,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TSX,
  );
  if (!isClientFile(file)) return [];

  const awaits: ts.AwaitExpression[] = [];
  /** 이름으로 부른 곳. 도우미 함수 안의 await는 그 함수를 부르는 쪽이 잡아도 된다 */
  const callsByName = new Map<string, ts.CallExpression[]>();
  const collect = (node: ts.Node) => {
    if (ts.isAwaitExpression(node)) awaits.push(node);
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression)) {
      const name = node.expression.text;
      callsByName.set(name, [...(callsByName.get(name) ?? []), node]);
    }
    ts.forEachChild(node, collect);
  };
  collect(file);

  const isCaught = (node: ts.AwaitExpression, seen: ReadonlySet<ts.Node>): boolean => {
    const call = node.expression;
    if (
      ts.isCallExpression(call) &&
      ts.isPropertyAccessExpression(call.expression) &&
      call.expression.name.text === 'catch'
    ) {
      return true;
    }
    let current: ts.Node = node;
    while (current.parent && !ts.isFunctionLike(current)) {
      const parent = current.parent;
      if (ts.isTryStatement(parent) && parent.tryBlock === current && parent.catchClause) {
        return true;
      }
      current = parent;
    }
    if (!ts.isFunctionDeclaration(current) || !current.name || seen.has(current)) return false;
    const calls = callsByName.get(current.name.text) ?? [];
    const next = new Set([...seen, current]);
    return (
      calls.length > 0 &&
      calls.every((each) => ts.isAwaitExpression(each.parent) && isCaught(each.parent, next))
    );
  };

  return awaits
    .filter((node) => !isCaught(node, new Set()))
    .map((node) => {
      const line = file.getLineAndCharacterOfPosition(node.getStart()).line + 1;
      return `${line}: ${node.getText().split('\n')[0]}`;
    });
}

describe('운영자 화면의 서버 부르기 (3-1, OPS-34)', () => {
  it('연결이 끊겨도 그 자리에서 안내하도록 모두 잡는다', () => {
    const missed = screenFiles(ADMIN).flatMap((file) =>
      uncaughtAwaits(readFileSync(file, 'utf8')).map(
        (found) => `${path.relative(ADMIN, file)}:${found}`,
      ),
    );
    expect(missed).toEqual([]);
  });

  it('검사가 화면 파일을 실제로 읽는다', () => {
    const waiting = screenFiles(ADMIN).filter((file) => {
      const source = readFileSync(file, 'utf8');
      return source.startsWith("'use client'") && source.includes('await ');
    });
    expect(waiting.length).toBeGreaterThan(20);
  });

  const client = (body: string) => `'use client';\n${body}`;

  it.each([
    ['startTransition 안에서 그냥 기다림', 'start(async () => { await save(); });'],
    [
      'finally만 있고 catch가 없음',
      'async function a() { try { await save(); } finally { end(); } }',
    ],
    ['catch 안에서 다시 기다림', 'async function a() { try { x(); } catch { await save(); } }'],
    [
      'try 안에서 만들었지만 나중에 도는 함수',
      'try { start(async () => { await save(); }); } catch {}',
    ],
    ['도우미를 잡지 않고 부름', 'async function a() { await save(); }\nstart(() => void a());'],
    [
      '도우미를 부르는 두 곳 중 하나만 잡음',
      'async function a() { await save(); }\nasync function b() { try { await a(); } catch {} }\nstart(async () => { await a(); });',
    ],
  ])('찾는다: %s', (_name, body) => {
    expect(uncaughtAwaits(client(body))).not.toEqual([]);
  });

  it.each([
    ['try/catch 안', 'start(async () => { try { await save(); } catch { show(); } });'],
    ['.catch()를 붙임', 'start(async () => { await save().catch(() => null); });'],
    [
      '도우미를 부르는 쪽이 잡음',
      'async function a() { await save(); }\nstart(async () => { try { await a(); } catch {} });',
    ],
  ])('찾지 않는다: %s', (_name, body) => {
    expect(uncaughtAwaits(client(body))).toEqual([]);
  });

  it("'use client'가 아닌 파일은 보지 않는다(서버 화면은 error.tsx가 받는다)", () => {
    expect(uncaughtAwaits('export async function Page() { await read(); }')).toEqual([]);
  });
});
