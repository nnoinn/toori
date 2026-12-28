// 손님 화면에서 서버를 부르는 곳은 실패(인터넷 끊김 등)를 그 자리에서 잡아야 한다(#1012, manual-check 14번).
// 서버 함수('use server' 파일의 함수)나 fetch의 실패를 잡지 않으면, startTransition 안의 실패가 위로 올라가
// 화면 전체가 오류 화면으로 바뀐다. 이 검사가 실패하면 그 자리를 try/catch로 감싸고, 누른 자리에 안내를 보여 준다
// (reserve-button.tsx처럼 '…하지 못했어요. 잠시 후 다시 시도해 주세요').
// 부르는 곳이 try 블록 안이거나 .catch()가 붙어 있으면 잡은 것으로 본다. 이름 있는 함수 안에서 부르면,
// 그 함수를 부르는 곳이 모두 잡고 있는지 본다(내보낸 함수와 객체의 함수는 다른 파일에서 부르는 곳까지).
// 함수를 값으로 넘기면(onClick={save}, 서버 화면이 손님 부품에 넘기는 action={…}) 잡지 않은 것으로 본다.

import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import ts from 'typescript';
import { describe, expect, it } from 'vitest';

const ROOT = fileURLToPath(new URL('../../..', import.meta.url));

/** 손님 화면과 손님 화면이 쓰는 부품 폴더 */
const SCAN_DIRS = ['src/app/(customer)', 'src/features'];

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) return walk(full);
    return /\.tsx?$/.test(name) && !/\.(test|spec|d)\.tsx?$/.test(name) ? [full] : [];
  });
}

function parse(file: string): ts.SourceFile {
  return ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true);
}

function hasDirective(source: ts.SourceFile, directive: string): boolean {
  for (const statement of source.statements) {
    if (!ts.isExpressionStatement(statement) || !ts.isStringLiteral(statement.expression)) break;
    if (statement.expression.text === directive) return true;
  }
  return false;
}

/** 브라우저에서 도는 파일: 'use client' 파일과 훅(use-*.ts), 그리고 그 파일들이 가져다 쓰는 파일 */
function clientFiles(files: string[]): Set<string> {
  const inScope = new Set(files);
  const queue = files.filter((file) => {
    const source = parse(file);
    return hasDirective(source, 'use client') || path.basename(file).startsWith('use-');
  });
  const found = new Set(queue);
  while (queue.length > 0) {
    const file = queue.pop()!;
    for (const statement of parse(file).statements) {
      if (!ts.isImportDeclaration(statement) && !ts.isExportDeclaration(statement)) continue;
      const spec = statement.moduleSpecifier;
      if (!spec || !ts.isStringLiteral(spec)) continue;
      const target = resolveImport(file, spec.text);
      if (target && inScope.has(target) && !found.has(target) && !isServerModule(target)) {
        found.add(target);
        queue.push(target);
      }
    }
  }
  return found;
}

function resolveImport(from: string, spec: string): string | null {
  let base: string;
  if (spec.startsWith('@/')) base = path.join(ROOT, 'src', spec.slice(2));
  else if (spec.startsWith('.')) base = path.resolve(path.dirname(from), spec);
  else return null;
  const candidates = [base, `${base}.ts`, `${base}.tsx`, path.join(base, 'index.ts')];
  return candidates.find((p) => /\.tsx?$/.test(p) && safeIsFile(p)) ?? null;
}

function safeIsFile(p: string): boolean {
  try {
    return statSync(p).isFile();
  } catch {
    return false;
  }
}

const serverModules = new Map<string, boolean>();
function isServerModule(file: string): boolean {
  if (!serverModules.has(file)) serverModules.set(file, hasDirective(parse(file), 'use server'));
  return serverModules.get(file)!;
}

/** 'use server' 파일에서 가져온 이름(서버 함수)과 묶음 이름(import * as) */
function serverImports(file: string, source: ts.SourceFile) {
  const names = new Set<string>();
  const namespaces = new Set<string>();
  for (const statement of source.statements) {
    if (!ts.isImportDeclaration(statement) || statement.importClause?.isTypeOnly) continue;
    const spec = (statement.moduleSpecifier as ts.StringLiteral).text;
    const target = resolveImport(file, spec);
    if (!target || !isServerModule(target)) continue;
    const clause = statement.importClause;
    if (clause?.name) names.add(clause.name.text);
    const bindings = clause?.namedBindings;
    if (bindings && ts.isNamespaceImport(bindings)) namespaces.add(bindings.name.text);
    if (bindings && ts.isNamedImports(bindings)) {
      for (const element of bindings.elements)
        if (!element.isTypeOnly) names.add(element.name.text);
    }
  }
  return { names, namespaces };
}

