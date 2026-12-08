import { expect, type Locator, test } from '@playwright/test';

import { bookingRows, insertBookings } from '../../scripts/dev-db.mjs';

import { ownerShopId, signInAs, withDb } from './support/seed';

// 원장님 월별 통계(#23 원장님 E2E 15번 흐름, S-504, SETTLE-14·15).
// 위 카드의 살린 시간·추가 수입, 할인율별 예약 다섯 줄(더하면 추가 수입과 같다), 판매율이 없는 것, 달력 날 칸에서 그날 거래 내역으로 가는 것을 본다.
// 추가 수입은 정산 내역(getSettlementItems)의 정산액이다. 결제 수수료율(PAYMENT_FEE_RATE)이 정해지기 전에는 정산 전 거래의
// 정산액이 [미정]이라, 테스트가 거래와 함께 지급 완료 정산(정산 줄에 결제 수수료를 적은 것, scripts/seed.mjs 샘플 정산과 같은 모양)을 넣는다.
// 매물이 없는 시드 원장님 L(샘플 헤어 정왕, scripts/seed-data.mjs)의 지난달에 넣는다. 시흥시 샵이라 고객 화면에 나오지 않고,
// 지난달이라 이번 달 며칠에 돌려도(1일 새벽이어도) 넣을 날이 지나 있다. 메뉴 "커트" 21,000원 60분.
// 샵 L은 주간 권유·튜토리얼 E2E도 쓴다. E2E는 하나씩 차례로 돌고(playwright.config.ts workers 1),
// 튜토리얼은 샵 L에 매물이 하나도 없어야 체크 목록이 3/4로 보여서, 넣은 것은 끝나면 모두 지운다
const OWNER = 'owner-l';
const OWNER_EMAIL = 'owner-l@seed.test';
// 거래의 손님. 끝나면 지우므로 누구여도 되지만, 첫 방문 안내 같은 다른 흐름과 엮이지 않게 이미 이용 이력이 있는 B로 한다
const CUSTOMER_EMAIL = 'customer-b@seed.test';
const MENU = '커트';
// 이 테스트가 넣은 주문·정산 표시. 끝나면 이것으로 찾아 지운다
const PAYMENT_PREFIX = 'e2e_owner_stats_';
// 정산 줄에 적는 결제 수수료율(%). 정산된 거래는 이 기록 그대로 보여서 아직 정하지 않은 정책 값과 상관없다
const PAYMENT_FEE_RATE = 3;
const MINUTE_MS = 60 * 1000;
const HOUR_MS = 60 * MINUTE_MS;
const KST_OFFSET_MS = 9 * HOUR_MS;
const DISCOUNT_RATES = [10, 20, 30, 40, 50] as const;

// 지난달 넣을 거래(날, 한국 시각, 할인율, 결과). 11일에는 방문 완료가 둘이다. 방문·노쇼는 끝나고 1시간 뒤에 처리했다(bookingRows)
const DEALS = [
  { day: 10, at: '11:00', rate: 20, visit: 'visited' },
  { day: 11, at: '11:00', rate: 30, visit: 'visited' },
  { day: 11, at: '14:00', rate: 30, visit: 'visited' },
  { day: 12, at: '11:00', rate: 50, visit: 'no_show' },
] as const;
// 정산 기간과 지급일(지난달 날)
const PERIOD_START_DAY = 10;
const PAYOUT_DAY = 17;

type Menu = {
  id: string;
  serviceType: string;
  name: string;
  listPrice: number;
  durationMinutes: number;
};
type Shop = { id: string; ownerUserId: string; menu: Menu };
type Deal = (typeof DEALS)[number] & { code: string; payoutAmount: number };

// 원장님 화면의 폰 배치는 사이클 5단계에서 만들어서, 그 전까지 PC에서만 본다(#592 3차 폰 크기 실행에서 건너뛴다)
test.skip(
  ({ isMobile }) => isMobile,
  '원장님 화면의 폰 배치는 사이클 5단계에서 만들어서, 그 전까지 PC에서만 본다',
);

