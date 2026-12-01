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

// 원장님이 합의 후 취소를 요청하고 손님이 동의하면 결제액의 50%가 환불된다(#23 원장님 E2E 5번 흐름, S-410·C-506·X-208, #301).
// 3번 흐름(owner-agreed-cancel.spec.ts)은 원장님 요청까지 본다. 여기서는 손님이 동의해 포트원(가짜)으로 50%를 돌려받는 데까지 본다.
// 동의하면 결제한 돈을 돌려줘서 시드 예약은 쓰지 않는다(시드 예약의 결제는 가짜 포트원이 모르는 결제다).
// 그래서 테스트 안에서 손님 B가 원장님 A 샵 매물을 가짜 결제사로 먼저 결제한다(payment.spec.ts와 같은 길).
// 손님 B는 시드 쿠폰이 없어서 판매가를 그대로 낸다. 합의 후 취소는 쿠폰을 주지 않아서 뒤에 도는 B의 결제 테스트에 남는 것이 없다.
// 기댓값은 규칙 문서 그대로다(CLAUDE.md 합의 후 취소: 손님은 실제 결제액의 50% 환불, 원장님은 판매가 × 50%를 기준 금액으로 정산, AGREED-01)
const CUSTOMER = 'customer-b';
const OWNER = 'owner-a';
const OWNER_EMAIL = 'owner-a@seed.test';
const REASON = '손님이 시술을 원하지 않아요';

// 원장님 화면의 폰 배치는 사이클 5단계에서 만들어서, 그 전까지 PC에서만 본다(#592 3차 폰 크기 실행에서 건너뛴다)
test.skip(
  ({ isMobile }) => isMobile,
  '원장님 화면의 폰 배치는 사이클 5단계에서 만들어서, 그 전까지 PC에서만 본다',
);

test.afterEach(async () => {
  await releaseHoldsOf(CUSTOMER);
});

type BookedReservation = { id: string; code: string };

