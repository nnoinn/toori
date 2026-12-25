// 화면 코드가 router.refresh()를 직접 부르지 않는지 본다(ERR-07). 연결이 끊긴 채 직접 부르면 보던 화면이 브라우저의 '인터넷에 연결되지
// 않음' 화면으로 바뀌고, 창을 닫으면서 바로 부르면 창이 사라지다 말고 툭 끊긴다(src/components/ui/use-refresh.ts·after-closing.ts에 까닭).
// 고치는 법: `const router = useRouter()` 대신 `const refresh = useRefresh()`(src/components/ui/use-refresh.ts)를 쓴다.
// startTransition 안에서는 `await refresh()`, 창을 닫는 곳에서는 `void refresh()`, 화면이 스스로 읽을 때는 `void refresh({ waitForOpen: true })`

import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import ts from 'typescript';
import { describe, expect, it } from 'vitest';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));

/** router.refresh()를 부르는 단 한 곳 */
const USE_REFRESH = 'src/components/ui/use-refresh.ts';

function screenFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) return screenFiles(full);
    return /\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name) ? [full] : [];
  });
}

/** useRouter()의 refresh를 꺼내거나 부르는 곳의 "줄 번호: 코드". 주석과 서버 함수의 refresh(next/cache)는 세지 않는다 */
function directRefreshes(source: string): string[] {
  // 두 낱말이 모두 있는 파일만 코드로 읽는다(src 전체를 읽으면 오래 걸린다)
  if (!source.includes('refresh') || !/router/i.test(source)) return [];
  const file = ts.createSourceFile(
    'screen.tsx',
    source,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TSX,
  );
  /** useRouter() 그 자체이거나, 이름이 router로 끝나는 변수 */
  const isRouter = (node: ts.Expression | undefined): boolean => {
    if (node === undefined) return false;
    if (ts.isIdentifier(node)) return /router$/i.test(node.text);
    return (
      ts.isCallExpression(node) &&
      ts.isIdentifier(node.expression) &&
      node.expression.text === 'useRouter'
    );
  };
  const found: ts.Node[] = [];
  const visit = (node: ts.Node) => {
    if (
      ts.isPropertyAccessExpression(node) &&
      node.name.text === 'refresh' &&
      isRouter(node.expression)
    ) {
      found.push(node);
    }
    if (
      ts.isVariableDeclaration(node) &&
      ts.isObjectBindingPattern(node.name) &&
      isRouter(node.initializer)
    ) {
      found.push(
        ...node.name.elements.filter(
          (element) => (element.propertyName ?? element.name).getText(file) === 'refresh',
        ),
      );
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  return found.map((node) => {
    const { line } = file.getLineAndCharacterOfPosition(node.getStart(file));
    return `${line + 1}: ${node.getText(file)}`;
  });
}

describe('화면은 useRefresh로 새로 읽는다 (ERR-07)', () => {
  it('src 안에서 router.refresh()를 직접 부르는 곳은 use-refresh.ts 하나다', () => {
    const direct = screenFiles(path.join(ROOT, 'src')).flatMap((full) => {
      const file = path.relative(ROOT, full).split(path.sep).join('/');
      return directRefreshes(readFileSync(full, 'utf8')).map((place) => `${file}:${place}`);
    });
    expect(
      direct,
      '창이 남을 수 있어요. useRefresh(src/components/ui/use-refresh.ts)를 쓰세요. 쓰는 법은 이 파일 맨 위',
    ).toEqual([expect.stringMatching(`^${USE_REFRESH}:\\d+: router\\.refresh$`)]);
  });

  it('여러 모양으로 써도 찾고, 주석과 서버 함수의 refresh는 세지 않는다', () => {
    expect(directRefreshes('const router = useRouter();\nrouter.refresh();')).toEqual([
      '2: router.refresh',
    ]);
    expect(directRefreshes('useRouter().refresh();')).toHaveLength(1);
    expect(directRefreshes('const { refresh, push } = useRouter();')).toEqual(['1: refresh']);
    expect(directRefreshes('const { refresh: again } = useRouter();')).toHaveLength(1);
    expect(directRefreshes('const run = () => appRouter.refresh();')).toHaveLength(1);

    expect(
      directRefreshes('// router.refresh()\nconst refresh = useRefresh(); refresh();'),
    ).toEqual([]);
    expect(directRefreshes("import { refresh } from 'next/cache';\nrefresh();")).toEqual([]);
    expect(directRefreshes('const { push } = useRouter(); router.push("/");')).toEqual([]);
  });
});
