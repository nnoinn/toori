// 한 부모 바로 아래 나란히 있는 칸들의 key가 서로 겹칠 수 없는지 본다(ERR-08).
// key가 같은 칸이 둘이면 React는 그중 하나만 알아보고 지운다. 나머지 한 칸은 새로 읽은 뒤에도 화면에 남고 눌러도 사라지지 않는다.
// 12/25에 손님 예약 상세에서 있었다: 칸 셋이 key로 서버 시각을 써서, 같은 밀리초에 만들어지면 겹쳤다(되풀이해서 재니 485번 중 48번).
// 고치는 법: key 앞에 칸 이름을 붙인다. key={`dispute-${serverNow}`}
// 목록(map)은 따로 묶이므로 보지 않는다.

import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import ts from 'typescript';
import { describe, expect, it } from 'vitest';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));

type Element = ts.JsxElement | ts.JsxSelfClosingElement;

function screenFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) return screenFiles(full);
    return name.endsWith('.tsx') && !name.endsWith('.test.tsx') ? [full] : [];
  });
}

/** 자리 하나에 올 수 있는 칸들. `조건 ? <A /> : <B />`는 한 번에 하나만 보여서 같은 자리다 */
function elementsAt(node: ts.Node | undefined): Element[] {
  if (node === undefined) return [];
  if (ts.isJsxElement(node) || ts.isJsxSelfClosingElement(node)) return [node];
  if (ts.isJsxExpression(node) || ts.isParenthesizedExpression(node)) {
    return elementsAt(node.expression);
  }
  if (ts.isConditionalExpression(node)) {
    return [...elementsAt(node.whenTrue), ...elementsAt(node.whenFalse)];
  }
  if (ts.isBinaryExpression(node)) return [...elementsAt(node.left), ...elementsAt(node.right)];
  return [];
}

/**
 * key의 앞쪽 고정 글자. `key="menu"`는 'menu'(끝까지 고정), key={`menu-${id}`}는 'menu-'(뒤가 바뀐다).
 * 값만 쓴 key={id}는 고정 글자가 없어 ''다. key가 없으면 null
 */
function keyName(element: Element): { name: string; fixed: boolean } | null {
  const { properties } = (ts.isJsxElement(element) ? element.openingElement : element).attributes;
  const key = properties.find(
    (each): each is ts.JsxAttribute => ts.isJsxAttribute(each) && each.name.getText() === 'key',
  );
  if (key?.initializer === undefined) return null;
  const value = ts.isJsxExpression(key.initializer) ? key.initializer.expression : key.initializer;
  if (value === undefined) return null;
  if (ts.isStringLiteralLike(value)) return { name: value.text, fixed: true };
  if (ts.isTemplateExpression(value)) return { name: value.head.text, fixed: false };
  return { name: '', fixed: false };
}

type Key = NonNullable<ReturnType<typeof keyName>>;

/** 두 key가 같은 값이 될 수 있는가 */
function canMatch(a: Key, b: Key): boolean {
  if (a.fixed && b.fixed) return a.name === b.name;
  if (a.fixed) return a.name.startsWith(b.name);
  if (b.fixed) return b.name.startsWith(a.name);
  return a.name.startsWith(b.name) || b.name.startsWith(a.name);
}

/** 나란한 칸의 key가 겹칠 수 있는 곳의 "줄 번호: 칸 이름, 칸 이름" */
function matchingKeys(source: string): string[] {
  // key가 두 번 넘게 나오는 파일만 코드로 읽는다(src 전체를 읽으면 오래 걸린다)
  if ((source.match(/\bkey=/g)?.length ?? 0) < 2) return [];
  const file = ts.createSourceFile(
    'screen.tsx',
    source,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TSX,
  );
  const found: string[] = [];
  const visit = (node: ts.Node) => {
    const children =
      ts.isJsxElement(node) || ts.isJsxFragment(node)
        ? node.children
        : ts.isArrayLiteralExpression(node)
          ? node.elements
          : [];
    const places = children.map((child) =>
      elementsAt(child).flatMap((element) => {
        const key = keyName(element);
        return key === null ? [] : [{ element, key }];
      }),
    );
    places.forEach((here, i) => {
      for (const a of here) {
        for (const b of places.slice(i + 1).flat()) {
          if (!canMatch(a.key, b.key)) continue;
          const line = file.getLineAndCharacterOfPosition(b.element.getStart()).line + 1;
          found.push(`${line}: ${tagName(a.element)}, ${tagName(b.element)}`);
        }
      }
    });
    ts.forEachChild(node, visit);
  };
  visit(file);
  return found;
}

function tagName(element: Element): string {
  return (ts.isJsxElement(element) ? element.openingElement : element).tagName.getText();
}

describe('나란한 칸의 key는 겹치지 않는다 (ERR-08)', () => {
  it('값만 쓴 key가 둘이면 찾아낸다', () => {
    expect(
      matchingKeys(`const page = (
        <article>
          {request ? <RequestCard key={request.serverNow} /> : null}
          <p>안내</p>
          {dispute.ok ? <Dispute key={dispute.data.serverNow} /> : null}
        </article>
      );`),
    ).toEqual(['5: RequestCard, Dispute']);
  });

  it('칸 이름을 앞에 붙이면 통과하고, 한쪽 이름이 다른 쪽의 앞부분이면 찾아낸다', () => {
    const page = (a: string, b: string) =>
      `const page = <><A key={${a}} />{on && <B key={${b}} />}</>;`;
    expect(matchingKeys(page('`request-${now}`', '`dispute-${now}`'))).toEqual([]);
    expect(matchingKeys(page("'request'", '`dispute-${now}`'))).toEqual([]);
    expect(matchingKeys(page('`card-${now}`', '`card-${id}`'))).toEqual(['1: A, B']);
    expect(matchingKeys(page('`card-${now}`', '`card-old-${now}`'))).toEqual(['1: A, B']);
    expect(matchingKeys(page("'card'", "'card'"))).toEqual(['1: A, B']);
  });

  it('key가 하나뿐이거나, 한 자리에서 번갈아 나오는 칸이거나, 목록이면 보지 않는다', () => {
    expect(matchingKeys('const page = <div><A key={now} /><B /></div>; // key=')).toEqual([]);
    expect(matchingKeys('const page = <div>{on ? <A key={id} /> : <B key={id} />}</div>;')).toEqual(
      [],
    );
    expect(
      matchingKeys(
        'const page = <div>{a.map((x) => <A key={x.id} />)}{b.map((x) => <B key={x.id} />)}</div>;',
      ),
    ).toEqual([]);
  });

  it('배열로 적은 칸도 본다', () => {
    expect(matchingKeys('const cells = [<A key={id} />, <B key={id} />];')).toEqual(['1: A, B']);
  });

  it('화면 코드에는 겹칠 수 있는 key가 없다', () => {
    const found = screenFiles(path.join(ROOT, 'src')).flatMap((file) =>
      matchingKeys(readFileSync(file, 'utf8')).map(
        (each) => `${path.relative(ROOT, file).replaceAll('\\', '/')}:${each}`,
      ),
    );
    expect(found, 'key 앞에 칸 이름을 붙여 주세요. key={`dispute-${serverNow}`}').toEqual([]);
  });
});
