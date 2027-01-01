import { expect, type Page, test } from '@playwright/test';

import { SITE_NAME } from '@/lib/site';

import { ownerShopId, signInAs, withDb } from './support/seed';

// 원장님이 손님의 받지 않은 옵션 환불 신청에 답하기(S-111 ③, #825 정민석, VISIT-07).
// 손님 신청은 손님 화면 E2E(option-refund-request.spec.ts)가 보므로, 여기서는 requestOptionRefund가 남기는 모양(답을 기다리는 신청과
// 신청한 옵션 줄)을 DB에 넣고 원장님 A 화면에서 답한다. 시드 주문은 포트원에 결제가 없어(seed_) 돌려주는 옵션 환불이 바로 끝난다.
// 1. 방문 처리 뒤(시드 `{ menu: 'color', at: -26, status: 'completed', book: 'b', visit: 'visited' }`): 예약 상세 카드에서
//    옵션마다 [돌려주기]·[거절]을 고르고 거절 사유를 적어 [답하기]
// 2. 방문 처리 전(시드 `{ menu: 'cut', at: -2, status: 'reserved', book: 'b' }`): 방문 완료 창이 신청한 옵션을 체크가 풀린 채로 열고,
//    다시 체크하면 거절 사유를 받는다. 그대로 처리하면 그 옵션을 돌려준다
// 3. 방문 처리 전(2와 같은 예약): 창을 연 뒤 신청이 오면 처리하지 않고 새 신청을 보여 준다(#1034 원-20)
const OWNER = 'owner-a';
const OWNER_EMAIL = 'owner-a@seed.test';
const CUSTOMER_EMAIL = 'customer-b@seed.test';
const KST_MS = 9 * 60 * 60 * 1000;

// 원장님 화면의 폰 배치는 사이클 5단계에서 만들어서, 그 전까지 PC에서만 본다(#592 3차 폰 크기 실행에서 건너뛴다)
test.skip(
  ({ isMobile }) => isMobile,
  '원장님 화면의 폰 배치는 사이클 5단계에서 만들어서, 그 전까지 PC에서만 본다',
);

/** 시드 주문에 넣는 손님이 고른 옵션(주문에 복사된 줄 모양) */
const LONG = { id: 'e2e-answer-long', name: '어깨 아래 기장', amount: 5000 };
const CLINIC = { id: 'e2e-answer-clinic', name: '클리닉', amount: 10000 };
const SCALP = { id: 'e2e-answer-scalp', name: '두피 스케일링', amount: 8000 };
// 여러 줄로 적을 수 있다. 답한 뒤에도 줄바꿈이 그대로 보여야 한다(#1288)
const REJECT_REASON = '어깨 아래 기장이라 기장 추가 요금을 받았어요.\n시술 전에 안내했어요.';

type Touched = {
  id: string;
  slotId: string;
  orderId: string;
  /** 옵션을 넣기 전 결제액. 끝나면 되돌린다 */
  orderAmount: number;
  /** 방문 처리 전 예약이면 끝나고 처리 전으로 되돌린다 */
  resetVisit: boolean;
};

/** 이 테스트가 옵션·신청을 넣은 시드 예약. 끝나면 처음 상태로 되돌린다 */
let touched: Touched | null = null;

// 넣은 옵션·신청·환불·알림을 로컬 E2E DB에서 지우고 주문과 예약을 처음 상태로 되돌린다(신청을 지우는 화면은 없다).
// 실패해서 다시 돌 때(GitHub 검사는 한 번 더 돈다) 같은 예약을 처음 상태로 다시 쓴다
test.afterEach(async () => {
  if (!touched) return;
  const { id, slotId, orderId, orderAmount, resetVisit } = touched;
  touched = null;
  await withDb(async (sql) => {
    const requests = await sql<{ id: string }[]>`
      select id from option_refund_requests where reservation_id = ${id}`;
    const keys = [
      `reservation.option_skipped_refunded:customer:${id}`,
      ...requests.flatMap((request) => [
        `reservation.option_refund_requested:owner:${request.id}`,
        `reservation.option_refund_escalated:customer:${request.id}`,
        `reservation.option_refund_escalated:owner:${request.id}`,
        `reservation.option_refund_rejected:customer:${request.id}`,
        `reservation.option_skipped_refunded:customer:${id}:${request.id}`,
      ]),
    ];
    await sql`delete from refunds where reservation_id = ${id} and reason = 'option_skipped'`;
    await sql`delete from notifications where dedupe_key in ${sql(keys)}`;
    // 답하기·방문 처리가 남기는 샵 작업 기록(S-415)은 DB가 지우지 못하게 막아서 그대로 둔다. 다른 테스트는 이 기록을 세지 않는다
    // 신청한 옵션 줄은 신청과 같이 지워진다(on delete cascade)
    await sql`delete from option_refund_requests where reservation_id = ${id}`;
    await sql`
      update reservations set skipped_option_ids = '{}', skipped_options_amount = 0 where id = ${id}`;
    if (resetVisit) {
      await sql`
        update reservations
        set status = 'confirmed', visit_result = null, visit_recorded_at = null, visit_recorded_by = null
        where id = ${id}`;
      await sql`update slots set status = 'reserved' where id = ${slotId}`;
    }
    await sql`
      update orders set extra_options = '[]'::jsonb, options_amount = 0, amount = ${orderAmount}
      where id = ${orderId}`;
  });
});

