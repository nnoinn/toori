import { expect, type Locator, type Page, test } from '@playwright/test';

import { shortDate } from './support/dates';
import { ownerShopId, signInAs, withDb } from './support/seed';

// 원장님 정산 내역(#23 원장님 E2E 6번 흐름, S-501 정산서·S-502 거래 내역).
// 시드 원장님 A(샘플 헤어 중앙역점)에는 샘플 정산 두 장이 있다(scripts/seed-data.mjs SETTLEMENT_SAMPLES, 모두 고객 B의 예약):
// 시드를 넣은 날 바로 전 목요일 지급 준비 중(이용 완료 2건), 그 전 목요일 지급 완료(이용 완료·고객 취소·노쇼 1건씩).
// 기댓값은 DB의 정산 기록(settlements·settlement_items) 그대로다. 금액 계산은 시드 테스트(tests/db/seed.test.ts)와
// 정산 계산 테스트가 보고, 여기서는 화면이 그 기록을 맞게 보여 주는지 본다(테스트 규칙 1: 테스트 안에서 다시 계산하지 않는다).
// 다른 E2E가 만든 거래(결제·취소)는 오늘 처리돼서 아래 기간에 들어오지 않고, 거래 내역에서는 시드 거래만 예약번호로 찾는다
const OWNER = 'owner-a';
const OWNER_EMAIL = 'owner-a@seed.test';
const KST_MS = 9 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

// 원장님 화면의 폰 배치는 사이클 5단계에서 만들어서, 그 전까지 PC에서만 본다(#592 3차 폰 크기 실행에서 건너뛴다)
test.skip(
  ({ isMobile }) => isMobile,
  '원장님 화면의 폰 배치는 사이클 5단계에서 만들어서, 그 전까지 PC에서만 본다',
);

type Statement = {
  payoutDate: string;
  periodStart: string;
  status: 'pending' | 'paid';
  itemCount: number;
  totalBaseAmount: number;
  totalFeeAmount: number;
  payoutAmount: number;
  paidAt: Date | null;
  items: StatementItem[];
};

type StatementItem = {
  code: string;
  menuName: string;
  kind: 'sale' | 'no_show' | 'penalty';
  salePrice: number;
  penaltyRate: number | null;
  hoursBeforeStart: number | null;
  baseAmount: number;
  paymentFeeRate: number;
  paymentFee: number;
  paymentFeeVat: number;
  payoutAmount: number;
};

// 화면의 종류 이름(S-502). 정산서 건수 줄은 이용 완료 → 노쇼 → 고객 취소 순서다
const KIND_LABELS = { sale: '이용 완료', no_show: '노쇼', penalty: '고객 취소' } as const;
const STATUS_LABELS = { pending: '지급 준비 중', paid: '지급 완료' } as const;

