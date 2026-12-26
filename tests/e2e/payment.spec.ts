import { expect, type Page, test } from '@playwright/test';

import { fakePortOnePayment, useFakePaymentWindow } from './support/portone';
import { holderOf, refundableSeedSlotIds, releaseHoldsOf, signInAs } from './support/seed';
import { holdReservationDetails } from './support/server-calls';

// 결제(가짜 결제사, #592 2차). 결제창은 support/portone.ts의 가짜, 결제 조회·취소는 가짜 포트원 서버(setup/fake-portone.mjs)다.
// FLOW-01의 화면 버전: 홀딩 → 결제 → 예약 확정 → 내 예약 → 24시간 넘게 남았을 때 취소 → 결제액의 70% 환불(X-202, C-503)
// 시드 고객 A는 시드가 다른 매물 하나를 홀딩해 둬서(한 사람에 하나) B로 한다
const CUSTOMER = 'customer-b';

test.afterEach(async () => {
  await releaseHoldsOf(CUSTOMER);
});

/** 예약 확인 화면의 필수 동의 2개(C-402) */
async function agree(page: Page) {
  await page
    .getByRole('checkbox', { name: /^\(필수\) 예약자 정보를 .+에 제공하는 데 동의해요$/ })
    .check();
  await page.getByRole('checkbox', { name: '(필수) 환불 규정을 확인했고 동의해요' }).check();
}

/** 매물 상세 [예약하기] → 예약 확인 화면에서 필수 동의 */
async function holdAndAgree(page: Page, slotId: string) {
  await page.goto(`/slots/${slotId}`);
  await page.getByRole('button', { name: '예약하기', exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`/checkout/${slotId}$`));
  await agree(page);
}

/** 화면의 금액 표기(src/lib/format.ts formatWon과 같은 모양) */
function won(amount: number) {
  return `${amount.toLocaleString('ko-KR')}원`;
}

