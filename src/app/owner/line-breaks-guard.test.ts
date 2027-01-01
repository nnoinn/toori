// 사람이 여러 줄로 적은 사유는 원장님 화면에서도 줄바꿈이 그대로 보여야 한다(#1288).
// 화면 테스트 도구가 없어서, 사유를 글로 보여 주는 태그에 whitespace-pre-line이 있는지 코드에서 찾아본다

import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';

import ts from 'typescript';
import { describe, expect, it } from 'vitest';

const ROOT = join(process.cwd(), 'src/app/owner');

/** 여러 줄 입력칸(Textarea)으로 받는 사유: 입점 반려, 옵션 환불 거절, 합의 후 취소의 기타 사유 */
const REASON_FIELDS = new Set(['rejectionReason', 'rejectReason', 'reasonText']);

const files = readdirSync(ROOT, { recursive: true, encoding: 'utf8' })
  .filter((name) => name.endsWith('.tsx'))
  .map((name) => join(ROOT, name));

/** 이 안에서 사유를 쓰는지. 글자 수를 세는 것(reasonText.length)은 뺀다 */
function readsReason(node: ts.Node): boolean {
  if (ts.isPropertyAccessExpression(node) && node.name.text === 'length') return false;
  if (ts.isIdentifier(node) && REASON_FIELDS.has(node.text)) return true;
  return ts.forEachChild(node, (child) => readsReason(child) || undefined) ?? false;
}

function hasJsx(node: ts.Node): boolean {
  if (ts.isJsxElement(node) || ts.isJsxSelfClosingElement(node) || ts.isJsxFragment(node)) {
    return true;
  }
  return ts.forEachChild(node, (child) => hasJsx(child) || undefined) ?? false;
}

type Shown = { where: string; keepsLineBreaks: boolean };

/** 사유를 글로 보여 주는 자리(태그 바로 안의 {…})와, 그 태그가 줄바꿈을 살리는지 */
function shownReasons(path: string): Shown[] {
  const source = ts.createSourceFile(
    path,
    readFileSync(path, 'utf8'),
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TSX,
  );
  const found: Shown[] = [];
  const visit = (node: ts.Node) => {
    if (
      ts.isJsxExpression(node) &&
      node.expression &&
      ts.isJsxElement(node.parent) &&
      !hasJsx(node.expression) &&
      readsReason(node.expression)
    ) {
      const line = source.getLineAndCharacterOfPosition(node.getStart()).line + 1;
      found.push({
        where: `${relative(ROOT, path)}:${line}`,
        keepsLineBreaks: /whitespace-pre-(line|wrap)/.test(
          node.parent.openingElement.attributes.getText(),
        ),
      });
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return found;
}

describe('원장님 화면의 여러 줄 사유', () => {
  const shown = files.flatMap(shownReasons);

  it('사유를 보여 주는 자리를 찾는다(0개면 이 테스트가 아무것도 보지 않는 것)', () => {
    expect(shown.length).toBeGreaterThanOrEqual(4);
  });

  it('여러 줄로 적은 사유는 줄바꿈을 그대로 보여 준다', () => {
    expect(shown.filter((each) => !each.keepsLineBreaks).map((each) => each.where)).toEqual([]);
  });
});