test('정산서는 지급일마다 한 장이고 펼치면 정산 계산과 거래가 보이며, 거래 내역에서 거래마다 기준 금액이 어떻게 나왔는지 본다', async ({
  page,
  context,
  baseURL,
}) => {
  await signInAs(context, OWNER, baseURL!);
  const [recent, earlier] = await seedStatements();
  // 거래(방문·노쇼 처리나 취소)는 지급일 4~6일 전이라, 그 전 지급일 7일 전부터 바로 전 지급일까지 보면 두 장의 거래가 모두 들어온다
  const from = addDays(earlier.payoutDate, -7);
  const to = recent.payoutDate;

  // 1. 정산 내역은 이번 달로 열린다. 시작일·끝일을 골라 [기간 보기]
  await page.goto('/owner/settlements');
  const periodForm = page.getByRole('form', { name: '기간 직접 고르기' });
  await periodForm.getByLabel('시작일').fill(from);
  await periodForm.getByLabel('끝일').fill(to);
  await periodForm.getByRole('button', { name: '기간 보기' }).click();
  await expect(page).toHaveURL(new RegExp(`/owner/settlements\\?from=${from}&to=${to}$`));
  // 기간 이름은 기간 고르기 옆(거래 내역 탭은 "이 기간 합계" 카드에도) 보인다
  await expect(page.getByText(rangeLabel(from, to), { exact: true }).first()).toBeVisible();

  // 2. [정산서]: 지급일이 늦은 것부터 한 장씩. 건수·종류별 건수·기준 금액·실지급액·상태가 정산 기록과 같다
  const rows = statementRows(page);
  await expect(rows).toHaveCount(2);
  await expectStatementRow(rows.nth(0), recent);
  await expectStatementRow(rows.nth(1), earlier);
  // 바로 전 장의 기간은 그 전 지급일 다음 날부터다
  await expect(rows.nth(0)).toContainText(
    rangeLabel(addDays(earlier.payoutDate, 1), recent.payoutDate),
  );

  // 3. 지급 완료 장을 누르면 펼친다: 정산 계산, 지급, 이 정산서의 거래
  await rows.nth(1).click();
  await expect(page).toHaveURL(new RegExp(`payout=${earlier.payoutDate}$`));
  await expect(rows.nth(1)).toHaveAttribute('aria-expanded', 'true');
  await expect(rows.nth(0)).toHaveAttribute('aria-expanded', 'false');
  // 펼친 장(줄과 그 아래 펼친 칸이 한 목록 칸에 있다)
  const detail = page.locator('li').filter({ has: page.locator('a[aria-expanded="true"]') });
  const calc = section(detail, '정산 계산');
  await expect(row(calc, '거래')).toContainText(`${earlier.itemCount}건`);
  await expect(row(calc, '거래')).toContainText('이용 완료 1건 · 노쇼 1건 · 고객 취소 1건');
  await expect(row(calc, '기준 금액 합계')).toContainText(won(earlier.totalBaseAmount));
  // 오픈 기간은 플랫폼 수수료 0%(X-205), 결제 수수료는 정산 기록 그대로
  await expect(row(calc, '플랫폼 수수료 + VAT')).toContainText(`− ${won(0)}`);
  await expect(row(calc, '결제 수수료 + VAT')).toContainText(`− ${won(earlier.totalFeeAmount)}`);
  await expect(row(calc, '뗀 패널티')).toContainText(`− ${won(0)}`);
  await expect(row(calc, '실지급액')).toContainText(won(earlier.payoutAmount));
  const payout = section(detail, '지급');
  await expect(payout).toContainText(`${shortDate(earlier.payoutDate)} 지급 완료`);
  await expect(row(payout, '지급한 시각')).toContainText(kstLabel(earlier.paidAt!));
  await expect(
    detail.getByRole('heading', { name: `이 정산서의 거래 ${earlier.itemCount}건` }),
  ).toBeVisible();
  for (const item of earlier.items) {
    await expectItemSummary(itemRow(detail, item), item, earlier);
  }

  // 고객 취소 거래를 펼치면 기준 금액이 판매가 × 위약금 비율로 나온 식과 결제 수수료가 보인다(X-202·X-205)
  const cancelled = earlier.items.find((item) => item.kind === 'penalty')!;
  const cancelledRow = itemRow(detail, cancelled);
  await cancelledRow.locator('summary').click();
  await expect(cancelledRow).toHaveAttribute('open', '');
  await expect(row(section(cancelledRow, '거래'), '고객이 취소한 시각')).toContainText(
    `시작 ${cancelled.hoursBeforeStart}시간 전`,
  );
  const cancelledCalc = section(cancelledRow, '정산 계산');
  await expect(row(cancelledCalc, '기준 금액')).toContainText(
    `판매가 ${won(cancelled.salePrice)} × ${cancelled.penaltyRate}% = ${won(cancelled.baseAmount)}`,
  );
  await expect(
    row(cancelledCalc, `결제 수수료 (기준 금액의 ${cancelled.paymentFeeRate}%)`),
  ).toContainText(`− ${won(cancelled.paymentFee)}`);
  await expect(row(cancelledCalc, '결제 수수료 VAT')).toContainText(
    `− ${won(cancelled.paymentFeeVat)}`,
  );
  await expect(row(cancelledCalc, '정산액')).toContainText(won(cancelled.payoutAmount));

  // 4. 펼친 장을 다시 누르면 접는다. 보던 기간은 그대로다
  await rows.nth(1).click();
  await expect(page).toHaveURL(new RegExp(`/owner/settlements\\?from=${from}&to=${to}$`));
  await expect(rows.nth(1)).toHaveAttribute('aria-expanded', 'false');
  await expect(page.getByRole('heading', { name: /^이 정산서의 거래/ })).toHaveCount(0);

  // 5. [거래 내역]: 기간은 그대로이고, 두 장의 거래가 거래마다 한 줄로 보인다
  await page
    .getByRole('navigation', { name: '정산 내역 보기' })
    .getByRole('link', { name: '거래 내역' })
    .click();
  await expect(page).toHaveURL(
    new RegExp(`/owner/settlements\\?view=items&from=${from}&to=${to}$`),
  );
  // 기간 이름은 기간 고르기 옆(거래 내역 탭은 "이 기간 합계" 카드에도) 보인다
  await expect(page.getByText(rangeLabel(from, to), { exact: true }).first()).toBeVisible();
  for (const statement of [recent, earlier]) {
    for (const item of statement.items) {
      await expectItemSummary(itemRow(page, item), item, statement);
    }
  }

  // 노쇼 거래를 펼치면 기준 금액은 판매가 그대로다(위약금 100%, 결제 금액이 정산에 들어간다, S-406)
  const noShow = earlier.items.find((item) => item.kind === 'no_show')!;
  const noShowRow = itemRow(page, noShow);
  await noShowRow.locator('summary').click();
  await expect(noShowRow).toHaveAttribute('open', '');
  await expect(row(section(noShowRow, '정산 계산'), '기준 금액')).toContainText(
    `판매가 ${won(noShow.salePrice)} 그대로`,
  );
  await expect(row(section(noShowRow, '정산 계산'), '정산액')).toContainText(
    won(noShow.payoutAmount),
  );
});

