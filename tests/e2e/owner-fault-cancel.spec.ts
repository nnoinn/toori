import { expect, type Page, test } from '@playwright/test';
import type postgres from 'postgres';

import { fakePortOnePayment, useFakePaymentWindow } from './support/portone';
import {
  refundableSeedSlotIds,
  reservableSeedSlotIds,
  releaseHoldsOf,
  signInAs,
  withDb,
} from './support/seed';

// 원장님 예약 상세 → [예약 취소] → 원장님 사정으로 취소(#23 원장님 E2E 4번 흐름, S-409·X-207, #419).
// 원장님 사정 취소는 결제한 돈을 바로 돌려줘서(포트원 취소) 시드 예약은 쓰지 않는다. 시드 예약의 결제는 가짜 포트원이 모르는 결제다.
// 그래서 테스트 안에서 손님이 원장님 A 샵 매물을 가짜 결제사로 먼저 결제하고(payment.spec.ts와 같은 길), 그 예약을 원장님이 취소한다.
// 손님은 C로 한다: 취소하면 손님에게 3,000원 쿠폰이 남는데, B로 하면 뒤에 도는 결제 테스트(customer-b)에서 그 쿠폰이 저절로 골라진다(#300).
// C는 다른 테스트에서 결제하지 않고 시드 쿠폰도 없어서, 판매가를 그대로 낸다.
// 기댓값은 규칙 문서 숫자 그대로다(CLAUDE.md 원장님 귀책 취소: 결제금액 100% 환불, 3,000원 쿠폰(90일), 패널티 5,000원)
const CUSTOMER = 'customer-c';
const CUSTOMER_EMAIL = 'customer-c@seed.test';
const OWNER = 'owner-a';
const OWNER_EMAIL = 'owner-a@seed.test';
const DAY_MS = 24 * 60 * 60 * 1000;

// 원장님 화면의 폰 배치는 사이클 5단계에서 만들어서, 그 전까지 PC에서만 본다(#592 3차 폰 크기 실행에서 건너뛴다)
test.skip(
  ({ isMobile }) => isMobile,
  '원장님 화면의 폰 배치는 사이클 5단계에서 만들어서, 그 전까지 PC에서만 본다',
);

test.afterEach(async () => {
  await releaseHoldsOf(CUSTOMER);
});

type BookedReservation = { id: string; code: string };