/** 테스트가 넣은 매물 id. 끝나면 지운다 */
let insertedSlotIds: string[] = [];

// 넣은 정산 줄 → 정산 → 예약 → 주문 → 매물 순서로 지운다(뒤의 것이 앞의 것을 가리킨다).
// 실패해서 다시 돌 때(GitHub 검사는 한 번 더 돈다) 같은 기간 정산에 막히거나 거래가 쌓여 숫자가 달라지지 않게 하고,
// 뒤의 튜토리얼 E2E에 매물이 남지 않게 한다. 주문·정산은 표시로 찾아서 매물 id를 모르는 채 실패해도 지운다
test.afterEach(async () => {
  const slotIds = insertedSlotIds;
  insertedSlotIds = [];
  await withDb(async (sql) => {
    const orderIds = () => sql`select id from orders where payment_id like ${`${PAYMENT_PREFIX}%`}`;
    await sql`delete from settlement_items where order_id in (${orderIds()})`;
    await sql`delete from settlements where payout_ref like ${`${PAYMENT_PREFIX}%`}`;
    await sql`delete from reservations where order_id in (${orderIds()})`;
    await sql`delete from orders where payment_id like ${`${PAYMENT_PREFIX}%`}`;
    if (slotIds.length > 0) await sql`delete from slots where id in ${sql(slotIds)}`;
  });
});

test('월별 통계는 지난달 정산된 거래로 살린 시간·추가 수입을 보이고, 할인율별 다섯 줄을 더하면 추가 수입과 같으며, 판매율은 없고 날 칸은 그날 거래 내역을 연다', async ({
  page,
  context,
  baseURL,
}) => {
  const month = lastMonthKey(Date.now());
  const monthNumber = Number(month.slice(5));
  const shop = await readShop();
  const deals = await insertDeals(shop, month);
  await signInAs(context, OWNER, baseURL!);

  // 1. 지난달 통계: 살린 시간은 방문 완료 3건 × 60분, 추가 수입은 4건의 정산액 합계
  await page.goto(`/owner/stats?month=${month}`);
  const summary = page.locator('dl').filter({ hasText: '추가 수입' });
  await expect(definition(summary, '살린 시간')).toHaveText(['3시간', '방문 완료 3건']);
  const total = sum(deals.map((deal) => deal.payoutAmount));
  await expect(definition(summary, '추가 수입')).toHaveText([
    won(total),
    '수수료를 뗀 정산액 · 거래 4건',
  ]);

  // 2. 할인율별 예약: 10~50% 다섯 줄. 건수와 정산액은 그 할인율 거래만, 다섯 줄 정산액을 더하면 추가 수입이다(SETTLE-14)
  const rows = page.locator('[data-discount-card] tbody tr');
  await expect(rows).toHaveCount(DISCOUNT_RATES.length);
  const amounts: number[] = [];
  for (const [index, rate] of DISCOUNT_RATES.entries()) {
    const mine = deals.filter((deal) => deal.rate === rate);
    const row = rows.nth(index);
    await expect(row.getByRole('rowheader')).toHaveText(`${rate}% 할인`);
    const cells = row.getByRole('cell');
    await expect(cells.first()).toHaveText(`${mine.length}건`);
    await expect(cells.last()).toHaveText(won(sum(mine.map((deal) => deal.payoutAmount))));
    amounts.push(wonValue(await cells.last().textContent()));
  }
  expect(sum(amounts), '할인율별 다섯 줄 정산액의 합').toBe(
    wonValue(await definition(summary, '추가 수입').first().textContent()),
  );

  // 3. 판매율은 원장님 통계에 보여 주지 않는다(운영자만, SETTLE-15)
  await expect(page.getByText('판매율')).toHaveCount(0);

  // 4. 달력: 거래가 있는 날 칸에 그날 거래가 적혀 있고, 누르면 그날 거래 내역이 열린다
  await expect(
    page.getByRole('link', { name: `${monthNumber}월 12일 거래 내역 보기: 노쇼 1건`, exact: true }),
  ).toBeVisible();
  await page
    .getByRole('link', {
      name: `${monthNumber}월 11일 거래 내역 보기: ${MENU} 2건 방문 완료, 살린 시간 2시간`,
      exact: true,
    })
    .click();
  const day = `${month}-11`;
  await expect(page).toHaveURL(
    new RegExp(`/owner/settlements\\?view=items&from=${day}&to=${day}$`),
  );
  // 거래 줄(펼치는 details) 중 이 메뉴 거래만 센다
  const items = page.locator('details').filter({ hasText: MENU });
  await expect(items).toHaveCount(2);
  for (const deal of deals.filter((item) => item.day === 11)) {
    const item = items.filter({ hasText: codeLabel(deal.code) });
    await expect(item.locator('summary')).toContainText(MENU);
    await expect(item.locator('summary')).toContainText(won(deal.payoutAmount));
  }
});