function isFunctionLike(node: ts.Node): node is ts.FunctionLikeDeclaration {
  return (
    ts.isFunctionDeclaration(node) ||
    ts.isFunctionExpression(node) ||
    ts.isArrowFunction(node) ||
    ts.isMethodDeclaration(node)
  );
}

/** 함수의 이름: function save() / const save = () => / const save = useCallback(() => …) */
function functionName(fn: ts.FunctionLikeDeclaration): ts.Identifier | null {
  if (
    (ts.isFunctionDeclaration(fn) || ts.isMethodDeclaration(fn)) &&
    fn.name &&
    ts.isIdentifier(fn.name)
  ) {
    return fn.name;
  }
  let holder: ts.Node = fn.parent;
  if (
    ts.isCallExpression(holder) &&
    ts.isIdentifier(holder.expression) &&
    holder.expression.text === 'useCallback'
  ) {
    holder = holder.parent;
  }
  return ts.isVariableDeclaration(holder) && ts.isIdentifier(holder.name) ? holder.name : null;
}

/** call 뒤에 .catch(…)나 .then(성공, 실패)가 이어진다 */
function hasCatchChain(call: ts.Node): boolean {
  let node = call;
  while (ts.isPropertyAccessExpression(node.parent) && ts.isCallExpression(node.parent.parent)) {
    const method = node.parent.name.text;
    const chained = node.parent.parent;
    if (method === 'catch') return true;
    if (method === 'then' && chained.arguments.length >= 2) return true;
    if (method !== 'then' && method !== 'finally') return false;
    node = chained;
  }
  return false;
}