test('방문 처리한 예약에 손님이 옵션 환불을 신청하면 예약 상세에서 옵션마다 돌려주거나 거절(사유 필수)해 답하고, 답한 결과가 카드에 남는다', async ({
  page,
  context,
  baseURL,
}) => {
  await signInAs(context, OWNER, baseURL!);
  touched = await seedReservation('visited');
  const reservation = touched;
  const options = [LONG, CLINIC, SCALP];
  await chooseOptions(reservation, options);
  const request = await insertRequest(reservation.id, [LONG, CLINIC]);

  // 1. 예약 상세: 머리 카드 아래 '옵션 환불 신청' 카드. 신청한 때와 답 기한, 처음에는 아무것도 골라져 있지 않아 [답하기]가 막혀 있다
  await page.goto(`/owner/reservations/${reservation.id}`);
  const card = optionRefundCard(page);
  await expect(card.locator('[data-slot=badge]')).toHaveText(['답 필요']);
  await expect(card).toContainText(`${kstLabel(request.requestedAt)}에 손님이 신청했어요.`);
  await expect(card).toContainText(
    `${kstLabel(request.answerDueAt)}까지 답해 주세요. 답이 없으면 ${SITE_NAME}가 확인해요.`,
  );
  // 신청한 옵션만 고른다(두피 스케일링은 신청하지 않았다)
  await expect(card.getByRole('group')).toHaveCount(2);
  await expect(card.getByRole('group', { name: /두피 스케일링/ })).toHaveCount(0);
  const submit = card.getByRole('button', { name: '답하기', exact: true });
  await expect(submit).toBeDisabled();

  // 2. 클리닉은 돌려주기, 어깨 아래 기장은 거절: 거절이 있으면 사유 칸이 나오고 적어야 답할 수 있다
  await card.getByRole('group', { name: '클리닉 · 10,000원' }).getByText('돌려주기').click();
  await expect(submit).toBeDisabled();
  await card.getByRole('group', { name: '어깨 아래 기장 · 5,000원' }).getByText('거절').click();
  await expect(card).toContainText('옵션 1개(10,000원)를 돌려주고 1개는 거절해요.');
  const reason = card.getByRole('textbox', { name: '거절 사유' });
  await expect(reason).toBeVisible();
  await expect(submit).toBeDisabled();
  await reason.fill(REJECT_REASON);
  await expect(submit).toBeEnabled();
  await submit.click();

  // 3. 답하면 카드가 답한 결과로 바뀐다: 옵션마다 돌려줌·거절과 거절 사유
  await expect(card.locator('[data-slot=badge]').first()).toHaveText('답함');
  await expect(card.getByRole('listitem')).toHaveText([
    '어깨 아래 기장5,000원거절',
    '클리닉10,000원돌려줌',
  ]);
  // innerText는 화면에 보이는 대로라 줄바꿈이 사라지면 빈칸이 된다(toContainText는 둘을 구분하지 않는다)
  expect(await card.innerText()).toContain(`거절 사유: ${REJECT_REASON}`);
  await expect(card.getByRole('button', { name: '답하기' })).toHaveCount(0);

  // 저장: 신청은 답함(옵션마다 결과와 사유), 돌려준 클리닉은 예약의 돌려준 옵션과 끝난 옵션 환불 한 줄
  expect(await savedRequest(request.id), '답한 신청').toEqual({
    status: 'answered',
    rejectReason: REJECT_REASON,
    items: [
      { optionId: LONG.id, result: 'rejected' },
      { optionId: CLINIC.id, result: 'refunded' },
    ],
  });
  await expect
    .poll(() => optionState(reservation.id), { message: '돌려준 옵션과 환불' })
    .toEqual({
      skippedOptionIds: [CLINIC.id],
      skippedOptionsAmount: CLINIC.amount,
      refunds: [{ status: 'done', refundAmount: CLINIC.amount }],
    });
});