test('결제하면 예약이 확정되고 내 예약에 보이며, 24시간 넘게 남았을 때 취소하면 결제액의 70%를 돌려받는다', async ({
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
  const [slotId] = await refundableSeedSlotIds();
  expect(slotId, '24시간 넘게 남은 시드 매물').toBeDefined();

  // 1. 홀딩 → 동의 → [결제하기] → 결제창(가짜)에서 결제. 결과 화면이 예약 내용을 불러오는 요청은 붙잡아 둔다(2단계)
  await holdAndAgree(page, slotId);
  const details = await holdReservationDetails(page);
  await page.getByRole('button', { name: /결제하기$/ }).click();

  // 2. 결과 화면이 서버로 결제를 확인하고(서버는 가짜 포트원에 묻는다) 예약을 확정한다.
  // 예약 내용의 답이 오지 않아도(와이파이에서 LTE로 넘어갈 때처럼 요청이 매달림) 확인 중 화면에 오래 두지 않고 확정 화면을
  // 먼저 보여 주고(결제 확인 뒤 4초, DETAILS_WAIT_MS), 늦게라도 답이 오면 그때 내용을 채운다(#1012 40번 뒤, 12/26)
  await expect(page.getByRole('heading', { name: '예약이 확정됐어요' })).toBeVisible({
    timeout: 20_000,
  });
  expect(details.held(), '예약 내용의 답은 아직 오지 않았다').toBe(1);
  expect(paymentWindow.requests).toHaveLength(1);
  const [{ paymentId, totalAmount }] = paymentWindow.requests;
  const contents = page.getByRole('region', { name: '예약 내용' });
  await expect(contents).toHaveCount(0);
  await details.release();
  await expect(contents.getByText(won(totalAmount), { exact: true })).toBeVisible();
  expect(await holderOf(slotId), '예약되면 홀딩은 끝난다').toBeNull();
  const resultUrl = page.url();
  expect(resultUrl).toContain(`/payment/result?paymentId=${paymentId}`);

  // 3. 내 예약 목록에 이 예약이 있다
  const detail = page.getByRole('link', { name: '예약 상세 보기' });
  const detailHref = await detail.getAttribute('href');
  expect(detailHref).toMatch(/^\/reservations\/[^/]+$/);

  // 3-1. 결제를 마친 뒤 [뒤로] 와도 다시 결제하지 않고 이 예약으로 이어진다(#1012 40번).
  // PC는 Next.js가 지난 예약 확인을 체크한 그대로 되살려서 [결제하기]를 누르면 바뀌고, 폰은 결제 페이지에서 돌아오듯 다시 불러와 바로 보인다
  await page.goBack();
  await expect(page).toHaveURL(new RegExp(`/checkout/${slotId}$`));
  const reserved = page.getByText('이미 예약한 매물이에요', { exact: true });
  const payAgain = page.getByRole('button', { name: /결제하기$/ });
  await expect(reserved.or(payAgain)).toBeVisible();
  if (await payAgain.isVisible()) await payAgain.click();
  await expect(reserved).toBeVisible();
  await expect(page.getByRole('link', { name: '예약 상세 보기' })).toHaveAttribute(
    'href',
    detailHref!,
  );
  expect(paymentWindow.requests, '다시 결제하지 않는다').toHaveLength(1);
  // 같은 주소를 다른 탭에서 열어도 다시 예약하라고 하지 않고 이 예약으로 보낸다(#1012 37번)
  const otherTab = await context.newPage();
  await otherTab.goto(`/checkout/${slotId}`);
  await expect(otherTab.getByText('이미 예약한 매물이에요', { exact: true })).toBeVisible();
  await otherTab.close();

  await page.goto('/reservations');
  await expect(page.locator(`a[href="${detailHref}"]`).first()).toBeVisible();

  // 4. 목록에서 예약을 눌러 상세 [예약 취소] → 확인 창: 24시간 이상 남아 위약금 30%, 돌려받을 금액은 결제액의 70%
  // (CLAUDE.md 고객 취소 위약금)
  const refund = (totalAmount * 70) / 100;
  expect(Number.isInteger(refund), '시드 가격은 10원 단위라 70%가 원 단위로 떨어진다').toBe(true);
  await page.locator(`a[href="${detailHref}"]`).first().click();
  await expect(page).toHaveURL(new RegExp(`${detailHref}$`));
  await page.getByRole('button', { name: '예약 취소', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: '예약을 취소할까요?' });
  await expect(dialog.getByText('위약금(30%)')).toBeVisible();
  await expect(dialog.getByText(won(refund), { exact: true })).toBeVisible();
  await dialog.getByRole('button', { name: '예약 취소하기' }).click();
  await expect(page.getByRole('dialog', { name: '예약을 취소했어요' })).toBeVisible();

  // 5. 포트원(가짜)이 받은 취소도 결제액의 70% 한 번이다
  await expect
    .poll(async () =>
      (await fakePortOnePayment(paymentId))?.cancellations.map((c) => c.totalAmount),
    )
    .toEqual([refund]);

  // 6. 완료 창을 닫지 않고 뒤로 가도 목록을 다시 읽어서, 취소한 예약은 '예정'에 남지 않고 '취소'에 있다(#1012)
  await page.goBack();
  await expect(page).toHaveURL(/\/reservations$/);
  await expect(page.locator(`a[href="${detailHref}"]`)).toHaveCount(0);
  await page.getByRole('link', { name: '취소', exact: true }).click();
  await expect(page.locator(`a[href="${detailHref}"]`).first()).toBeVisible();

  // 7. 취소한 뒤 결제 결과 주소를 다시 열면 "예약이 확정됐어요" 대신 예약 상세로 간다(#1012 40번, 12/25 nnoinn)
  await page.goto(resultUrl);
  await expect(page).toHaveURL(new RegExp(`${detailHref}$`));
  await expect(page.getByRole('heading', { name: '예약이 확정됐어요' })).toHaveCount(0);
});

test('결제창을 닫으면 예약 확인으로 돌아가 남은 시간 안에 다시 결제할 수 있다', async ({
  page,
  context,
  baseURL,
  isMobile,
}) => {
  await signInAs(context, CUSTOMER, baseURL!);
  // 처음엔 결제창을 닫고, 다시 열면 결제한다
  const outcomes: ('closed' | 'paid')[] = ['closed', 'paid'];
  const paymentWindow = await useFakePaymentWindow(page, {
    mobile: isMobile,
    outcome: () => outcomes.shift() ?? 'paid',
  });
  const [slotId] = await refundableSeedSlotIds();
  expect(slotId, '24시간 넘게 남은 시드 매물').toBeDefined();

  await holdAndAgree(page, slotId);
  await page.getByRole('button', { name: /결제하기$/ }).click();

  // 1. 결제창을 닫음 → 예약하지 못했어요 + [예약 확인으로 돌아가기](홀딩은 그대로, D12)
  await expect(page.getByRole('heading', { name: '예약하지 못했어요' })).toBeVisible();
  expect(await holderOf(slotId), '닫아도 홀딩은 남는다').toBe(CUSTOMER);
  await page.getByRole('link', { name: '예약 확인으로 돌아가기' }).click();
  await expect(page).toHaveURL(new RegExp(`/checkout/${slotId}$`));

  // 2. 다시 동의하고 결제 → 예약 확정. 결제창은 두 번 열렸고 결제 번호는 매번 새로 받는다
  await agree(page);
  await page.getByRole('button', { name: /결제하기$/ }).click();
  await expect(page.getByRole('heading', { name: '예약이 확정됐어요' })).toBeVisible();
  expect(paymentWindow.requests).toHaveLength(2);
  const [first, second] = paymentWindow.requests;
  expect(second.paymentId).not.toBe(first.paymentId);
  expect((await fakePortOnePayment(first.paymentId))?.status, '닫은 결제').toBe('FAILED');
});