/** 선언이 아닌 곳에서 쓰인 같은 이름(부르는 곳 후보) */
function usesOf(source: ts.SourceFile, name: string, declaration: ts.Identifier): ts.Identifier[] {
  const found: ts.Identifier[] = [];
  const visit = (node: ts.Node) => {
    if (
      ts.isIdentifier(node) &&
      node !== declaration &&
      node.text === name &&
      !isDeclarationName(node)
    ) {
      found.push(node);
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return found;
}

function isDeclarationName(node: ts.Identifier): boolean {
  const parent = node.parent;
  return (
    ts.isImportSpecifier(parent) ||
    ts.isImportClause(parent) ||
    ts.isExportSpecifier(parent) ||
    ((ts.isFunctionDeclaration(parent) ||
      ts.isMethodDeclaration(parent) ||
      ts.isVariableDeclaration(parent) ||
      ts.isPropertyAssignment(parent) ||
      ts.isParameter(parent)) &&
      parent.name === node)
  );
}

/** 다른 파일에서도 부를 수 있는 함수: 내보낸 함수와 객체의 함수(훅이 돌려주는 것 등) */
function isShared(fn: ts.FunctionLikeDeclaration, name: ts.Identifier): boolean {
  if (ts.isMethodDeclaration(fn)) return true;
  const exported = (node: ts.Node) =>
    ts.canHaveModifiers(node) &&
    (ts.getModifiers(node) ?? []).some((m) => m.kind === ts.SyntaxKind.ExportKeyword);
  if (ts.isFunctionDeclaration(fn)) return exported(fn);
  const statement = name.parent.parent?.parent;
  return statement !== undefined && ts.isVariableStatement(statement) && exported(statement);
}

/** 이름을 부르는 곳이면 그 호출(save(), x.save()), 아니면 null(값으로 넘김) */
function callOf(use: ts.Identifier): ts.CallExpression | null {
  const parent = use.parent;
  if (ts.isCallExpression(parent) && parent.expression === use) return parent;
  if (
    ts.isPropertyAccessExpression(parent) &&
    parent.name === use &&
    ts.isCallExpression(parent.parent) &&
    parent.parent.expression === parent
  ) {
    return parent.parent;
  }
  return null;
}

function isGuarded(node: ts.Node, source: ts.SourceFile, seen: Set<string>): boolean {
  if (hasCatchChain(node)) return true;
  let current = node;
  while (current.parent) {
    const parent = current.parent;
    if (ts.isTryStatement(parent) && parent.tryBlock === current && parent.catchClause) return true;
    if (isFunctionLike(parent)) {
      const name = functionName(parent);
      if (!name) return false;
      const key = `${source.fileName}#${name.text}`;
      if (seen.has(key)) return true;
      seen.add(key);
      const uses = callersOf(parent, name, source);
      if (uses.length === 0) return false;
      return uses.every(({ use, other }) => {
        const call = callOf(use);
        return call !== null && isGuarded(call, other, seen);
      });
    }
    current = parent;
  }
  return false;
}

/**
 * 함수를 부르는 곳 후보. 같은 파일에서 쓴 곳에 더해, 객체의 함수(x.check())는 모든 브라우저 파일의 x.check를,
 * 내보낸 함수는 그 함수를 이 파일에서 가져다 쓰는 파일의 이름을 본다
 */
function callersOf(fn: ts.FunctionLikeDeclaration, name: ts.Identifier, source: ts.SourceFile) {
  const uses = usesOf(source, name.text, name).map((use) => ({ use, other: source }));
  if (!isShared(fn, name)) return uses;
  for (const other of clientSources.values()) {
    if (ts.isMethodDeclaration(fn)) {
      const members = usesOf(other, name.text, name).filter(
        (use) => ts.isPropertyAccessExpression(use.parent) && use.parent.name === use,
      );
      uses.push(
        ...members.filter((use) => !uses.some((u) => u.use === use)).map((use) => ({ use, other })),
      );
      continue;
    }
    if (other === source) continue;
    const local = importedName(other, name.text, source.fileName);
    if (local) uses.push(...usesOf(other, local, name).map((use) => ({ use, other })));
  }
  return uses;
}

/** other가 file에서 name을 가져다 쓰면 그 파일 안의 이름 */
function importedName(other: ts.SourceFile, name: string, file: string): string | null {
  for (const statement of other.statements) {
    if (!ts.isImportDeclaration(statement)) continue;
    const spec = (statement.moduleSpecifier as ts.StringLiteral).text;
    // TypeScript는 파일 이름의 역슬래시를 /로 바꿔 둔다
    if (resolveImport(other.fileName, spec)?.replaceAll('\\', '/') !== file.replaceAll('\\', '/'))
      continue;
    const bindings = statement.importClause?.namedBindings;
    if (!bindings || !ts.isNamedImports(bindings)) continue;
    const element = bindings.elements.find((e) => (e.propertyName ?? e.name).text === name);
    if (element) return element.name.text;
  }
  return null;
}

/** 검사하는 브라우저 파일들(다른 파일에서 부르는 곳을 찾을 때 쓴다) */
const clientSources = new Map<string, ts.SourceFile>();

/** 실패를 잡지 않고 서버를 부르는 곳: '파일:줄 이름' */
function unguardedServerCalls(): string[] {
  const found: string[] = [];
  const files = SCAN_DIRS.flatMap((dir) => walk(path.join(ROOT, dir)));
  const client = clientFiles(files);
  for (const file of client) clientSources.set(file, parse(file));
  {
    for (const file of files) {
      const source = clientSources.get(file) ?? parse(file);
      const isClient = client.has(file);
      const { names, namespaces } = serverImports(file, source);
      const rel = path.relative(ROOT, file).replaceAll(path.sep, '/');
      const report = (node: ts.Node, label: string) => {
        const line = source.getLineAndCharacterOfPosition(node.getStart()).line + 1;
        found.push(`${rel}:${line} ${label}`);
      };
      const visit = (node: ts.Node) => {
        if (ts.isCallExpression(node)) {
          const callee = node.expression;
          const label = ts.isIdentifier(callee)
            ? (names.has(callee.text) || callee.text === 'fetch') && callee.text
            : ts.isPropertyAccessExpression(callee) &&
              ts.isIdentifier(callee.expression) &&
              namespaces.has(callee.expression.text) &&
              callee.getText();
          if (label && isClient && !isGuarded(node, source, new Set())) report(node, label);
        } else if (
          ts.isIdentifier(node) &&
          names.has(node.text) &&
          !isDeclarationName(node) &&
          !callOf(node)
        ) {
          // 서버 함수를 값으로 넘기면(form action, useActionState, 손님 부품의 props) 받은 쪽이 실패를 잡는지
          // 여기서는 알 수 없다. 잡아 주는 함수에 넘기는 것(try 안의 withdrawWithDevicePush(…, fn))은 괜찮다
          const parent = node.parent;
          const passedToGuardedCall =
            ts.isCallExpression(parent) && isClient && isGuarded(parent, source, new Set());
          if (!passedToGuardedCall && (isClient || ts.isJsxExpression(parent))) {
            report(node, `${node.text}(값으로 넘김)`);
          }
        }
        ts.forEachChild(node, visit);
      };
      visit(source);
    }
  }
  return found.sort();
}

/** 손님 화면이 쓰는 공통 UI. 원장님·운영자 화면만 쓰는 부품도 같은 규칙으로 본다 */
const COMMON_UI = 'src/components/ui';

/**
 * 답을 기다리는 동안 화면을 붙잡아 두는 곳과 그 이유. startTransition(async () => { await 서버 함수() })로 기다리면 답이 올 때까지
 * [뒤로]와 다른 링크가 모두 멈춘다(HOLD-21). 새 버튼은 useLeavableTask(src/components/ui/use-leavable-task.ts)로 만들고,
 * 기다리는 동안 나가면 안 되는 일만 이유와 함께 여기에 적는다. 값은 '파일 이름을 부른 자리(startPaying 등)'와 이유다
 */
const HOLDS_SCREEN: Record<string, string> = {
  'src/app/(customer)/(focus)/checkout/[slotId]/checkout-view.tsx startPaying':
    '결제를 시작한 뒤 결제창이 떠 있는 사이 화면이 바뀌면, 결제가 끝나도 결과를 확인하는 화면으로 가지 못한다',
  'src/app/(customer)/(focus)/login/login-form.tsx startContinue':
    '고객·원장님 계정을 바꾸는 중에 나가면 어느 계정으로 들어온 화면인지 헷갈린다. 답이 오면 그 계정의 첫 화면으로 간다',
  'src/app/(customer)/(focus)/login/login-form.tsx startTransition':
    '답이 오면 카카오·구글·네이버 로그인 화면으로 나간다',
  'src/app/(customer)/(tabs)/me/withdraw-account.tsx startWithdraw':
    '탈퇴하면 로그인이 풀린다. 답이 오면 브라우저가 첫 화면을 새로 열어 앞 계정의 정보를 남기지 않는다',
  'src/components/ui/use-sign-out.ts startTransition':
    '로그아웃하면 브라우저가 첫 화면을 새로 열어 앞 계정의 정보를 남기지 않는다',
};

/** useTransition의 시작 함수에 async 함수를 넘기는 곳: '파일 함수이름' */
function screenHoldingCalls(): string[] {
  const found: string[] = [];
  for (const file of [...SCAN_DIRS, COMMON_UI].flatMap((dir) => walk(path.join(ROOT, dir)))) {
    const source = parse(file);
    const starters = new Set(['startTransition']);
    const calls: { name: string; asyncWork: boolean }[] = [];
    const visit = (node: ts.Node) => {
      // const [pending, startSaving] = useTransition();
      if (
        ts.isVariableDeclaration(node) &&
        ts.isArrayBindingPattern(node.name) &&
        node.initializer &&
        ts.isCallExpression(node.initializer) &&
        /^(React\.)?useTransition$/.test(node.initializer.expression.getText())
      ) {
        const start = node.name.elements[1];
        if (start && ts.isBindingElement(start) && ts.isIdentifier(start.name)) {
          starters.add(start.name.text);
        }
      }
      if (ts.isCallExpression(node) && ts.isIdentifier(node.expression)) {
        const work = node.arguments[0];
        calls.push({
          name: node.expression.text,
          asyncWork:
            work !== undefined &&
            (ts.isArrowFunction(work) || ts.isFunctionExpression(work)) &&
            (ts.getModifiers(work) ?? []).some((m) => m.kind === ts.SyntaxKind.AsyncKeyword),
        });
      }
      ts.forEachChild(node, visit);
    };
    visit(source);
    const rel = path.relative(ROOT, file).replaceAll(path.sep, '/');
    for (const { name, asyncWork } of calls) {
      if (asyncWork && starters.has(name)) found.push(`${rel} ${name}`);
    }
  }
  return found.sort();
}

describe('손님 화면이 서버를 부르는 곳', () => {
  // 파일을 모두 읽어 따져서 다른 테스트와 같이 돌면 5초를 넘길 수 있다
  it(
    '서버 함수와 fetch의 실패를 모두 그 자리에서 잡는다(인터넷이 끊겨도 화면 전체가 오류로 바뀌지 않게)',
    { timeout: 60_000 },
    () => {
      expect(unguardedServerCalls()).toEqual([]);
    },
  );

  it(
    '답을 기다리는 동안 다른 화면으로 가지 못하게 붙잡는 곳은 이유를 적어 둔 곳뿐이다(HOLD-21)',
    { timeout: 60_000 },
    () => {
      expect(screenHoldingCalls()).toEqual(Object.keys(HOLDS_SCREEN).sort());
    },
  );
});
