// 전체 점검(A-117)이 시작하기 전에 열어 둔 원장님 화면에서 버튼을 누르면 누른 자리에 점검 문구가 나오는지(OPS-43, #1034 134번).
// 서버 함수가 실패했을 때 문구를 보여 주는 자리는 maintenanceMessageOf로 점검 문구를 먼저 꺼내야 한다. 그러지 않으면
// "인터넷 연결을 확인해 주세요"처럼 점검과 다른 안내가 나온다. 점검이면 새로 읽지도 않는다. 읽으면 화면이 점검 안내로 바뀌어 적던 글이 사라진다.
// 고치는 법: src/app/owner/(console)/dashboard/close-slot-dialog.tsx

import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import ts from 'typescript';
import { describe, expect, it } from 'vitest';

const OWNER = fileURLToPath(new URL('./', import.meta.url));

/** 아직 고치지 않은 화면. 리뷰를 기다리는 다른 PR과 같은 줄이라 그 PR들이 머지된 뒤에 고치고 여기서 지운다 */
const WAITING: readonly string[] = [
  '(console)/account/profile/profile-form.tsx',
  '(console)/account/withdraw-owner.tsx',
  '(console)/dashboard/edit-window-dialog.tsx',
  '(console)/reservations/[reservationId]/same-time-reopen.tsx',
  '(console)/settings/business/business-info-form.tsx',
  '(console)/settings/designers/designer-add-flow.tsx',
  '(console)/settings/designers/designer-manager.tsx',
  '(console)/settings/images/shop-images-manager.tsx',
  '(console)/settings/images/shop-links-form.tsx',
  '(console)/settings/menu/menu-manager.tsx',
  '(console)/settings/menu/menu-photo-dialog.tsx',
  '(console)/settings/payout/payout-form.tsx',
  '(console)/slots/[slotId]/relist/relist-actions.tsx',
  '(console)/slots/partial-close/partial-close-form.tsx',
  '(console)/slots/slot-form.tsx',
  '(console)/slots/window/window-form.tsx',
  'invite/invite-accept.tsx',
  'join/owner-join-form.tsx',
  'restore/restore-form.tsx',
];

function screenFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) return screenFiles(full);
    return name.endsWith('.tsx') ? [full] : [];
  });
}

/** 실패를 받는 자리: catch, .catch(함수), .then(성공, 실패) */
function failureHandlers(file: ts.SourceFile): ts.Node[] {
  const handlers: ts.Node[] = [];
  const visit = (node: ts.Node) => {
    if (ts.isCatchClause(node)) handlers.push(node.block);
    if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression)) {
      const name = node.expression.name.text;
      if (name === 'catch' && node.arguments[0]) handlers.push(node.arguments[0]);
      if (name === 'then' && node.arguments[1]) handlers.push(node.arguments[1]);
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  return handlers;
}

/** 그 안에서 부르는 함수 이름들 */
function calledNames(root: ts.Node): string[] {
  const names: string[] = [];
  const visit = (node: ts.Node) => {
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression)) {
      names.push(node.expression.text);
    }
    ts.forEachChild(node, visit);
  };
  visit(root);
  return names;
}

/** 실패했을 때 화면의 값을 바꾸거나(set…) 부른 쪽에 알리면서(on…) 점검 문구를 꺼내지 않는 자리의 줄 번호 */
function withoutMaintenance(source: string): number[] {
  const file = ts.createSourceFile(
    'a.tsx',
    source,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TSX,
  );
  return failureHandlers(file)
    .filter((handler) => {
      const names = calledNames(handler);
      return (
        names.some((name) => /^(set|on)[A-Z]/.test(name)) && !names.includes('maintenanceMessageOf')
      );
    })
    .map((handler) => file.getLineAndCharacterOfPosition(handler.getStart()).line + 1);
}

const found = new Map(
  screenFiles(OWNER)
    .map(
      (full) =>
        [path.relative(OWNER, full), withoutMaintenance(readFileSync(full, 'utf8'))] as const,
    )
    .filter(([, lines]) => lines.length > 0),
);

describe('원장님 화면: 전체 점검 중 누르면 점검 문구 (OPS-43)', () => {
  it('실패 문구를 보여 주는 자리는 모두 점검 문구를 먼저 꺼낸다', () => {
    const missing = [...found]
      .filter(([file]) => !WAITING.includes(file))
      .map(([file, lines]) => `${file}: ${lines.join(', ')}번째 줄`);
    expect(missing).toEqual([]);
  });

  it('나중에 고칠 화면 목록에는 아직 고치지 않은 화면만 있다(고쳤으면 목록에서 지운다)', () => {
    expect(WAITING.filter((file) => !found.has(file))).toEqual([]);
  });

  it('검사가 실패를 받는 세 가지 모양을 모두 알아본다', () => {
    expect(withoutMaintenance('try { a(); } catch { setError(X); }')).toEqual([1]);
    expect(withoutMaintenance('a().catch(() => { setError(X); });')).toEqual([1]);
    expect(withoutMaintenance('a().then(() => {}, () => { setError(X); });')).toEqual([1]);
    expect(
      withoutMaintenance('try { a(); } catch (e) { setError(maintenanceMessageOf(e) ?? X); }'),
    ).toEqual([]);
    // 화면에 아무것도 보여 주지 않는 자리는 보지 않는다
    expect(withoutMaintenance('try { a(); } catch { return null; }')).toEqual([]);
  });
});
