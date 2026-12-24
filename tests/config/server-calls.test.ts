// 버튼을 눌러 서버를 부르다가 연결이 끊겨도 화면이 통째로 오류 화면으로 바뀌지 않게 막는다(3-1 점검, OPS-34·ERR-05).
// 'use client' 파일에서 결과를 기다리는 곳(await)은 모두 try/catch 안이거나 .catch()가 붙어 있어야 한다.
// 잡지 않으면 startTransition 안에서는 화면 전체가 오류 화면으로 바뀌어 적던 글이 사라지고, 그 밖에서는 아무 안내 없이 멈춘다.
// 고치는 법: catch에서 창과 적던 글은 그대로 두고 그 자리에 문구를 보여 준다.
// 손님 화면 예: src/app/(customer)/(tabs)/slots/[slotId]/reserve-button.tsx, 운영자 화면 예: src/app/admin/result-unknown.ts

import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import ts from 'typescript';
import { describe, expect, it } from 'vitest';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));

/** 아직 잡지 않는 화면(12/24에 셌다). 담당자가 3-1 점검에서 고치고 그 줄을 지운다. 새로 더하지 않는다 */
const TO_FIX: readonly string[] = [
  // 손님 화면(정찬형, #1012)
  'src/app/(customer)/(tabs)/me/consent-switch.tsx',
  'src/app/(customer)/(tabs)/me/profile-form.tsx',
  'src/app/(customer)/(tabs)/reservations/[reservationId]/cancel-reservation.tsx',
  'src/features/map/region-picker.tsx',
  'src/features/map/use-my-location.ts',
  // 원장님 화면(정민석)
  'src/app/owner/join/owner-join-form.tsx',
  'src/app/owner/(console)/account/profile/profile-form.tsx',
  'src/app/owner/(console)/dashboard/close-slot-dialog.tsx',
  'src/app/owner/(console)/dashboard/close-window-dialog.tsx',
  'src/app/owner/(console)/dashboard/edit-window-dialog.tsx',
  'src/app/owner/(console)/reservations/visit-confirm-dialog.tsx',
  'src/app/owner/(console)/settings/business/business-info-form.tsx',
  'src/app/owner/(console)/settings/designers/designer-account-section.tsx',
  'src/app/owner/(console)/settings/designers/designer-hide-dialog.tsx',
  'src/app/owner/(console)/settings/designers/designer-manager.tsx',
  'src/app/owner/(console)/settings/designers/member-remove-dialog.tsx',
  'src/app/owner/(console)/settings/images/shop-images-manager.tsx',
  'src/app/owner/(console)/settings/images/shop-links-form.tsx',
  'src/app/owner/(console)/settings/menu/menu-manager.tsx',
  'src/app/owner/(console)/settings/menu/menu-photo-dialog.tsx',
  'src/app/owner/(console)/settings/payout/payout-form.tsx',
  'src/app/owner/(console)/settings/shop/shop-profile-form.tsx',
  'src/app/owner/(console)/slots/[slotId]/relist/relist-actions.tsx',
  'src/app/owner/(console)/slots/partial-close/partial-close-form.tsx',
  'src/app/owner/(console)/slots/slot-form.tsx',
  'src/app/owner/(console)/slots/window/window-form.tsx',
];