test('원장님 사정으로 취소하면 손님은 결제액 전부와 3,000원 쿠폰을 받고, 샵에 패널티 5,000원이 남고, 손님에게 알림이 간다', async ({
  page,
  context,
  baseURL,
}) => {
  // 1. 손님 C가 원장님 A 샵 매물을 결제해 예약을 만든다
  await signInAs(context, CUSTOMER, baseURL!);
  const paymentWindow = await useFakePaymentWindow(page, {
    mobile: false,
    outcome: () => 'paid',
  });
  const slot = await ownerSlotToBook();
  await page.goto(`/slots/${slot.id}`);
  await page.getByRole('button', { name: '예약하기', exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`/checkout/${slot.id}$`));
  await page
    .getByRole('checkbox', { name: /^\(필수\) 예약자 정보를 .+에 제공하는 데 동의해요$/ })
    .check();
  await page.getByRole('checkbox', { name: '(필수) 환불 규정을 확인했고 동의해요' }).check();
  await page.getByRole('button', { name: /결제하기$/ }).click();
  await expect(page.getByRole('heading', { name: '예약이 확정됐어요' })).toBeVisible();
  expect(paymentWindow.requests).toHaveLength(1);
  const [{ paymentId, totalAmount }] = paymentWindow.requests;
  expect(totalAmount, '쿠폰이 없는 손님 C는 판매가를 그대로 낸다').toBe(slot.salePrice);
  const reservation = await reservationOf(slot.id);

  // 2. 원장님 A로 바꿔 로그인 → 그 예약 상세 → [예약 취소] → 고르기 창에 그 예약, [원장님 사정으로 취소](시작 전이라 누를 수 있다)
  await context.clearCookies();
  await signInAs(context, OWNER, baseURL!);
  await page.goto(`/owner/reservations/${reservation.id}`);
  const card = cancelCard(page);
  await card.getByRole('button', { name: '예약 취소', exact: true }).click();
  const chooser = page.getByRole('dialog', { name: '어떻게 취소할까요?' });
  // 예약번호는 끝 4자리로 맞춰 본다(#262)
  await expect(chooser).toContainText(reservation.code.slice(-4));
  const ownerFault = chooser.getByRole('button', { name: /^원장님 사정으로 취소/ });
  await expect(ownerFault).toBeEnabled();
  await ownerFault.click();

  // 3. 확인 창 "이렇게 처리돼요": 손님 전액 환불, 3,000원 쿠폰, 원장님 패널티 5,000원. 쓴 쿠폰이 없어서 쿠폰 돌려주기 줄은 없다
  const confirm = page.getByRole('dialog', { name: '원장님 사정으로 취소' });
  await expect(confirm).toContainText(`손님: 결제한 금액 ${won(totalAmount)}을 모두 돌려받아요`);
  await expect(confirm).toContainText('손님: 사과의 뜻으로 3,000원 쿠폰을 받아요');
  await expect(confirm).toContainText(
    '원장님: 패널티 5,000원을 아직 지급하지 않은 정산금에서 먼저 빼고, 모자라면 다음 정산에서 빼요',
  );
  await expect(confirm).toContainText('취소하면 되돌릴 수 없어요. 손님에게 취소 알림이 가요');
  await expect(confirm).not.toContainText('사용한 쿠폰');

  // 확인에 체크해야 취소할 수 있다
  const submit = confirm.getByRole('button', { name: '원장님 사정으로 취소하기', exact: true });
  await expect(submit).toBeDisabled();
  await confirm
    .getByRole('checkbox', { name: '손님 전액 환불과 패널티 5,000원을 확인했어요' })
    .check();
  await expect(submit).toBeEnabled();

  // 4. 취소 → "예약을 취소했어요"(돌려준 금액은 처리 결과) → [확인]
  await submit.click();
  const done = page.getByRole('dialog', { name: '예약을 취소했어요' });
  await expect(done.getByRole('status')).toHaveText(
    `손님께 ${won(totalAmount)}을 환불하고 3,000원 쿠폰을 드렸어요. 패널티 5,000원은 정산에서 빼요.`,
  );
  await done.getByRole('button', { name: '확인', exact: true }).click();
  await expect(done).toBeHidden();

  // 예약 상세는 취소 상태로 다시 읽었다: [예약 취소] 카드가 사라지고 기록에 "원장님 사정으로 취소"
  await expect(card).toHaveCount(0);
  await expect(page.getByText(/ · 원장님 사정으로 취소$/)).toBeVisible();

  // 5. 포트원(가짜)이 받은 취소는 결제액 전부 한 번이다(결제금액 100% 환불, OWNER-01)
  await expect
    .poll(async () =>
      (await fakePortOnePayment(paymentId))?.cancellations.map((c) => c.totalAmount),
    )
    .toEqual([totalAmount]);

  // 6. DB: 예약·매물은 취소, 환불은 원장님 사정으로 전액(원장님 기준 금액 0), 손님 C에게 3,000원 쿠폰(90일), 샵에 패널티 5,000원
  expect(await cancelState(reservation.id)).toEqual({
    status: 'cancelled',
    cancelActor: 'owner_fault',
    slotStatus: 'cancelled',
    refunds: [
      { reason: 'owner_fault', status: 'done', refundAmount: totalAmount, penaltyAmount: 0 },
    ],
  });
  const [coupon] = await compensationCoupons(reservation.id);
  expect(coupon, '보상 쿠폰').toMatchObject({
    email: CUSTOMER_EMAIL,
    amount: 3000,
    usedOrderId: null,
  });
  expect(coupon.expiresAt.getTime() - coupon.issuedAt.getTime(), '쿠폰 유효기간 90일').toBe(
    90 * DAY_MS,
  );
  expect(await penaltiesOf(reservation.id)).toEqual([{ amount: 5000, ownerEmail: OWNER_EMAIL }]);

  // 7. 손님 C에게 알림 하나(응답 뒤에 따로 저장되므로 기다린다). 누르면 손님 예약 상세로 간다
  await expect
    .poll(() => alertsOf(`reservation.owner_fault_cancelled:customer:${reservation.id}`), {
      message: '손님 알림',
    })
    .toEqual([
      {
        email: CUSTOMER_EMAIL,
        accountType: 'customer',
        title: '원장님 사정으로 예약이 취소됐어요',
        body: '결제한 금액을 모두 돌려드리고 3,000원 쿠폰을 드렸어요',
        url: `/reservations/${reservation.id}`,
      },
    ]);
  // 원장님 사정이라 원장님에게 재등록 안내(S-400)는 가지 않는다(OWNER-05). 손님 알림이 저장된 뒤에 본다
  expect(await alertsOf(`reservation.cancelled:owner:${reservation.id}`), '재등록 안내').toEqual(
    [],
  );
});

/** 예약 상세의 "예약 취소" 카드 */
function cancelCard(page: Page) {
  return page
    .locator('[data-slot=card]')
    .filter({ has: page.locator('[data-slot=card-title]', { hasText: /^예약 취소$/ }) });
}

/** 화면의 금액 표기(src/lib/format.ts formatWon과 같은 모양) */
function won(amount: number) {
  return `${amount.toLocaleString('ko-KR')}원`;
}