test('방문 처리 전 예약에 손님 신청이 있으면 방문 완료 창이 신청한 옵션을 체크가 풀린 채로 열고, 다시 체크하면 거절 사유를 받으며, 그대로 처리하면 돌려준다', async ({
  page,
  context,
  baseURL,
}) => {
  await signInAs(context, OWNER, baseURL!);
  touched = await seedReservation('needsVisit');
  const reservation = touched;
  await chooseOptions(reservation, [LONG, CLINIC]);
  const request = await insertRequest(reservation.id, [CLINIC]);

  // 1. 예약 상세 카드: 방문 처리 전이라 방문 완료 창에서 같이 답하라고 안내한다
  await page.goto(`/owner/reservations/${reservation.id}`);
  const card = optionRefundCard(page);
  await expect(card.locator('[data-slot=badge]')).toHaveText(['답 필요']);
  await expect(card).toContainText(
    '방문 완료 처리 창에서 같이 답해 주세요. 신청한 옵션은 체크가 풀린 채로 열려요.',
  );
  await expect(card.getByRole('button', { name: '답하기' })).toHaveCount(0);

  // 2. [노쇼] 창: 노쇼로 처리하면 신청은 운영자가 확인한다고 알린다(처리하지 않고 닫는다)
  const header = headerCard(page);
  await header.getByRole('button', { name: '노쇼', exact: true }).click();
  const noShow = page.getByRole('dialog', { name: '노쇼로 처리할까요?' });
  await expect(noShow).toContainText(
    `노쇼로 처리하면 손님의 옵션 환불 신청은 ${SITE_NAME}가 확인해요.`,
  );
  await noShow.getByRole('button', { name: '취소', exact: true }).click();
  await expect(noShow).toBeHidden();

  // 3. [방문 완료] 창: 손님이 신청한 클리닉만 체크가 풀려 있고 '손님 환불 신청' 표시
  await header.getByRole('button', { name: '방문 완료', exact: true }).click();
  const visit = page.getByRole('dialog', { name: '방문 완료로 처리할까요?' });
  const optionBox = visit.getByRole('group', { name: '옵션', exact: true });
  await expect(optionBox).toContainText(
    '손님이 받지 않았다고 환불을 신청한 옵션은 체크를 풀어 두었어요.',
  );
  const clinic = optionBox.getByRole('checkbox', { name: /클리닉/ });
  await expect(clinic).not.toBeChecked();
  await expect(optionBox.getByRole('checkbox', { name: /어깨 아래 기장/ })).toBeChecked();
  await expect(optionBox.locator('label', { hasText: '클리닉' })).toContainText('손님 환불 신청');
  await expect(optionBox).toContainText('체크를 푼 옵션 10,000원은 처리하면 손님에게 돌려주고');
  const confirm = visit.getByRole('button', { name: '방문 완료로 처리', exact: true });
  await expect(confirm).toBeEnabled();

  // 4. 다시 체크하면(서비스했다고 하면) 거절이라 사유 칸이 나오고 적기 전에는 처리할 수 없다. 다시 풀면 사유 칸이 사라진다
  await clinic.check();
  const reason = visit.getByRole('textbox', { name: '거절 사유' });
  await expect(reason).toBeVisible();
  await expect(confirm).toBeDisabled();
  await reason.fill(REJECT_REASON);
  await expect(confirm).toBeEnabled();
  await clinic.uncheck();
  await expect(reason).toBeHidden();

  // 5. 그대로 처리하면 방문 완료와 같이 신청에 답한다: 클리닉은 돌려줌
  await confirm.click();
  await expect(visit).toBeHidden();
  await expect(card.locator('[data-slot=badge]').first()).toHaveText('답함');
  await expect(card.getByRole('listitem')).toHaveText(['클리닉10,000원돌려줌']);
  expect(await savedRequest(request.id), '같이 답한 신청').toEqual({
    status: 'answered',
    rejectReason: null,
    items: [{ optionId: CLINIC.id, result: 'refunded' }],
  });
  await expect
    .poll(() => optionState(reservation.id), { message: '돌려준 옵션과 환불' })
    .toEqual({
      skippedOptionIds: [CLINIC.id],
      skippedOptionsAmount: CLINIC.amount,
      refunds: [{ status: 'done', refundAmount: CLINIC.amount }],
    });
});