async function readShop(): Promise<Shop> {
  return withDb(async (sql) => {
    const [shop] = await sql<Omit<Shop, 'menu'>[]>`
      select s.id, o.user_id as "ownerUserId"
      from shops s
      join owners o on o.id = s.owner_id
      where s.id = (${ownerShopId(sql, OWNER_EMAIL)})`;
    expect(shop, '시드 원장님 L의 샵').toBeDefined();
    const [menu] = await sql<Menu[]>`
      select id, service_type as "serviceType", name, list_price as "listPrice",
        duration_minutes as "durationMinutes"
      from menus where shop_id = ${shop.id} and name = ${MENU} and hidden_at is null`;
    expect(menu, `샵 L의 시드 메뉴 ${MENU}`).toBeDefined();
    return { ...shop, menu };
  });
}

/**
 * 지난달 DEALS 거래를 넣는다: 이용 완료 매물과 손님 B의 결제·예약(방문 완료·노쇼), 그리고 넷을 묶은 지급 완료 정산.
 * 정산 줄은 오픈 기간(플랫폼 수수료 0%)이고 기준 금액은 판매가 그대로(이용 완료·노쇼), 결제 수수료와 그 VAT는 원 미만 버림(X-205)
 */
async function insertDeals(shop: Shop, month: string): Promise<Deal[]> {
  return withDb(async (sql) => {
    const [customer] = await sql<{ id: string }[]>`
      select c.id from customers c
      join auth.users u on u.id = c.user_id
      where u.email = ${CUSTOMER_EMAIL}`;
    expect(customer, '시드 고객 B').toBeDefined();
    const now = new Date();
    const slots = DEALS.map((deal) => {
      const startAt = kstAt(`${month}-${pad(deal.day)}`, deal.at);
      return {
        id: crypto.randomUUID(),
        shop_id: shop.id,
        menu_id: shop.menu.id,
        service_type: shop.menu.serviceType,
        menu_name: shop.menu.name,
        list_price: shop.menu.listPrice,
        duration_minutes: shop.menu.durationMinutes,
        discount_rate: deal.rate,
        // 할인가는 정가 × (1 − 할인율)을 그대로(원 미만 버림, S-203)
        sale_price: Math.floor((shop.menu.listPrice * (100 - deal.rate)) / 100),
        new_customer_only: false,
        start_at: startAt,
        end_at: new Date(startAt.getTime() + shop.menu.durationMinutes * MINUTE_MS),
        publish_at: new Date(startAt.getTime() - 48 * HOUR_MS),
        status: 'completed',
        created_by: shop.ownerUserId,
      };
    });
    insertedSlotIds = slots.map((slot) => slot.id);
    await sql`insert into slots ${sql(slots)}`;
    const bookings = slots.map((slot, index) =>
      bookingRows({
        slot,
        customerId: customer.id,
        recordedBy: shop.ownerUserId,
        now,
        visit: DEALS[index].visit,
        paymentPrefix: PAYMENT_PREFIX,
        policyVersion: 'e2e',
      }),
    );
    await insertBookings(sql, bookings);

    const settlementId = crypto.randomUUID();
    const items = bookings.map(({ order }, index) => {
      const baseAmount = order.sale_price;
      const paymentFee = Math.floor((baseAmount * PAYMENT_FEE_RATE) / 100);
      const paymentFeeVat = Math.floor(paymentFee / 10);
      return {
        shop_id: shop.id,
        order_id: order.id,
        kind: DEALS[index].visit === 'no_show' ? 'no_show' : 'sale',
        base_amount: baseAmount,
        fee_rate: 0,
        fee_amount: 0,
        fee_vat: 0,
        payment_fee_rate: PAYMENT_FEE_RATE,
        payment_fee: paymentFee,
        payment_fee_vat: paymentFeeVat,
        payout_amount: baseAmount - paymentFee - paymentFeeVat,
        coupon_amount: 0,
        settlement_id: settlementId,
      };
    });
    const total = (key: 'base_amount' | 'payment_fee' | 'payment_fee_vat' | 'payout_amount') =>
      sum(items.map((item) => item[key]));
    await sql`insert into settlements ${sql({
      id: settlementId,
      shop_id: shop.id,
      period_start: `${month}-${pad(PERIOD_START_DAY)}`,
      period_end: `${month}-${pad(PAYOUT_DAY)}`,
      item_count: items.length,
      total_base_amount: total('base_amount'),
      total_fee_amount: total('payment_fee') + total('payment_fee_vat'),
      penalty_deducted: 0,
      payout_amount: total('payout_amount'),
      status: 'paid',
      paid_at: kstAt(`${month}-${pad(PAYOUT_DAY)}`, '10:00'),
      payout_ref: `${PAYMENT_PREFIX}${settlementId}`,
      memo: null,
    })}`;
    await sql`insert into settlement_items ${sql(items)}`;

    return DEALS.map((deal, index) => ({
      ...deal,
      code: bookings[index].reservation.code,
      payoutAmount: items[index].payout_amount,
    }));
  });
}