test('원장님이 합의 후 취소를 요청하고 손님이 동의하면 결제액의 50%를 돌려받고, 원장님은 판매가의 50%로 정산받으며 동의 알림을 받는다', async ({
  page,
  context,
  baseURL,
}) => {
  // 1. 손님 B가 원장님 A 샵 매물을 결제해 예약을 만든다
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
  expect(totalAmount, '쿠폰이 없는 손님 B는 판매가를 그대로 낸다').toBe(slot.salePrice);
  const reservation = await reservationOf(slot.id);
  // 손님 환불 = 실제 결제액 × 50%, 원장님 기준 금액 = 판매가 × 50%(CLAUDE.md 합의 후 취소)
  const refund = (totalAmount * 50) / 100;
  const ownerBase = (slot.salePrice * 50) / 100;
  expect(Number.isInteger(refund), '시드 가격은 10원 단위라 50%가 원 단위로 떨어진다').toBe(true);

  // 2. 원장님 A로 바꿔 로그인 → 예약 상세 [예약 취소] → 손님과 합의 후 취소 요청(안내 문구는 3번 흐름에서 본다)
  await context.clearCookies();
  await signInAs(context, OWNER, baseURL!);
  await page.goto(`/owner/reservations/${reservation.id}`);
  await ownerCard(page, '예약 취소')
    .getByRole('button', { name: '예약 취소', exact: true })
    .click();
  const chooser = page.getByRole('dialog', { name: '어떻게 취소할까요?' });
  // 예약번호는 끝 4자리로 맞춰 본다(#262)
  await expect(chooser).toContainText(reservation.code.slice(-4));
  await chooser.getByRole('button', { name: /^손님과 합의 후 취소/ }).click();
  const guide = page.getByRole('dialog', { name: '손님과 합의 후 취소' });
  await guide.getByText(REASON, { exact: true }).click();
  await guide
    .getByRole('checkbox', { name: '손님께 50% 환불을 설명했고, 손님도 시술을 받지 않기로 했어요' })
    .check();
  await guide.getByRole('button', { name: '합의 후 취소 요청하기', exact: true }).click();
  const sent = page.getByRole('dialog', { name: '요청을 보냈어요' });
  await sent.getByRole('button', { name: '확인', exact: true }).click();
  await expect(sent).toBeHidden();
  expect(await requestStatuses(reservation.id), '보낸 요청').toEqual(['requested']);

  // 3. 손님 B로 바꿔 내 예약 상세 → 맨 위 요청 카드: 사유와 결제액의 50%만 환불된다는 안내
  await context.clearCookies();
  await signInAs(context, CUSTOMER, baseURL!);
  await page.goto(`/reservations/${reservation.id}`);
  const card = page.getByRole('region', { name: '합의 후 취소' });
  await expect(
    card.getByRole('heading', { name: '원장님이 합의 후 취소를 요청했어요' }),
  ).toBeVisible();
  await expect(card).toContainText(`사유: ${REASON}`);
  await expect(card).toContainText(
    `합의 후 취소에 동의하시면 결제액의 50%(${won(refund)})만 환불받을 수 있어요.`,
  );
  await expect(card).not.toContainText('쿠폰');

  // [동의하고 취소할게요] → 확인 창에서 한 번 더 묻는다(#301 Q1) → [동의하고 취소하기]
  await card.getByRole('button', { name: '동의하고 취소할게요', exact: true }).click();
  const confirm = page.getByRole('dialog', { name: '합의 후 취소할까요?' });
  await expect(confirm).toContainText(
    `결제액의 50%(${won(refund)})만 환불돼요. 취소하면 되돌릴 수 없어요.`,
  );
  await confirm.getByRole('button', { name: '동의하고 취소하기', exact: true }).click();
  const done = page.getByRole('dialog', { name: '예약을 취소했어요' });
  await expect(done).toContainText(`${won(refund)}을 환불해 드려요.`);
  // 창 오른쪽 위 X도 이름이 "닫기"다(공통 창, 내용 뒤에 붙는다). 먼저 나오는 창 아래 [닫기]를 누른다
  await done.getByRole('button', { name: '닫기', exact: true }).first().click();
  await expect(done).toBeHidden();

  // 창을 닫으면 상세를 다시 읽는다: 요청 카드가 사라지고, 취소 표시와 환불 내역(환불 50%, 위약금 50%)
  await expect(card).toHaveCount(0);
  const history = page.getByRole('region', { name: '환불 내역' });
  await expect(history.getByText(won(refund), { exact: true })).toBeVisible();
  await expect(
    history.getByText(`${won(totalAmount - refund)} (50%)`, { exact: true }),
  ).toBeVisible();

  // 4. 포트원(가짜)이 받은 취소는 결제액의 50% 한 번이다
  await expect
    .poll(async () =>
      (await fakePortOnePayment(paymentId))?.cancellations.map((c) => c.totalAmount),
    )
    .toEqual([refund]);

  // 5. DB: 예약·매물은 취소(합의 후 취소), 환불은 50%, 요청은 동의
  expect(await cancelState(reservation.id)).toEqual({
    status: 'cancelled',
    cancelActor: 'agreed',
    slotStatus: 'cancelled',
    refunds: [
      {
        reason: 'agreed_cancel',
        status: 'done',
        refundAmount: refund,
        penaltyAmount: totalAmount - refund,
      },
    ],
  });
  expect(await requestStatuses(reservation.id), '동의한 요청').toEqual(['agreed']);

  // 6. 원장님에게 동의 알림 하나(응답 뒤에 따로 저장되므로 기다린다). 누르면 원장님 예약 상세로 간다
  await expect
    .poll(() => alertsOf(`reservation.agreed_cancel_agreed:owner:${reservation.id}`), {
      message: '원장님 알림',
    })
    .toEqual([
      {
        email: OWNER_EMAIL,
        accountType: 'owner',
        title: '손님이 합의 후 취소에 동의했어요',
        url: `/owner/reservations/${reservation.id}`,
      },
    ]);
  // 합의 후 취소에는 재등록 안내(S-400)를 보내지 않는다. 동의 알림이 저장된 뒤에 본다
  expect(await alertsOf(`reservation.cancelled:owner:${reservation.id}`), '재등록 안내').toEqual(
    [],
  );

  // 7. 원장님 A로 바꿔 예약 상세: 요청 기록에 동의와 판매가의 50%, 기록에 "합의 후 취소". [예약 취소]는 없다
  await context.clearCookies();
  await signInAs(context, OWNER, baseURL!);
  await page.goto(`/owner/reservations/${reservation.id}`);
  const status = page.getByRole('status', { name: '합의 후 취소 요청 상태' });
  await expect(status).toContainText('손님이 동의해서 합의 후 취소됐어요');
  await expect(status).toContainText(
    `판매가의 50%(${won(ownerBase)})를 정산받아요(수수료는 정산 규정대로).`,
  );
  await expect(page.getByText(/ · 합의 후 취소$/)).toBeVisible();
  await expect(page.getByRole('button', { name: '예약 취소', exact: true })).toHaveCount(0);
});

/** 원장님 예약 상세에서 제목으로 찾은 카드 */
function ownerCard(page: Page, title: string) {
  return page
    .locator('[data-slot=card]')
    .filter({ has: page.locator('[data-slot=card-title]', { hasText: new RegExp(`^${title}$`) }) });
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
 * 손님이 지금 예약할 수 있는 원장님 A 샵 시드 매물 중 70% 환불 구간(24시간 넘게 남음)이 아닌 것에서 시작이 가장 이른 것.
 * 결제 테스트(payment.spec.ts)는 24시간 넘게 남은 시드 매물(refundableSeedSlotIds)을 PC·폰에서 하나씩 써서 그 매물은 남겨 둔다.
 * 원장님 사정 취소(owner-fault-cancel.spec.ts)는 같은 범위에서 가장 늦은 것을 쓴다.
 * 합의 후 취소는 남은 시간과 상관없이 50% 환불이라 24시간 아래 매물로도 같은 것을 본다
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
      order by s.start_at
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

/** 그 예약의 합의 후 취소 요청 상태들(요청한 순서) */
async function requestStatuses(reservationId: string) {
  const rows = await withDb(
    (sql) => sql<{ status: string }[]>`
      select status from agreed_cancel_requests
      where reservation_id = ${reservationId} order by requested_at`,
  );
  return rows.map((row) => row.status);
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

/** 그 알림 키로 저장된 알림(받는 사람 이메일·계정 종류·제목·주소) */
async function alertsOf(dedupeKey: string) {
  const rows = await withDb(
    (sql) => sql<{ email: string; accountType: string; title: string; url: string }[]>`
      select u.email, n.account_type as "accountType", n.payload->>'title' as title,
        n.payload->>'url' as url
      from notifications n
      join auth.users u on u.id = n.user_id
      where n.dedupe_key = ${dedupeKey}`,
  );
  return [...rows];
}
