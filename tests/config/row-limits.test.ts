// 조회를 숫자로 자르는 곳(`.limit(…)`)마다 넘친 것이 어떻게 되는지 적혀 있는지 본다(OPS-47).
// 12/25까지 새 매물 알림은 하루 1,000명까지만 갔다. 1,001번째 손님은 알림을 받지 못하는데 아무 데도 보이지 않았다.
// 자르는 것은 괜찮다. 넘친 것이 조용히 빠지지만 않으면 된다: 쪽을 넘겨 끝까지 보거나, 다음 차례가 이어서 하거나,
// 몇 개까지인지 화면이 알려 준다.
// 걸리면: 넘친 것이 어떻게 되는지 확인하고 맞는 표에 한 줄을 더한다. 조용히 빠지면 표에 적지 말고 코드를 고친다.
// 하나만 읽는 `.limit(1)`과 쪽 번호(`.limit(…).offset(…)`)는 적지 않아도 된다.

import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import ts from 'typescript';
import { describe, expect, it } from 'vitest';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));

/** 파일, 자르는 수(코드에 적은 그대로), 넘친 것은 어떻게 되는지 */
type Row = readonly [file: string, limit: string, rest: string];

/** [더 보기]나 쪽 번호로 끝까지 볼 수 있다 */
const PAGED: readonly Row[] = [
  [
    'src/features/map/slot-list/queries.ts',
    'SLOT_PAGE_SIZE + 1',
    '매물 목록은 이어서 불러오고, 샵 프로필은 [더 보기]',
  ],
  ['src/server/accounts/history-store.ts', 'range.take', '이용 기록의 쪽 번호'],
  ['src/server/notifications/inbox-store.ts', 'input.limit', '알림함의 [더 보기]'],
];

/** 다음 차례가 남은 것을 이어서 한다. 끝낸 것은 조건에서 빠지거나 뒤로 가서, 같은 것만 되풀이해 보지 않는다 */
const CONTINUED: readonly Row[] = [
  ['src/server/accounts/withdrawal-erase-store.ts', 'input.limit', '다음 날 이어서 지운다'],
  ['src/server/inquiries/cleanup-store.ts', 'limit', '다음 날 이어서 지운다'],
  [
    'src/server/notifications/digest-store.ts',
    'input.limit',
    '500명씩 이어서 읽고, 시간이 모자라면 5분 뒤 이어서 넣는다',
  ],
  ['src/server/notifications/push-queue-store.ts', 'limit', '바로, 또는 5분 뒤 이어서 보낸다'],
  ['src/server/notifications/rating-prompt-store.ts', 'limit', '5분 뒤 이어서 묻는다'],
  ['src/server/notifications/reminder-store.ts', 'limit', '5분 뒤 이어서 보낸다'],
  ['src/server/payments/order-store.ts', 'input.limit', '10분 뒤 안 본 주문부터 본다'],
  ['src/server/refunds/agreed-cancel-store.ts', 'input.limit', '5분 뒤 이어서 만료로 바꾼다'],
  [
    'src/server/refunds/option-refund-request-store.ts',
    'input.limit',
    '5분 뒤 이어서 운영자에게 넘긴다',
  ],
  ['src/server/shops/business-doc-wait-retry-store.ts', 'limit', '10분 뒤 이어서 한다'],
  ['src/server/visits/auto-visit-store.ts', 'input.limit', '5분 뒤 이어서 방문으로 처리한다'],
  ['src/server/visits/auto-visit-store.ts', 'limit', '5분 뒤 이어서 묻는다'],
];

/** 더 있다는 것이나 전체 수를 화면이 알려 주거나, 몇 개면 되는 것 */
const ENOUGH: readonly Row[] = [
  ['src/app/admin/jobs/queries.ts', 'limit', "'최근 실행 기록'이라고 적는다"],
  ['src/app/admin/notify/queries.ts', 'limit', "'운영자 기록에서 모두 보기'를 둔다"],
  [
    'src/app/admin/shops/cancel-stats-queries.ts',
    'SHOP_CANCEL_RECENT_LIMIT',
    "전체 수와 '최근 10건만 보여요'를 적는다",
  ],
  ['src/app/admin/shops/doc-wait-queries.ts', 'limit', '첫 화면 카드. 전체 수를 같이 적는다'],
  [
    'src/app/admin/shops/member-queries.ts',
    'ENDED_MEMBER_LIMIT',
    "전체 수와 '최근 20개만 보여요'를 적는다",
  ],
  ['src/app/admin/shops/queries.ts', 'limit', '첫 화면 카드. 전체 수를 같이 적는다'],
  [
    'src/app/admin/shops/same-business-queries.ts',
    'SAME_BUSINESS_SHOP_LIMIT',
    '사업자등록번호 하나로 스무 곳 넘게 신청하는 일은 없다고 본다',
  ],
  [
    'src/app/admin/shops/slot-control-queries.ts',
    'SHOP_SLOT_CONTROL_LIMIT',
    "'전체 보기(더 있어요)'를 둔다",
  ],
  [
    'src/app/owner/(console)/slots/slot-preset-store.ts',
    'PRESET_ROWS',
    '최근 올린 조합 여섯 개를 고르려고 넉넉히 읽는다',
  ],
  ['src/features/map/slot-list/queries.ts', 'SIMILAR_LIMIT', '검색 결과 아래의 추천'],
  [
    'src/features/map/slot-list/queries.ts',
    'pinLimit + 1',
    '넘으면 핀 대신 시·군·구마다 모두 센 매물 수를 보여 준다',
  ],
  ['src/server/admin/notification-issues-store.ts', 'input.limit', '종 상자의 최근 몇 개'],
  ['src/server/cron/run-history.ts', 'RECENT_RUNS', '점검으로 쉰 차례는 최근 실행 50번이면 찾는다'],
];