// 보류 중인 거래는 시드에 없어서, 정산 전 거래에 이의제기를 하나 넣고 끝나면 지운다(다른 테스트의 정산 금액이 바뀌지 않게)
const HELD_DISPUTE = 'E2E 보류 중인 거래 링크 확인';
const removeHeldDispute = () =>
  withDb((sql) => sql`delete from disputes where content = ${HELD_DISPUTE}`);

test.describe('보류 중인 거래가 있을 때', () => {
  test.beforeEach(async () => {
    await removeHeldDispute();
    await withDb(async (sql) => {
      const added = await sql`
        insert into disputes (reservation_id, type, content, status, channel, received_at)
        select r.id, 'after_start', ${HELD_DISPUTE}, 'open', 'app', now()
        from reservations r
        join slots s on s.id = r.slot_id
        where s.shop_id = (${ownerShopId(sql, OWNER_EMAIL)}) and r.visit_result is not null
          and not exists (select 1 from settlement_items si where si.order_id = r.order_id)
          and not exists (select 1 from disputes d where d.reservation_id = r.id)
        order by s.start_at desc
        limit 1
        returning id`;
      expect(added, '시드 원장님 A의 방문·노쇼 처리한, 아직 정산하지 않은 거래').toHaveLength(1);
    });
  });
  test.afterEach(removeHeldDispute);

  test('[보류 중인 거래 보기]를 누르고 다른 화면에 다녀와도, [뒤로] 한 번에 정산 내역으로 돌아온다', async ({
    page,
    context,
    baseURL,
  }) => {
    await signInAs(context, OWNER, baseURL!);
    await page.goto('/owner/settlements');
    const title = page.getByRole('heading', { level: 1, name: '정산 내역', exact: true });
    const heldTitle = page.getByRole('heading', { name: '보류 중인 거래 1건', exact: true });

    await page.getByRole('link', { name: '보류 중인 거래 보기', exact: true }).click();
    await expect(page).toHaveURL(/\/owner\/settlements#held-items$/);
    await expect(heldTitle).toBeInViewport();

    const settings = page.getByRole('heading', { level: 1, name: '매장 설정', exact: true });
    await page.getByRole('link', { name: '매장 설정', exact: true }).click();
    await expect(settings).toBeVisible();

    // 예전에는 주소만 정산 내역으로 바뀌고 화면은 매장 설정 그대로였다(#1161)
    await page.goBack();
    await expect(title).toBeVisible();
    await expect(heldTitle).toBeVisible();
    await expect(settings).toBeHidden();
  });
});

/** 정산서 목록의 줄(누르면 펼치거나 접는 링크) */
function statementRows(page: Page) {
  return page.locator('a[aria-expanded]');
}

/** 접힌 정산서 줄: 지급일, 건수와 종류별 건수, 기준 금액, 실지급액, 상태 */
async function expectStatementRow(statementRow: Locator, statement: Statement) {
  await expect(statementRow).toContainText(shortDate(statement.payoutDate));
  await expect(statementRow).toContainText(`${statement.itemCount}건`);
  await expect(statementRow).toContainText(countsText(statement.items));
  await expect(statementRow).toContainText(won(statement.totalBaseAmount));
  await expect(statementRow).toContainText(won(statement.payoutAmount));
  await expect(statementRow).toContainText(STATUS_LABELS[statement.status]);
}

/** 접힌 거래 줄: 예약번호, 메뉴, 종류, 기준 금액, 정산액, "지급일 지급 완료·지급 준비 중" */
async function expectItemSummary(item: Locator, expected: StatementItem, statement: Statement) {
  const summary = item.locator('summary');
  await expect(summary).toContainText(expected.menuName);
  await expect(summary).toContainText(KIND_LABELS[expected.kind]);
  await expect(summary).toContainText(won(expected.baseAmount));
  await expect(summary).toContainText(won(expected.payoutAmount));
  await expect(summary).toContainText(
    `${shortDate(statement.payoutDate)} ${STATUS_LABELS[statement.status]}`,
  );
}

/** 거래 줄(<details>). 접힌 줄에 보이는 예약번호(1234-5678-9012 모양)로 찾는다 */
function itemRow(scope: Page | Locator, item: StatementItem) {
  return scope.locator('details').filter({ hasText: codeLabel(item.code) });
}

/** 펼친 칸 묶음(정산 계산·지급·거래). 제목 바로 위 <section>이고, 같은 이름이 여럿이면 앞에 있는 것 */
function section(scope: Locator, title: string) {
  return scope.getByRole('heading', { name: title, exact: true }).first().locator('xpath=..');
}

/** 칸 묶음 안의 "이름 — 값" 한 줄(값 아래 흐린 글자 포함) */
function row(scope: Locator, label: string) {
  return scope.getByText(label, { exact: true }).locator('xpath=../..');
}

/** 종류별 건수. 0건인 종류는 뺀다. 예: "이용 완료 1건 · 노쇼 1건 · 고객 취소 1건" */
function countsText(items: StatementItem[]): string {
  return (['sale', 'no_show', 'penalty'] as const)
    .map((kind) => [kind, items.filter((item) => item.kind === kind).length] as const)
    .filter(([, count]) => count > 0)
    .map(([kind, count]) => `${KIND_LABELS[kind]} ${count}건`)
    .join(' · ');
}

/** 원장님 A 샵의 정산 두 장(지급일이 늦은 것부터)과 그 거래. 시드의 샘플 정산 그대로인지 먼저 본다 */
async function seedStatements(): Promise<[Statement, Statement]> {
  return withDb(async (sql) => {
    const statements = await sql<Omit<Statement, 'items'>[]>`
      select st.period_end::text as "payoutDate", st.period_start::text as "periodStart", st.status,
        st.item_count as "itemCount", st.total_base_amount as "totalBaseAmount",
        st.total_fee_amount as "totalFeeAmount", st.payout_amount as "payoutAmount", st.paid_at as "paidAt"
      from settlements st
      where st.shop_id = (${ownerShopId(sql, OWNER_EMAIL)})
      order by st.period_end desc`;
    expect(
      statements.map(({ status, itemCount }) => ({ status, itemCount })),
      '시드 원장님 A의 샘플 정산(바로 전 목요일, 그 전 목요일)',
    ).toEqual([
      { status: 'pending', itemCount: 2 },
      { status: 'paid', itemCount: 3 },
    ]);
    expect(
      Date.parse(statements[0].payoutDate) - Date.parse(statements[1].payoutDate),
      '두 지급일은 일주일 차이',
    ).toBe(7 * DAY_MS);

    const withItems = await Promise.all(
      statements.map(async (statement) => {
        const items = await sql<StatementItem[]>`
          select r.code, s.menu_name as "menuName", si.kind, o.sale_price as "salePrice",
            rf.penalty_rate as "penaltyRate",
            r.hours_before_start_at_cancel::float8 as "hoursBeforeStart",
            si.base_amount as "baseAmount", si.payment_fee_rate::float8 as "paymentFeeRate",
            si.payment_fee as "paymentFee", si.payment_fee_vat as "paymentFeeVat",
            si.payout_amount as "payoutAmount"
          from settlement_items si
          join settlements st on st.id = si.settlement_id
          join orders o on o.id = si.order_id
          join reservations r on r.order_id = si.order_id
          join slots s on s.id = r.slot_id
          left join refunds rf on rf.reservation_id = r.id
          where st.shop_id = (${ownerShopId(sql, OWNER_EMAIL)}) and st.period_end = ${statement.payoutDate}
          order by si.kind, r.code`;
        return { ...statement, items };
      }),
    );
    const [recent, earlier] = withItems;
    expect(
      recent.items.map((item) => item.kind),
      '바로 전 장의 거래',
    ).toEqual(['sale', 'sale']);
    expect(
      earlier.items.map((item) => item.kind).sort(),
      '그 전 장의 거래(이용 완료·노쇼·고객 취소)',
    ).toEqual(['no_show', 'penalty', 'sale']);
    return [recent, earlier];
  });
}

/** 'YYYY-MM-DD'에 며칠 더하기 */
function addDays(dateKey: string, days: number): string {
  return new Date(Date.parse(dateKey) + days * DAY_MS).toISOString().slice(0, 10);
}

/** 기간 "11/12(목) ~ 11/26(목)". 해가 다르면 "2026. 12/24(목) ~ 2027. 1/7(목)"처럼 연도를 붙인다 */
function rangeLabel(from: string, to: string): string {
  if (from.slice(0, 4) === to.slice(0, 4)) return `${shortDate(from)} ~ ${shortDate(to)}`;
  return `${from.slice(0, 4)}. ${shortDate(from)} ~ ${to.slice(0, 4)}. ${shortDate(to)}`;
}

/** 한국 시각 "11/19(목) 10:00" */
function kstLabel(date: Date): string {
  const kst = new Date(date.getTime() + KST_MS).toISOString();
  return `${shortDate(kst.slice(0, 10))} ${kst.slice(11, 16)}`;
}

/** "45,000원" */
function won(amount: number): string {
  return `${amount.toLocaleString('ko-KR')}원`;
}

/** 예약번호 숫자 12자리 → "1234-5678-9012"(#262) */
function codeLabel(code: string): string {
  return `${code.slice(0, 4)}-${code.slice(4, 8)}-${code.slice(8)}`;
}