/** 위 카드의 한 칸: 이름(dt) 뒤의 값들(dd) */
function definition(summary: Locator, term: string): Locator {
  return summary
    .locator('div', { has: summary.page().locator('dt', { hasText: term }) })
    .locator('dd');
}

/** 지금 한국 날짜 기준 지난달 'YYYY-MM' */
function lastMonthKey(now: number): string {
  const kst = new Date(now + KST_OFFSET_MS);
  const year = kst.getUTCFullYear();
  const month = kst.getUTCMonth(); // 0=1월이라 이 값이 지난달의 1~12 숫자다(1월이면 0)
  return month === 0 ? `${year - 1}-12` : `${year}-${pad(month)}`;
}

/** 그 한국 날짜·시각('HH:MM')의 Date */
function kstAt(dateKey: string, time: string): Date {
  return new Date(new Date(`${dateKey}T${time}:00Z`).getTime() - KST_OFFSET_MS);
}

function pad(value: number): string {
  return String(value).padStart(2, '0');
}

function sum(values: readonly number[]): number {
  return values.reduce((total, value) => total + value, 0);
}

function won(amount: number): string {
  return `${amount.toLocaleString('ko-KR')}원`;
}

/** "54,830원" → 54830 */
function wonValue(text: string | null): number {
  const digits = (text ?? '').replace(/[^\d]/g, '');
  expect(digits, `금액 글자 ${text}`).not.toBe('');
  return Number(digits);
}

/** 예약번호 숫자 12자리 → "1234-5678-9012"(#262) */
function codeLabel(code: string): string {
  return `${code.slice(0, 4)}-${code.slice(4, 8)}-${code.slice(8)}`;
}
