// 표가 화면보다 넓을 때 화면 전체가 옆으로 밀리지 않게 막는다(3-1 점검 63번, OPS-61, #1034).
// 운영자 화면의 표(<table>)는 모두 공통 상자 <TableBox>(src/app/admin/table-box.tsx) 안에 있어야 한다.
// 상자에 relative가 없으면 표 안의 보이지 않는 글자(sr-only)가 상자를 빠져나가, 이름이 길거나 창이 좁을 때 메뉴까지 옆으로 밀려난다.
// 고치는 법: 표를 <TableBox>로 감싼다. 흰 칸(Card) 안에 있으면 <TableBox plain>을 쓴다.
// 긴 이름이 정말 줄을 바꾸는지는 브라우저 테스트(tests/e2e/admin-screens.spec.ts)가 본다

import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import ts from 'typescript';
import { describe, expect, it } from 'vitest';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));

/** 상자가 없어도 되는 표: 파일과 이유 */
const NO_BOX: Record<string, string> = {
  'src/app/admin/metrics/daily-chart.tsx': '날짜와 숫자만 있고 가장 넓은 너비가 정해져 있다',
  'src/app/admin/shops/sales-rate.tsx': '숫자 몇 칸뿐이라 칸보다 넓어지지 않는다',
};

function screenFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) return screenFiles(full);
    return /\.tsx$/.test(name) && !/\.test\.tsx$/.test(name) ? [full] : [];
  });
}

/** 옆으로 움직이는 상자인지. 공통 상자이거나, relative와 overflow-x-auto가 같이 있는 칸 */
function isBox(tag: ts.JsxOpeningElement): boolean {
  if (tag.tagName.getText() === 'TableBox') return true;
  const classes = tag.attributes.getText().split(/[\s"'`={}(),]+/);
  return classes.includes('relative') && classes.includes('overflow-x-auto');
}

/** 상자 밖에 있는 표의 줄 번호 */
function loneTables(source: string): number[] {
  const file = ts.createSourceFile(
    'screen.tsx',
    source,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TSX,
  );
  const lines: number[] = [];
  const visit = (node: ts.Node, boxed: boolean) => {
    if (ts.isJsxElement(node)) {
      const tag = node.openingElement;
      if (tag.tagName.getText() === 'table' && !boxed) {
        lines.push(file.getLineAndCharacterOfPosition(tag.getStart()).line + 1);
      }
      boxed ||= isBox(tag);
    }
    ts.forEachChild(node, (child) => visit(child, boxed));
  };
  visit(file, false);
  return lines;
}

describe('운영자 화면의 표', () => {
  it('모두 옆으로 움직이는 공통 상자 안에 있다', () => {
    const files = screenFiles(path.join(ROOT, 'src/app/admin'));
    const found = files.flatMap((full) => {
      // Windows에서는 경로가 \로 이어져서 /로 바꾼 뒤 견준다
      const file = path.relative(ROOT, full).split(path.sep).join('/');
      if (file in NO_BOX) return [];
      return loneTables(readFileSync(full, 'utf8')).map((line) => `${file}:${line}`);
    });
    expect(found, '표를 <TableBox>로 감싸 주세요').toEqual([]);
  });

  it('상자가 없어도 되는 표로 적은 파일에는 상자 없는 표가 정말 있다', () => {
    const stale = Object.keys(NO_BOX).filter(
      (file) => loneTables(readFileSync(path.join(ROOT, file), 'utf8')).length === 0,
    );
    expect(stale).toEqual([]);
  });

  it('상자가 없거나 relative가 빠진 표를 찾아내고, 감싼 표는 넘어간다', () => {
    const lone = [
      'const a = <table />;', // 닫는 짝이 없는 표는 빈 표라 보지 않는다
      'const b = <table><tbody /></table>;',
      'const c = <div className="overflow-x-auto"><table><tbody /></table></div>;',
      'const d = <div className="relative"><table><tbody /></table></div>;',
      'const e = <><TableBox><p>글</p></TableBox><table><tbody /></table></>;',
    ];
    expect(loneTables(lone.join('\n'))).toEqual([2, 3, 4, 5]);

    const boxed = [
      'const a = <TableBox><table><tbody /></table></TableBox>;',
      'const b = <TableBox plain><p>글</p>{rows.length > 0 ? <table><tbody /></table> : null}</TableBox>;',
      'const c = <div className="relative overflow-x-auto rounded-xl"><table><tbody /></table></div>;',
      "const d = <div className={cn('relative overflow-x-auto', wide && 'p-2')}><table><tbody /></table></div>;",
    ];
    expect(loneTables(boxed.join('\n'))).toEqual([]);
  });
});