/** 여기서 잡지 않아도 되는 곳: 파일, 부르는 이름, 이유 */
const HANDLED: readonly (readonly [file: string, call: string, why: string])[] = [
  [
    'src/app/(customer)/(focus)/payment/result/payment-result-view.tsx',
    'check',
    '안에서 잡아 실패 상태를 돌려준다',
  ],
  [
    'src/app/(customer)/(tabs)/hold-switch-dialog.tsx',
    'getMyActiveHold',
    '[예약하기] 두 곳(reserve-button, window-picker)이 try 안에서 부른다',
  ],
  [
    'src/app/(customer)/(tabs)/hold-switch-dialog.tsx',
    'state.holdAgain',
    '[예약하기]의 hold를 다시 부른다. hold가 안에서 잡는다',
  ],
  [
    'src/app/(customer)/(tabs)/home/favorites/interest-button.tsx',
    'interests.toggle',
    '안에서 잡아 하트를 되돌리고 문구를 돌려준다',
  ],
  [
    'src/app/(customer)/(tabs)/home/favorites/slot-interests.tsx',
    'toggle',
    '안에서 잡아 하트를 되돌리고 문구를 돌려준다',
  ],
  [
    'src/app/owner/(console)/settings/designers/designer-account-section.tsx',
    'writeText',
    '주소 복사라 서버를 부르지 않는다. 안에서 잡아 false를 돌려준다',
  ],
  [
    'src/app/owner/(console)/settings/designers/designer-photo-picker.tsx',
    'sign',
    '사진 올리기 도우미. 부르는 두 화면(profile-form, designer-manager)이 잡는다',
  ],
  [
    'src/app/owner/(console)/settings/designers/designer-photo-picker.tsx',
    'uploadToSignedUrl',
    '사진 올리기 도우미. 부르는 두 화면(profile-form, designer-manager)이 잡는다',
  ],
  [
    'src/app/owner/(console)/settings/menu/menu-photo-dialog.tsx',
    'preparePhoto',
    '브라우저에서 사진만 줄인다. 서버를 부르지 않는다',
  ],
  ['src/components/ui/inquiry-form.tsx', 'Promise.all', '사진마다 안에서 잡는다'],
  ['src/features/push/use-push-alerts.ts', 'subscribePush', '안에서 잡아 문구를 돌려준다'],
  ['src/features/push/use-push-alerts.ts', 'unsubscribePush', '안에서 잡아 문구를 돌려준다'],
];

/** 어디서 불러도 되는 함수. 안에서 모두 잡는다 */
const SAFE_CALLS = ['resizeImage'];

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

/** 잡지 않는 곳 하나. call은 부르는 이름(예: state.holdAgain) */
type Found = { file: string; at: string; call: string };

const found: Found[] = screenFiles(path.join(ROOT, 'src')).flatMap((full) => {
  const file = path.relative(ROOT, full).split(path.sep).join('/');
  return uncaughtAwaits(readFileSync(full, 'utf8')).map((at) => ({
    file,
    at,
    call: /await ([\w.]+)\(/.exec(at)?.[1] ?? '',
  }));
});
const isHandled = ({ file, call }: Found) =>
  SAFE_CALLS.includes(call) || HANDLED.some((each) => each[0] === file && each[1] === call);
const uncaught = found.filter((each) => !isHandled(each));

describe('화면에서 서버 부르기 (3-1, OPS-34·ERR-05)', () => {
  it('연결이 끊겨도 그 자리에서 안내하도록 모두 잡는다', () => {
    const missed = uncaught
      .filter(({ file }) => !TO_FIX.includes(file))
      .map(({ file, at }) => `${file}:${at}`);
    expect(missed, 'try/catch로 잡고 그 자리에 문구를 보여 주세요').toEqual([]);
  });

  it('다 고친 화면은 남은 목록에서 지운다', () => {
    const fixed = TO_FIX.filter((file) => !uncaught.some((each) => each.file === file));
    expect(fixed, '다 고쳤어요. 이 파일의 TO_FIX에서 이 줄을 지워 주세요').toEqual([]);
  });

  it('잡지 않아도 되는 곳의 목록이 지금 코드와 맞는다', () => {
    const gone = HANDLED.filter(
      ([file, call]) => !found.some((each) => each.file === file && each.call === call),
    );
    expect(gone, '코드가 바뀌었어요. HANDLED에서 이 줄을 지워 주세요').toEqual([]);
  });

  it('검사가 화면 파일을 실제로 읽는다', () => {
    const waiting = (dir: string) =>
      screenFiles(path.join(ROOT, dir)).filter((file) => {
        const source = readFileSync(file, 'utf8');
        return source.startsWith("'use client'") && source.includes('await ');
      }).length;
    expect(waiting('src/app/admin')).toBeGreaterThan(20);
    expect(waiting('src/app/owner')).toBeGreaterThan(20);
    expect(waiting('src/app/(customer)')).toBeGreaterThan(20);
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
