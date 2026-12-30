import { expect, test } from '@playwright/test';

import { fakePortOnePayment, useFakePaymentWindow } from './support/portone';
import { insertOwnSlots, releaseHoldsOf, removeOwnSlots, signInAs, withDb } from './support/seed';

// 쿠폰으로 결제하고 취소하기(C-407, COUPON-03·04, CANCEL-03). 결제창은 가짜(support/portone.ts)다.
// 쓸 수 있는 쿠폰 고르기와 금액 계산은 단위·DB 테스트가 보고, 여기서는 손님이 보는 금액이 결제창·내 예약·환불까지 이어지는지 본다.
// 시드 쿠폰이 없는 손님 C에게 두 장을 넣고 매물도 넣어서 쓴다. 쿠폰이 남으면 C로 결제하는 다른 테스트에서 저절로 골라지므로
// 결제한 예약까지 앞뒤로 모두 지운다
const CUSTOMER = 'customer-c';
const EMAIL = `${CUSTOMER}@seed.test`;
const SLOT = 'E2E 쿠폰으로 결제할 매물';
const NOT_RETURNED =
  '쿠폰을 사용한 예약을 취소하면 쿠폰은 돌려드리지 않고, 환불은 실제 결제한 금액 기준이에요.';

test.beforeEach(cleanUp);
test.afterEach(cleanUp);

/** 화면의 금액 표기(src/lib/format.ts formatWon과 같은 모양) */
const won = (amount: number) => `${amount.toLocaleString('ko-KR')}원`;

test('할인이 큰 쿠폰이 골라진 채로 열리고 다른 쿠폰으로 바꿔 결제할 수 있다. 취소하면 실제 결제한 금액의 70%를 돌려받고 쓴 쿠폰은 돌아오지 않는다', async ({
  page,
  context,
  baseURL,
  isMobile,
}) => {
  await signInAs(context, CUSTOMER, baseURL!);
  const paymentWindow = await useFakePaymentWindow(page, {
    mobile: isMobile,
    outcome: () => 'paid',
  });
  await insertCoupons([3000, 5000]);
  // 24시간 넘게 남아서 취소하면 위약금 30%다
  const [slotId] = await insertOwnSlots('owner-g@seed.test', [{ name: SLOT, hoursLeft: 30 }]);
  const salePrice = await salePriceOf(slotId);

  // 1. 화면이 막 열려 아직 동작하기 전에 누르면 누름이 사라질 때가 있어서 예약 확인이 열릴 때까지 다시 누른다
  await page.goto(`/slots/${slotId}`);
  const reserve = page.getByRole('button', { name: '예약하기', exact: true });
  await expect(async () => {
    if (await reserve.isVisible()) await reserve.click({ timeout: 1000 });
    await expect(page).toHaveURL(new RegExp(`/checkout/${slotId}$`), { timeout: 3000 });
  }).toPass();

  // 2. 할인이 큰 쿠폰이 골라져 있고, 바꿀 때마다 결제 금액이 바뀐다. 취소하면 돌려주지 않는다는 안내가 늘 있다
  const coupons = page.getByRole('region', { name: '쿠폰' });
  const payButton = (amount: number) =>
    page.getByRole('button', { name: `${won(amount)} 결제하기`, exact: true });
  await expect(coupons.getByRole('radio')).toHaveCount(3);
  await expect(coupons.getByRole('radio', { name: /^5,000원 할인/ })).toBeChecked();
  await expect(payButton(salePrice - 5000)).toBeVisible();
  await expect(coupons).toContainText(NOT_RETURNED);
  await coupons.getByRole('radio', { name: '쓰지 않음' }).check();
  await expect(payButton(salePrice)).toBeVisible();
  await coupons.getByRole('radio', { name: /^3,000원 할인/ }).check();
  const paid = salePrice - 3000;
  await expect(payButton(paid)).toBeVisible();

  // 3. 결제창에 간 금액도, 내 예약의 결제 내역도 버튼에 적힌 금액이다. 고른 쿠폰만 쓴 것이 된다
  await page
    .getByRole('checkbox', { name: /^\(필수\) 예약자 정보를 .+에 제공하는 데 동의해요$/ })
    .check();
  await page.getByRole('checkbox', { name: '(필수) 환불 규정을 확인했고 동의해요' }).check();
  await payButton(paid).click();
  await expect(page.getByRole('heading', { name: '예약이 확정됐어요' })).toBeVisible({
    timeout: 20_000,
  });
  expect(paymentWindow.requests.map(({ totalAmount }) => totalAmount)).toEqual([paid]);
  expect(await unusedCoupons()).toEqual([5000]);
  await page.getByRole('link', { name: '예약 상세 보기' }).click();
  const payment = page.getByRole('region', { name: '결제 내역' });
  await expect(payment).toContainText(`할인가${won(salePrice)}`);
  await expect(payment).toContainText(`쿠폰−${won(3000)}`);
  await expect(payment).toContainText(`결제 금액${won(paid)}`);

  // 4. 취소 확인 창: 돌려받을 금액은 판매가가 아니라 실제 결제한 금액의 70%이고, 쿠폰은 돌려주지 않는다고 알린다
  const refund = (paid * 70) / 100;
  expect(Number.isInteger(refund), '시드 가격은 10원 단위라 70%가 원 단위로 떨어진다').toBe(true);
  const confirm = page.getByRole('dialog', { name: '예약을 취소할까요?' });
  await expect(async () => {
    if (!(await confirm.isVisible())) {
      const cancel = page.getByRole('button', { name: '예약 취소', exact: true });
      await cancel.click({ timeout: 1000 });
    }
    await expect(confirm).toBeVisible({ timeout: 3000 });
  }).toPass();
  await expect(confirm).toContainText(`결제 금액${won(paid)}`);
  await expect(confirm).toContainText(`돌려받을 금액${won(refund)}`);
  await expect(confirm).toContainText(NOT_RETURNED);
  await confirm.getByRole('button', { name: '예약 취소하기' }).click();
  await expect(page.getByRole('dialog', { name: '예약을 취소했어요' })).toBeVisible();
  const [{ paymentId }] = paymentWindow.requests;
  await expect
    .poll(async () =>
      (await fakePortOnePayment(paymentId))?.cancellations.map((c) => c.totalAmount),
    )
    .toEqual([refund]);

  // 5. 쿠폰함에는 쓰지 않은 쿠폰만 있다
  expect(await unusedCoupons()).toEqual([5000]);
  await page.goto('/me/coupons');
  await expect(page.getByText('쓸 수 있는 쿠폰 1장')).toBeVisible();
  await expect(page.getByText('5,000원', { exact: true })).toBeVisible();

  // 응답을 보낸 뒤 따로 저장되는 원장님 알림까지 남은 다음에 지운다(cleanUp)
  await expect.poll(cancelAlerts, { message: '원장님 재등록 안내' }).toBe(1);
});