test('방문 완료·노쇼 창을 연 뒤 손님이 옵션 환불을 신청하면 처리하지 않고 새 신청을 보여 주며, 그 창에서 거절 사유를 적거나 돌려줄 수 있다', async ({
  page,
  context,
  baseURL,
}) => {
  await signInAs(context, OWNER, baseURL!);
  touched = await seedReservation('needsVisit');
  const reservation = touched;
  await chooseOptions(reservation, [LONG, CLINIC]);
  await page.goto(`/owner/reservations/${reservation.id}`);
  const header = headerCard(page);
  const newRequest = '그사이 손님이 옵션 환불을 신청했어요. 확인하고 다시 눌러 주세요.';

  // 1. 신청이 없을 때 [방문 완료] 창을 연다. 안내가 뜨지 않고 모두 체크돼 있다
  await header.getByRole('button', { name: '방문 완료', exact: true }).click();
  const visit = page.getByRole('dialog', { name: '방문 완료로 처리할까요?' });
  const clinic = visit.getByRole('checkbox', { name: /클리닉/ });
  const confirm = visit.getByRole('button', { name: '방문 완료로 처리', exact: true });
  await expect(confirm).toBeEnabled();
  await expect(clinic).toBeChecked();

  // 2. 그사이 손님이 클리닉 환불을 신청한다. 누르면 처리하지 않고 새 신청이 보이며 클리닉 체크가 풀린다
  const request = await insertRequest(reservation.id, [CLINIC]);
  await confirm.click();
  await expect(visit.getByRole('alert')).toHaveText(newRequest);
  await expect(clinic).not.toBeChecked();
  await expect(visit.locator('label', { hasText: '클리닉' })).toContainText('손님 환불 신청');
  expect(await visitOf(reservation.id), '아직 처리하지 않은 예약').toEqual({
    status: 'confirmed',
    visitResult: null,
  });

  // 3. 닫지 않고 그 창에서 다시 체크하면 거절 사유를 적을 수 있다
  await clinic.check();
  await expect(visit.getByRole('textbox', { name: '거절 사유' })).toBeVisible();
  await visit.getByRole('button', { name: '취소', exact: true }).click();
  await expect(visit).toBeHidden();

  // 4. 노쇼도 같다: 신청이 없던 때 창을 열고, 그사이 신청이 오면 처리하지 않고 투리가 확인한다고 먼저 알린다
  await withDb((sql) => sql`delete from option_refund_requests where id = ${request.id}`);
  await header.getByRole('button', { name: '노쇼', exact: true }).click();
  const noShow = page.getByRole('dialog', { name: '노쇼로 처리할까요?' });
  const confirmNoShow = noShow.getByRole('button', { name: '노쇼로 처리', exact: true });
  const adminNote = noShow.getByText(
    `노쇼로 처리하면 손님의 옵션 환불 신청은 ${SITE_NAME}가 확인해요.`,
  );
  await expect(confirmNoShow).toBeEnabled();
  await expect(adminNote).toBeHidden();
  await insertRequest(reservation.id, [CLINIC]);
  await confirmNoShow.click();
  await expect(noShow.getByRole('alert')).toHaveText(newRequest);
  await expect(adminNote).toBeVisible();
  expect(await visitOf(reservation.id), '노쇼로 처리하지 않은 예약').toEqual({
    status: 'confirmed',
    visitResult: null,
  });
  await noShow.getByRole('button', { name: '취소', exact: true }).click();
});

/** 예약 상세의 옵션 환불 신청 카드 */
function optionRefundCard(page: Page) {
  return page.getByRole('region', { name: '옵션 환불 신청' });
}

/** 예약 상세 맨 위 카드(예약번호·상태·[노쇼]·[방문 완료]) */
function headerCard(page: Page) {
  return page
    .locator('[data-slot=card]')
    .filter({ has: page.locator('[data-slot=card-header]', { hasText: '예약번호' }) });
}

/**
 * 원장님 A 샵의 손님 B 시드 예약. visited: 시작이 48시간 안에 지난 방문 처리한 예약(색), needsVisit: 시작이 지났는데 처리하지 않은 예약(커트).
 * 옵션·신청이 없는 처음 상태인지 본다
 */
