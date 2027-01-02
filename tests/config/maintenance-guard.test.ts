// 서비스 점검(A-117, OPS-22) 중에 돈이 움직이는 길을 빠뜨리지 않게 막는다.
// 새 홀딩·결제 시작·환불을 시작하는 함수를 부르는 파일은 점검 확인(@/server/maintenance)도 같이 불러야 한다.
// 새 환불·취소 함수를 만들었는데 이 검사가 실패하면, 저장하기 전에 getPaymentPause(새 홀딩은 getHoldPause)를 부르고
// 막히는지 보는 테스트를 더한다. 점검 중에도 열어 두는 길이면 OPEN에 이유와 함께 적는다.
// 파일마다 점검 확인이 있는지만 본다. 함수마다 정말 막는지는 각 함수의 '서비스 점검' 테스트가 본다.

import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import ts from 'typescript';
import { describe, expect, it } from 'vitest';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));

/** 새 홀딩·결제 시작·환불을 시작하거나 이어서 하는 함수 */
const MONEY_FUNCTIONS = [
  'acquireHold',
  'acquireWindowHold',
  'createPendingOrder',
  'runCancelRefund',
  'runVoidRefund',
  'runOptionSkippedRefund',
  'runOptionRequestRefund',
  'finishOptionRefundAnswer',
  'refundPayment',
  'cancelPortOnePayment',
  'settleRequestedCancel',
  'settleStaleOptionRefund',
  'sweepOneOrder',
  'sweepStaleCancels',
  'sweepStaleOrders',
  'autoCancelOrder',
];

/** 점검을 확인하지 않는 파일과 그 이유 */
const OPEN: Record<string, string> = {
  // 이미 결제한 건의 확인과 웹훅은 점검 중에도 받는다
  'src/server/payments/webhook.ts': 'PG 결제 웹훅은 늘 열어 둔다',
  'src/server/payments/settle-order.ts':
    '이미 결제한 건의 확정·자동 취소(confirmPayment·웹훅이 부른다)',
  // 진입 함수가 점검을 확인한 뒤에 부르는 안쪽 함수
  'src/server/refunds/cancel-flow.ts': '취소 진입 함수 셋이 먼저 확인한다',
  'src/server/refunds/void-flow.ts': 'voidReservation이 먼저 확인한다',
  'src/server/refunds/refund-payment.ts': '환불 흐름 함수가 부르는 포트원 호출',
  'src/server/refunds/option-refund-flow.ts': '방문 처리·옵션 환불 답이 먼저 확인한다',
  'src/server/refunds/option-refund-answer.ts': '원장님·운영자 답하기가 먼저 확인한다',
  'src/server/payments/sweep-orders.ts': '결제 정리 작업과 [다시 시도]가 먼저 확인한다',
  'src/server/refunds/sweep-cancels.ts': '결제 정리 작업이 먼저 확인한다',
};

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) return sourceFiles(full);
    return /\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name) ? [full] : [];
  });
}

/** 이 파일이 부르는 함수 이름(주석·글자·import는 세지 않는다) */
function calledNames(file: string): Set<string> {
  const source = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest);
  const names = new Set<string>();
  const walk = (node: ts.Node) => {
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression)) {
      names.add(node.expression.text);
    }
    ts.forEachChild(node, walk);
  };
  walk(source);
  return names;
}

const files = sourceFiles(path.join(ROOT, 'src')).map((file) => ({
  path: path.relative(ROOT, file).split(path.sep).join('/'),
  calls: calledNames(file),
}));
const moneyFiles = files.filter(({ calls }) => MONEY_FUNCTIONS.some((name) => calls.has(name)));
const checksMaintenance = ({ calls }: { calls: Set<string> }) =>
  calls.has('getPaymentPause') || calls.has('getHoldPause');

describe('돈이 움직이는 길과 서비스 점검 (A-117)', () => {
  it('돈을 움직이는 함수를 부르는 파일은 모두 점검을 확인하거나, 열어 두는 이유가 적혀 있다', () => {
    const missing = moneyFiles.filter((file) => !checksMaintenance(file) && !(file.path in OPEN));
    expect(missing.map((file) => file.path)).toEqual([]);
  });

  it('점검 중에도 열어 둔다고 적은 파일은 점검을 확인하지 않고, 지금도 돈을 움직이는 함수를 부른다', () => {
    const open = moneyFiles.filter((file) => file.path in OPEN);
    expect(open.map((file) => file.path).sort()).toEqual(Object.keys(OPEN).sort());
    expect(open.filter(checksMaintenance).map((file) => file.path)).toEqual([]);
  });

  it('돈을 움직이는 함수 이름이 모두 지금 코드에 있다(이름이 바뀌면 이 목록도 고친다)', () => {
    const called = new Set(files.flatMap(({ calls }) => [...calls]));
    expect(MONEY_FUNCTIONS.filter((name) => !called.has(name))).toEqual([]);
  });

  it('실제로 막는 파일을 찾고 있다(빈 목록을 통과로 보지 않는다)', () => {
    expect(
      moneyFiles
        .filter(checksMaintenance)
        .map((file) => file.path)
        .sort(),
    ).toEqual([
      'src/app/api/cron/payments-sweep/route.ts',
      'src/server/admin/payment-issues.ts',
      'src/server/payments/checkout.ts',
      'src/server/refunds/admin-option-refund.ts',
      'src/server/refunds/admin-owner-fault-cancel.ts',
      'src/server/refunds/agreed-cancel.ts',
      'src/server/refunds/cancel.ts',
      'src/server/refunds/dispute-owner-fault.ts',
      'src/server/refunds/option-refund-request.ts',
      'src/server/refunds/owner-fault-cancel.ts',
      'src/server/refunds/void-reservation.ts',
      'src/server/slot-windows/actions.ts',
      'src/server/visits/admin-visit.ts',
      'src/server/visits/record-visit.ts',
    ]);
  });
});