/** 지금은 조용히 빠진다(12/25에 셌다). 담당자가 3-1 점검에서 고치고 그 줄을 지운다. 새로 더하지 않는다 */
const TO_FIX: readonly Row[] = [
  // 손님 화면(정찬형, #1012)
  ['src/features/map/slot-list/queries.ts', 'FAVORITE_SLOT_LIMIT', '손-4'],
  [
    'src/app/(customer)/(tabs)/home/favorites/slot-interest-store.ts',
    'INTEREST_SLOT_LIMIT',
    '손-4',
  ],
  // 서버와 운영자 화면(강규민, #1023)
  ['src/server/slot-windows/store.ts', 'input.limit', '서-19'],
  ['src/app/admin/users/queries.ts', 'RECENT_RESERVATIONS', '운-1'],
];

/** `.limit(…)`과 같은 줄기에 `.offset(…)`이 있으면 쪽 번호다 */
function hasOffset(call: ts.CallExpression): boolean {
  let outer: ts.Node = call;
  while (ts.isPropertyAccessExpression(outer.parent) && ts.isCallExpression(outer.parent.parent)) {
    if (outer.parent.name.text === 'offset') return true;
    outer = outer.parent.parent;
  }
  return /\.offset\(/.test(call.expression.getText());
}

/** 조회를 자르는 수. 하나만 읽거나 쪽 번호면 뺀다. SQL로 쓴 `limit ${…}`도 찾는다 */
function rowLimits(source: string): string[] {
  // 자르는 말이 있는 파일만 코드로 읽는다(src 전체를 읽으면 오래 걸린다)
  if (!/\.limit\(|\blimit\s/i.test(source)) return [];
  const file = ts.createSourceFile(
    'query.tsx',
    source,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TSX,
  );
  const found = new Set<string>();
  const visit = (node: ts.Node) => {
    if (
      ts.isCallExpression(node) &&
      ts.isPropertyAccessExpression(node.expression) &&
      node.expression.name.text === 'limit' &&
      node.arguments.length === 1 &&
      !hasOffset(node)
    ) {
      found.add(node.arguments[0].getText());
    }
    if (ts.isTaggedTemplateExpression(node) && node.tag.getText().startsWith('sql')) {
      const text = node.template.getText();
      for (const match of text.matchAll(/\blimit\s+(?:\$\{([^}]+)\}|(\d+))(?!\s*offset)/gi)) {
        found.add(match[1] ?? match[2]);
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  found.delete('1');
  return [...found];
}

describe('조회를 자르는 곳마다 넘친 것이 어떻게 되는지 적는다 (OPS-47)', () => {
  it('자르는 수를 찾아내고, 하나만 읽는 것과 쪽 번호는 뺀다', () => {
    expect(rowLimits('db.select().from(shops).orderBy(asc(shops.id)).limit(MAX);')).toEqual([
      'MAX',
    ]);
    expect(rowLimits('db.select().from(shops).limit(input.limit);')).toEqual(['input.limit']);
    expect(rowLimits('db.select().from(shops).limit(1);')).toEqual([]);
    expect(rowLimits('db.select().from(shops).limit(SIZE).offset(offset);')).toEqual([]);
    expect(rowLimits('db.select().from(shops).offset(offset).limit(SIZE);')).toEqual([]);
  });

  it('SQL로 쓴 limit도 찾는다', () => {
    expect(rowLimits('db.execute(sql`select id from shops limit ${max}`);')).toEqual(['max']);
    expect(rowLimits('db.execute(sql`select id from shops limit 200`);')).toEqual(['200']);
    expect(rowLimits('const path = sql<string>`(select path from images limit 1)`;')).toEqual([]);
  });

  it('조회를 자르는 곳은 모두 표에 있고, 표에는 없는 코드가 남아 있지 않다', () => {
    const inCode = readdirSync(path.join(ROOT, 'src'), { recursive: true, encoding: 'utf8' })
      .map((name) => `src/${name.replaceAll('\\', '/')}`)
      .filter((name) => /\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name))
      .flatMap((name) =>
        rowLimits(readFileSync(path.join(ROOT, name), 'utf8')).map((limit) => `${name} ${limit}`),
      );
    const inTable = [...PAGED, ...CONTINUED, ...ENOUGH, ...TO_FIX].map(
      ([file, limit]) => `${file} ${limit}`,
    );
    expect(
      inCode.filter((each) => !inTable.includes(each)),
      '조회를 숫자로 자르는 곳이 새로 생겼어요. 그 수를 넘은 손님·샵·매물이 어떻게 되는지 확인하고 이 파일의 맞는 표에 한 줄을 더해 주세요. 조용히 빠지면 표에 적지 말고 코드를 고쳐 주세요',
    ).toEqual([]);
    expect(
      inTable.filter((each) => !inCode.includes(each)),
      '이제 없는 코드예요. 이 파일의 표에서 그 줄을 지워 주세요',
    ).toEqual([]);
  });
});