async function seedReservation(kind: 'visited' | 'needsVisit'): Promise<Touched> {
  return withDb(async (sql) => {
    const rows = await sql<(Omit<Touched, 'resetVisit'> & { options: unknown[] })[]>`
      select r.id, r.slot_id as "slotId", r.order_id as "orderId", o.amount as "orderAmount",
        o.extra_options as options
      from reservations r
      join slots s on s.id = r.slot_id
      join orders o on o.id = r.order_id
      join customers c on c.id = r.customer_id
      join auth.users u on u.id = c.user_id
      where s.shop_id = (${ownerShopId(sql, OWNER_EMAIL)}) and u.email = ${CUSTOMER_EMAIL}
        and r.voided_at is null and s.start_at < now()
        and ${
          kind === 'visited'
            ? sql`r.status = 'completed' and r.visit_result = 'visited' and s.start_at > now() - interval '48 hours'`
            : sql`r.status = 'confirmed' and r.visit_result is null`
        }`;
    expect(rows, `원장님 A 샵의 손님 B 시드 예약(${kind})`).toHaveLength(1);
    const [{ options, ...row }] = rows;
    expect(options, '옵션 없는 시드 주문').toEqual([]);
    const [{ requests }] = await sql<{ requests: number }[]>`
      select count(*)::int as requests from option_refund_requests where reservation_id = ${row.id}`;
    expect(requests, '신청이 없는 처음 상태').toBe(0);
    return { ...row, resetVisit: kind === 'needsVisit' };
  });
}

/** 손님이 예약할 때 옵션을 골라 같이 결제한 것처럼 시드 주문을 바꾼다(결제액 = 원래 결제액 + 옵션 금액) */
async function chooseOptions(reservation: Touched, options: (typeof LONG)[]) {
  const amount = options.reduce((sum, option) => sum + option.amount, 0);
  await withDb(async (sql) => {
    await sql`
      update orders
      set extra_options = ${sql.json(options)}, options_amount = ${amount},
        amount = ${reservation.orderAmount + amount}
      where id = ${reservation.orderId}`;
  });
}

/** 손님이 방금 그 옵션들의 환불을 신청한 것처럼 답을 기다리는 신청과 신청한 옵션 줄을 넣는다(답 기한은 신청 + 24시간) */
async function insertRequest(
  reservationId: string,
  options: (typeof LONG)[],
): Promise<{ id: string; requestedAt: Date; answerDueAt: Date }> {
  return withDb(async (sql) => {
    const [request] = await sql<{ id: string; requestedAt: Date; answerDueAt: Date }[]>`
      insert into option_refund_requests (reservation_id, status, requested_at, answer_due_at)
      values (${reservationId}, 'pending', now() - interval '10 minutes', now() + interval '23 hours 50 minutes')
      returning id, requested_at as "requestedAt", answer_due_at as "answerDueAt"`;
    for (const option of options) {
      await sql`
        insert into option_refund_request_items (request_id, option_id)
        values (${request.id}, ${option.id})`;
    }
    return request;
  });
}

/** 저장된 신청의 상태·사유와 옵션마다 결과(LONG·CLINIC·SCALP 순서) */
async function savedRequest(requestId: string) {
  return withDb(async (sql) => {
    const [request] = await sql<{ status: string; rejectReason: string | null }[]>`
      select status, reject_reason as "rejectReason" from option_refund_requests where id = ${requestId}`;
    const items = await sql<{ optionId: string; result: string | null }[]>`
      select option_id as "optionId", result from option_refund_request_items where request_id = ${requestId}`;
    const order = [LONG.id, CLINIC.id, SCALP.id];
    return {
      ...request,
      items: [...items].sort((a, b) => order.indexOf(a.optionId) - order.indexOf(b.optionId)),
    };
  });
}

/** 예약의 상태와 방문 결과 */
async function visitOf(reservationId: string) {
  return withDb(async (sql) => {
    const [row] = await sql<{ status: string; visitResult: string | null }[]>`
      select status, visit_result as "visitResult" from reservations where id = ${reservationId}`;
    return { ...row };
  });
}

/** 예약의 돌려준 옵션과 옵션 환불 기록 */
async function optionState(reservationId: string) {
  return withDb(async (sql) => {
    const [row] = await sql<{ skippedOptionIds: string[]; skippedOptionsAmount: number }[]>`
      select skipped_option_ids as "skippedOptionIds", skipped_options_amount as "skippedOptionsAmount"
      from reservations where id = ${reservationId}`;
    const refunds = await sql<{ status: string; refundAmount: number }[]>`
      select status, refund_amount as "refundAmount"
      from refunds where reservation_id = ${reservationId} and reason = 'option_skipped'`;
    return { ...row, refunds: [...refunds] };
  });
}

/** 화면의 한국 시각. 예: "12/16(수) 13:30" */
function kstLabel(date: Date): string {
  const kst = new Date(date.getTime() + KST_MS);
  const days = ['일', '월', '화', '수', '목', '금', '토'];
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${kst.getUTCMonth() + 1}/${kst.getUTCDate()}(${days[kst.getUTCDay()]}) ${pad(kst.getUTCHours())}:${pad(kst.getUTCMinutes())}`;
}