/** 원장님 A 샵 id(조각) */
function ownerShopId(sql: postgres.Sql) {
  return sql`
    select s.id from shops s
    join owners o on o.id = s.owner_id
    join auth.users u on u.id = o.user_id
    where u.email = ${OWNER_EMAIL}`;
}

/**
 * 손님이 지금 예약할 수 있는 원장님 A 샵 시드 매물 중 70% 환불 구간(24시간 넘게 남음)이 아닌 것에서 시작이 가장 늦은 것.
 * 결제 테스트(payment.spec.ts)는 PC·폰에서 한 번씩 돌 때마다 24시간 넘게 남은 시드 매물(refundableSeedSlotIds)을 하나씩 써서,
 * 그 매물을 가져가면 마지막 결제 테스트가 쓸 매물이 모자란다(첫 검사에서 폰 결제 테스트가 그렇게 실패했다).
 * 원장님 사정 취소는 남은 시간과 상관없이 전액 환불이라 24시간 아래 매물로도 같은 것을 본다
 */
async function ownerSlotToBook(): Promise<{ id: string; salePrice: number }> {
  const [reservable, refundable] = await Promise.all([
    reservableSeedSlotIds(),
    refundableSeedSlotIds(),
  ]);
  const candidates = reservable.filter((id) => !refundable.includes(id));
  expect(candidates.length, '예약할 수 있고 24시간 아래로 남은 시드 매물').toBeGreaterThan(0);
  const rows = await withDb(
    (sql) => sql<{ id: string; salePrice: number }[]>`
      select s.id, s.sale_price as "salePrice"
      from slots s
      where s.id in ${sql(candidates)} and s.shop_id = (${ownerShopId(sql)})
      order by s.start_at desc
      limit 1`,
  );
  expect(rows, '원장님 A 샵의 예약할 수 있는 시드 매물').toHaveLength(1);
  return rows[0];
}

/** 손님이 결제해서 그 매물에 생긴 예약 */
async function reservationOf(slotId: string): Promise<BookedReservation> {
  const rows = await withDb(
    (sql) => sql<BookedReservation[]>`
      select id, code from reservations where slot_id = ${slotId} and status = 'confirmed'`,
  );
  expect(rows, '결제로 생긴 예약').toHaveLength(1);
  return rows[0];
}

/** 예약·매물 상태와 그 예약의 환불 기록 */
async function cancelState(reservationId: string) {
  return withDb(async (sql) => {
    const [row] = await sql<{ status: string; cancelActor: string | null; slotStatus: string }[]>`
      select r.status, r.cancel_actor as "cancelActor", s.status as "slotStatus"
      from reservations r
      join slots s on s.id = r.slot_id
      where r.id = ${reservationId}`;
    const refunds = await sql<
      { reason: string; status: string; refundAmount: number; penaltyAmount: number }[]
    >`
      select reason, status, refund_amount as "refundAmount", penalty_amount as "penaltyAmount"
      from refunds where reservation_id = ${reservationId}`;
    return { ...row, refunds: [...refunds] };
  });
}

/** 그 예약으로 준 보상 쿠폰(받은 손님 이메일 포함) */
function compensationCoupons(reservationId: string) {
  return withDb(
    (sql) => sql<
      {
        email: string;
        amount: number;
        issuedAt: Date;
        expiresAt: Date;
        usedOrderId: string | null;
      }[]
    >`
      select u.email, c.amount, c.issued_at as "issuedAt", c.expires_at as "expiresAt",
        c.used_order_id as "usedOrderId"
      from coupons c
      join customers cu on cu.id = c.customer_id
      join auth.users u on u.id = cu.user_id
      where c.source_reservation_id = ${reservationId} and c.reason = 'owner_fault_compensation'`,
  );
}

/** 그 예약으로 샵에 남은 패널티(샵 원장님 이메일 포함) */
async function penaltiesOf(reservationId: string) {
  const rows = await withDb(
    (sql) => sql<{ amount: number; ownerEmail: string }[]>`
      select p.amount, u.email as "ownerEmail"
      from owner_penalties p
      join shops s on s.id = p.shop_id
      join owners o on o.id = s.owner_id
      join auth.users u on u.id = o.user_id
      where p.reservation_id = ${reservationId}`,
  );
  return [...rows];
}

/** 그 알림 키로 저장된 알림(받는 사람 이메일·계정 종류·제목·본문·주소) */
async function alertsOf(dedupeKey: string) {
  const rows = await withDb(
    (sql) => sql<
      { email: string; accountType: string; title: string; body: string; url: string }[]
    >`
      select u.email, n.account_type as "accountType", n.payload->>'title' as title,
        n.payload->>'body' as body, n.payload->>'url' as url
      from notifications n
      join auth.users u on u.id = n.user_id
      where n.dedupe_key = ${dedupeKey}`,
  );
  return [...rows];
}