/** 받은 지 하루 된, 기한이 남은 쿠폰을 손님 C에게 넣는다 */
async function insertCoupons(amounts: number[]) {
  await withDb(async (sql) => {
    for (const amount of amounts) {
      await sql`
        insert into coupons (customer_id, amount, reason, issued_at, expires_at)
        select c.id, ${amount}, 'owner_fault_compensation', now() - interval '1 day', now() + interval '30 days'
        from customers c join auth.users u on u.id = c.user_id where u.email = ${EMAIL}`;
    }
  });
}

async function salePriceOf(slotId: string): Promise<number> {
  return withDb(async (sql) => {
    const [slot] = await sql<{ price: number }[]>`
      select sale_price as price from slots where id = ${slotId}`;
    return slot.price;
  });
}

/** 손님 C가 아직 쓰지 않은 쿠폰의 금액 */
async function unusedCoupons(): Promise<number[]> {
  return withDb(async (sql) => {
    const rows = await sql<{ amount: number }[]>`
      select k.amount from coupons k
      join customers c on c.id = k.customer_id join auth.users u on u.id = c.user_id
      where u.email = ${EMAIL} and k.used_order_id is null
      order by k.amount`;
    return rows.map(({ amount }) => amount);
  });
}

/** 넣은 매물의 예약이 취소됐다고 원장님에게 간 알림 수 */
async function cancelAlerts(): Promise<number> {
  return withDb(async (sql) => {
    const [{ count }] = await sql<{ count: number }[]>`
      select count(*)::int as count from notifications
      where dedupe_key in (
        select 'reservation.cancelled:owner:' || r.id from reservations r
        join slots s on s.id = r.slot_id where s.menu_name = ${SLOT})`;
    return count;
  });
}

/**
 * 넣은 매물로 결제한 예약과 쿠폰을 지운다. 서로 가리키고 있어서 차례가 있다: 알림·환불 → 예약 → 쿠폰의 쓴 표시 → 주문 → 쿠폰.
 * 시드 손님 C는 쿠폰이 없고, 원장님 사정 취소로 받은 쿠폰(원인 예약이 있다)은 그 테스트가 지운다
 */
async function cleanUp() {
  await releaseHoldsOf(CUSTOMER);
  await withDb(async (sql) => {
    const slots = () => sql`select id from slots where menu_name = ${SLOT}`;
    const orders = () => sql`select id from orders where slot_id in (${slots()})`;
    const reservations = await sql<{ id: string }[]>`
      select id from reservations where slot_id in (${slots()})`;
    if (reservations.length > 0) {
      const ids = reservations.map(({ id }) => id);
      await sql`delete from notifications where split_part(dedupe_key, ':', 3) in ${sql(ids)}`;
    }
    await sql`delete from refunds where order_id in (${orders()})`;
    await sql`delete from reservations where slot_id in (${slots()})`;
    await sql`
      update coupons set used_order_id = null, used_at = null where used_order_id in (${orders()})`;
    await sql`delete from orders where slot_id in (${slots()})`;
    await sql`
      delete from coupons
      where source_reservation_id is null and customer_id in (
        select c.id from customers c join auth.users u on u.id = c.user_id where u.email = ${EMAIL})`;
    await sql`delete from slot_hold_logs where slot_id in (${slots()})`;
  });
  await removeOwnSlots([SLOT]);
}
