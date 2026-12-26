import { expect, type Page, test } from './support/zz-dialog-measure';

import { SITE_NAME } from '@/lib/site';

import { ownerShopId, signInAs, withDb } from './support/seed';

// 손님 내 예약 상세의 받지 않은 옵션 환불 신청(S-111 ③, #825, VISIT-07).
// 시드 손님 B의 이용 완료 예약(원장님 A 샵 전체 염색, 시작 26시간 전, 방문 처리함. scripts/seed-data.mjs
// `{ menu: 'color', at: -26, status: 'completed', book: 'b', visit: 'visited' }`) 주문에 손님이 고른 옵션 셋을 넣고, 그중 둘을 신청한다.
// 원장님 답 기한(24시간)이 지난 것과 답(옵션마다 돌려줌·거절)은 DB를 바꿔 만든다. 원장님이 답하는 화면과 운영자가 대신 답하는 화면(④)이
// 아직 없어서다. 답은 respondOptionRefund가 남기는 모양(신청은 답함, 옵션마다 결과, 돌려준 옵션은 예약의 돌려준 옵션에 더하고 환불 한 줄)으로
// 넣고, 시드 주문은 포트원에 결제가 없어(seed_) 진짜 흐름에서도 옵션 환불이 바로 끝나므로 끝난 환불로 넣는다
const CUSTOMER = 'customer-b';
const CUSTOMER_EMAIL = 'customer-b@seed.test';
const OWNER_EMAIL = 'owner-a@seed.test';
const ADMIN_EMAIL = 'admin-a@seed.test';

/** 시드 주문에 넣는 손님이 고른 옵션(주문에 복사된 줄 모양). 어깨 아래 기장·클리닉을 신청하고 두피 스케일링은 남긴다 */
const LONG = { id: 'e2e-request-long', name: '어깨 아래 기장', amount: 5000 };
const CLINIC = { id: 'e2e-request-clinic', name: '클리닉', amount: 10000 };
const SCALP = { id: 'e2e-request-scalp', name: '두피 스케일링', amount: 8000 };
const OPTIONS = [LONG, CLINIC, SCALP];
const OPTIONS_AMOUNT = 23000;
const REJECT_REASON = '어깨 아래 기장이라 기장 추가 요금을 받았어요.';

type DoneReservation = { id: string; orderId: string; orderAmount: number };

/** 이 테스트가 옵션을 넣은 시드 예약. 끝나면 처음 상태로 되돌린다 */
let touched: DoneReservation | null = null;

// 넣은 옵션·신청·환불·알림을 로컬 E2E DB에서 지우고 주문을 처음 결제액으로 되돌린다(신청을 지우는 화면은 없다).
// 실패해서 다시 돌 때(GitHub 검사는 한 번 더 돈다)와 폰 크기 실행이 같은 예약을 처음 상태로 다시 쓴다
test.afterEach(async () => {
  if (!touched) return;
  const { id, orderId, orderAmount } = touched;
  touched = null;
  await withDb(async (sql) => {
    const requests = await sql<{ id: string }[]>`
      select id from option_refund_requests where reservation_id = ${id}`;
    const keys = requests.flatMap((request) => [
      `reservation.option_refund_requested:owner:${request.id}`,
      `reservation.option_refund_escalated:customer:${request.id}`,
      `reservation.option_refund_rejected:customer:${request.id}`,
    ]);
    await sql`delete from refunds where reservation_id = ${id} and reason = 'option_skipped'`;
    if (keys.length > 0) await sql`delete from notifications where dedupe_key in ${sql(keys)}`;
    // 신청한 옵션 줄은 신청과 같이 지워진다(on delete cascade)
    await sql`delete from option_refund_requests where reservation_id = ${id}`;
    await sql`
      update reservations set skipped_option_ids = '{}', skipped_options_amount = 0 where id = ${id}`;
    await sql`
      update orders set extra_options = '[]'::jsonb, options_amount = 0, amount = ${orderAmount}
      where id = ${orderId}`;
  });
});

test('예약 상세에서 받지 않은 옵션의 환불을 신청하면 원장님 답을 기다리고, 답 기한이 지나면 운영자 확인, 답을 받으면 옵션마다 돌려줌·거절과 사유를 보이고 남은 옵션만 더 신청할 수 있다', async ({
  page,
  context,
  baseURL,
}) => {
  await signInAs(context, CUSTOMER, baseURL!);
  touched = await doneReservation();
  const reservation = touched;
  await chooseOptions(reservation);
  await recordDialogsAtRefresh(page);

  // 1. 예약 상세: 환불 내역 아래, 이의제기 바로 위에 신청 칸. 신청 기한은 이의제기 접수 기한과 같다
  await page.goto(`/reservations/${reservation.id}`);
  const card = optionRefundCard(page);
  await expect(card.getByRole('heading', { name: '받지 않은 옵션이 있나요?' })).toBeVisible();
  const names = await regionNames(page);
  expect(names, '예약 상세 칸').toContain('옵션 환불 신청');
  expect(names[names.indexOf('옵션 환불 신청') + 1], '신청 칸 바로 아래 칸').toBe('이의제기');
  const deadline = await disputeDeadlineLabel(page);
  await expect(card).toContainText(
    `결제한 옵션 중 받지 않은 것은 ${deadline}까지 환불을 신청할 수 있어요.`,
  );

  // 2. [옵션 환불 신청] → 고르는 창: 고른 옵션 셋(정가), 고르기 전에는 [신청하기]가 막혀 있다
  await card.getByRole('button', { name: '옵션 환불 신청', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('heading', { name: '옵션 환불 신청' })).toBeVisible();
  await expect(dialog).toContainText(
    '받지 않은 옵션을 골라 주세요. 원장님이 확인하고 24시간 안에 답해요.',
  );
  const picks = dialog.getByRole('group', { name: '받지 않은 옵션' });
  await expect(picks.getByRole('checkbox')).toHaveCount(3);
  await expect(picks).toContainText('어깨 아래 기장+5,000원');
  await expect(picks).toContainText('클리닉+10,000원');
  await expect(picks).toContainText('두피 스케일링+8,000원');
  const submit = dialog.getByRole('button', { name: '신청하기', exact: true });
  await expect(submit).toBeDisabled();
  await picks.getByRole('checkbox', { name: /클리닉/ }).check();
  await picks.getByRole('checkbox', { name: /어깨 아래 기장/ }).check();
  await expect(submit).toBeEnabled();
  await submit.click();

  // 신청하면 창에 원장님 답 기한(신청 + 24시간)
  await expect(dialog.getByRole('heading', { name: '신청했어요' })).toBeVisible();
  const request = await latestRequest(reservation.id);
  expect(request, '신청').toMatchObject({
    status: 'pending',
    // 주문 순서대로, 아직 결과 없음
    items: [
      { optionId: LONG.id, result: null },
      { optionId: CLINIC.id, result: null },
    ],
    answeredAt: null,
  });
  expect(
    request.answerDueAt.getTime() - request.requestedAt.getTime(),
    '원장님 답 기한은 신청 + 24시간',
  ).toBe(24 * 60 * 60 * 1000);
  const answerDue = kstLabel(request.answerDueAt);
  await expect(dialog).toContainText(`원장님이 ${answerDue}까지 답해요. 답이 오면 알려 드릴게요.`);
  // 원장님 A에게 알림(응답을 보낸 뒤 남긴다)
  await expect
    .poll(() => ownerNotificationTitle(request.id), { message: '원장님 알림' })
    .toBe('손님이 받지 않은 옵션의 환불을 신청했어요');

  // 3. 닫으면 칸이 원장님 답 기다림으로 바뀐다. 결과는 아직 없고, 답을 기다리는 동안은 더 신청할 수 없다
  // 아래 [닫기]. 오른쪽 위 X도 이름이 닫기라 첫 번째를 누른다
  await dialog.getByRole('button', { name: '닫기', exact: true }).first().click();
  await expect(dialog).toBeHidden();
  await expect(card.locator('[data-slot=badge]')).toHaveText(['원장님 확인 중']);
  // 화면은 닫은 창이 완전히 사라진 뒤에 새로 읽는다(ERR-07). 흐려지는 동안 읽으면 창이 사라지다 말고 툭 끊긴다
  expect(await dialogsAtRefresh(page), '새로 읽을 때 화면에 남아 있던 창의 수').toEqual([0]);
  await expect(card.getByRole('list', { name: '신청한 옵션' }).getByRole('listitem')).toHaveText([
    '어깨 아래 기장+5,000원',
    '클리닉+10,000원',
  ]);
  await expect(card).toContainText(`${kstLabel(request.requestedAt)}에 신청했어요.`);
  await expect(card).toContainText(
    `원장님이 ${answerDue}까지 답해요. 답이 없으면 ${SITE_NAME}가 확인해요.`,
  );
  await expect(card.getByRole('button', { name: '옵션 환불 신청' })).toHaveCount(0);

  // 4. 원장님 답 없이 24시간이 지나면 투리 확인 중(넘기는 작업이 돌기 전에도 같다)
  await passAnswerDue(request.id);
  await page.reload();
  await expect(card.locator('[data-slot=badge]')).toHaveText([`${SITE_NAME} 확인 중`]);
  await expect(card).toContainText(`${SITE_NAME}가 확인하고 있어요. 확인이 끝나면 알려 드릴게요.`);
  await expect(card.getByRole('button', { name: '옵션 환불 신청' })).toHaveCount(0);

  // 5. 답을 받으면(클리닉은 돌려줌, 어깨 아래 기장은 거절) 옵션마다 결과와 거절 사유, 다시 신청할 수 없다는 안내와 아래 이의제기로 이어 주는 안내
  await answerRequest(reservation, request.id);
  await page.reload();
  await expect(card.getByRole('list', { name: '신청한 옵션' }).getByRole('listitem')).toHaveText([
    '어깨 아래 기장거절+5,000원',
    '클리닉돌려줌+10,000원',
  ]);
  // 상태 배지(원장님 확인 중·투리 확인 중)는 없고 옵션마다 결과만 붙는다
  await expect(card.locator('[data-slot=badge]')).toHaveText(['거절', '돌려줌']);
  await expect(card).toContainText('돌려받는 금액은 환불이 끝나면 위 환불 내역에 보여요.');
  await expect(card).toContainText(`거절 사유: ${REJECT_REASON}`);
  await expect(card).toContainText(
    '거절된 옵션은 다시 신청할 수 없어요. 받지 못했다면 아래 이의제기로 알려 주세요.',
  );
  await expect(
    page.getByRole('region', { name: '이의제기' }).getByRole('button', { name: '이의제기' }),
  ).toBeVisible();
  // 창이 화면보다 길어도(1280×800 노트북의 200% 확대, 폰 글자판이 올라옴) 창 안을 내려 [접수하기]까지 갈 수 있다(ERR-09).
  // 접수하지는 않고 닫는다
  const size = page.viewportSize()!;
  await page.setViewportSize({ width: Math.min(size.width, 640), height: 400 });
  await page
    .getByRole('region', { name: '이의제기' })
    .getByRole('button', { name: '이의제기' })
    .click();
  const disputeSubmit = page.getByRole('dialog').getByRole('button', { name: '접수하기' });
  await disputeSubmit.scrollIntoViewIfNeeded();
  await expect(disputeSubmit).toBeInViewport({ ratio: 1 });
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toBeHidden();
  await page.setViewportSize(size);
  // 돌려준 옵션은 결제 내역에서 하지 않음 · 돌려받음(#813), 환불 내역에 하지 않은 옵션 10,000원
  const payment = page.getByRole('region', { name: '결제 내역' });
  await expect(payment).toContainText('클리닉하지 않음 · 돌려받음+10,000원');
  await expect(payment).toContainText('어깨 아래 기장+5,000원');
  const refunds = page.getByRole('region', { name: '환불 내역' });
  await expect(refunds).toContainText('하지 않은 옵션');
  await expect(refunds).toContainText('환불 금액10,000원');

  // 6. 신청하지 않은 옵션이 남아 기한 안이라 더 신청할 수 있고, 고르는 창에는 남은 옵션만 있다
  await expect(card).toContainText(`받지 않은 옵션이 더 있으면 ${deadline}까지 신청할 수 있어요.`);
  await card.getByRole('button', { name: '옵션 환불 신청', exact: true }).click();
  const more = page.getByRole('dialog').getByRole('group', { name: '받지 않은 옵션' });
  await expect(more.getByRole('checkbox')).toHaveCount(1);
  await expect(more).toContainText('두피 스케일링+8,000원');
  await page.getByRole('dialog').getByRole('button', { name: '닫기', exact: true }).first().click();
  await expect(page.getByRole('dialog')).toBeHidden();
});

/** 화면을 새로 읽는 요청(링크를 미리 받는 것은 빼고)이 나갈 때마다, 그때 화면에 남아 있던 창의 수를 적는다. 화면을 열기 전에 부른다 */
async function recordDialogsAtRefresh(page: Page) {
  await page.addInitScript(() => {
    const seen: number[] = [];
    Object.assign(window, { dialogsAtRefresh: seen });
    const send = window.fetch;
    window.fetch = (input, init) => {
      const headers = new Headers(init?.headers);
      const prefetch =
        headers.has('next-router-prefetch') || headers.has('next-router-segment-prefetch');
      if (headers.get('rsc') === '1' && !prefetch) {
        seen.push(document.querySelectorAll('[data-slot="dialog-content"]').length);
      }
      return send(input, init);
    };
  });
}

/** 화면을 연 뒤로 recordDialogsAtRefresh가 적은 값 */
function dialogsAtRefresh(page: Page) {
  return page.evaluate(
    () => (window as unknown as { dialogsAtRefresh: number[] }).dialogsAtRefresh,
  );
}

/** 예약 상세의 옵션 환불 신청 칸 */
function optionRefundCard(page: Page) {
  return page.getByRole('region', { name: '옵션 환불 신청' });
}

/** 예약 상세의 이름 있는 칸(위에서 아래 순서) */
async function regionNames(page: Page): Promise<string[]> {
  return page
    .getByRole('region')
    .evaluateAll((elements) => elements.map((element) => element.getAttribute('aria-label') ?? ''));
}

/** 이의제기 칸의 접수 기한. 예: "12/18(금) 18:00" */
async function disputeDeadlineLabel(page: Page): Promise<string> {
  const line = page.getByRole('region', { name: '이의제기' }).getByText(/까지 접수할 수 있어요\.$/);
  await expect(line).toBeVisible();
  const text = (await line.textContent()) ?? '';
  return text.replace('까지 접수할 수 있어요.', '');
}

/**
 * 원장님 A 샵에서 손님 B가 이용한(방문 처리한) 시드 예약 중 시작이 48시간 안에 지난 것(시작 26시간 전). 정산 견본의 이용 완료 예약
 * (scripts/seed-data.mjs SETTLEMENT_SAMPLES, 지급일 4~6일 전)은 신청 기한이 지나서 뺀다. 방문 처리 뒤 영업일 기준 48시간이 지나지 않아
 * 신청할 수 있고, 옵션·신청·이의제기가 없는 처음 상태인지 본다
 */
async function doneReservation(): Promise<DoneReservation> {
  return withDb(async (sql) => {
    const rows = await sql<(DoneReservation & { options: unknown[] })[]>`
      select r.id, r.order_id as "orderId", o.amount as "orderAmount", o.extra_options as options
      from reservations r
      join slots s on s.id = r.slot_id
      join orders o on o.id = r.order_id
      join customers c on c.id = r.customer_id
      join auth.users u on u.id = c.user_id
      where s.shop_id = (${ownerShopId(sql, OWNER_EMAIL)}) and u.email = ${CUSTOMER_EMAIL}
        and r.status = 'completed' and r.visit_result = 'visited' and r.voided_at is null
        and s.start_at between now() - interval '48 hours' and now()`;
    expect(rows, '원장님 A 샵에서 시작이 48시간 안에 지난 손님 B 이용 완료 예약').toHaveLength(1);
    const [{ options, ...row }] = rows;
    expect(options, '옵션 없는 시드 주문').toEqual([]);
    const [{ requests, disputes }] = await sql<{ requests: number; disputes: number }[]>`
      select
        (select count(*)::int from option_refund_requests where reservation_id = ${row.id}) as requests,
        (select count(*)::int from disputes where reservation_id = ${row.id}) as disputes`;
    expect({ requests, disputes }, '신청·이의제기가 없는 처음 상태').toEqual({
      requests: 0,
      disputes: 0,
    });
    return row;
  });
}

/** 손님이 예약할 때 옵션 셋을 골라 같이 결제한 것처럼 시드 주문을 바꾼다(결제액 = 원래 결제액 + 옵션 금액) */
async function chooseOptions(reservation: DoneReservation) {
  await withDb(async (sql) => {
    await sql`
      update orders
      set extra_options = ${sql.json(OPTIONS)}, options_amount = ${OPTIONS_AMOUNT},
        amount = ${reservation.orderAmount + OPTIONS_AMOUNT}
      where id = ${reservation.orderId}`;
  });
}

type SavedRequest = {
  id: string;
  status: string;
  requestedAt: Date;
  answerDueAt: Date;
  answeredAt: Date | null;
  items: { optionId: string; result: string | null }[];
};

/** 그 예약의 가장 최근 신청과 신청한 옵션(주문에 넣은 순서) */
async function latestRequest(reservationId: string): Promise<SavedRequest> {
  return withDb(async (sql) => {
    const [request] = await sql<Omit<SavedRequest, 'items'>[]>`
      select id, status, requested_at as "requestedAt", answer_due_at as "answerDueAt",
        answered_at as "answeredAt"
      from option_refund_requests
      where reservation_id = ${reservationId}
      order by requested_at desc
      limit 1`;
    expect(request, '저장된 신청').toBeDefined();
    const items = await sql<SavedRequest['items']>`
      select option_id as "optionId", result
      from option_refund_request_items
      where request_id = ${request.id}`;
    const order = OPTIONS.map((option) => option.id);
    return {
      ...request,
      items: [...items].sort((a, b) => order.indexOf(a.optionId) - order.indexOf(b.optionId)),
    };
  });
}

/** 원장님 A가 받은 그 신청 알림의 제목. 아직 없으면 null */
async function ownerNotificationTitle(requestId: string): Promise<string | null> {
  return withDb(async (sql) => {
    const [row] = await sql<{ title: string }[]>`
      select n.payload->>'title' as title
      from notifications n
      join auth.users u on u.id = n.user_id
      where n.dedupe_key = ${`reservation.option_refund_requested:owner:${requestId}`}
        and n.account_type = 'owner' and u.email = ${OWNER_EMAIL}`;
    return row?.title ?? null;
  });
}

/** 신청한 지 25시간이 지나 원장님 답 기한(신청 + 24시간)이 1시간 지난 것으로 바꾼다 */
async function passAnswerDue(requestId: string) {
  await withDb(async (sql) => {
    await sql`
      update option_refund_requests
      set requested_at = now() - interval '25 hours', answer_due_at = now() - interval '1 hour'
      where id = ${requestId}`;
  });
}

/**
 * 넘기는 작업이 운영자 확인으로 넘긴 신청에 운영자가 대신 답한 것처럼 바꾼다: 클리닉은 돌려줌, 어깨 아래 기장은 거절(사유).
 * 돌려준 클리닉은 예약의 돌려준 옵션에 더하고 끝난 옵션 환불 한 줄을 남긴다
 */
async function answerRequest(reservation: DoneReservation, requestId: string) {
  await withDb(async (sql) => {
    await sql`
      update option_refund_requests
      set status = 'answered', escalated_at = answer_due_at, answered_at = now(),
        answered_by = (
          select p.id from profiles p join auth.users u on u.id = p.id where u.email = ${ADMIN_EMAIL}
        ),
        reject_reason = ${REJECT_REASON}
      where id = ${requestId}`;
    await sql`
      update option_refund_request_items
      set result = case option_id when ${CLINIC.id} then 'refunded' else 'rejected' end
      where request_id = ${requestId}`;
    await sql`
      update reservations
      set skipped_option_ids = ${sql.array([CLINIC.id])}, skipped_options_amount = ${CLINIC.amount}
      where id = ${reservation.id}`;
    await sql`
      insert into refunds (order_id, reservation_id, option_request_id, reason, status, penalty_rate,
        refund_amount, penalty_amount, processed_at)
      values (${reservation.orderId}, ${reservation.id}, ${requestId}, 'option_skipped', 'done', 0,
        ${CLINIC.amount}, 0, now())`;
  });
}

/** 화면의 한국 시각. 예: "12/16(수) 13:30" */
function kstLabel(date: Date): string {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('ko-KR', {
      timeZone: 'Asia/Seoul',
      month: 'numeric',
      day: 'numeric',
      weekday: 'short',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    })
      .formatToParts(date)
      .map((part) => [part.type, part.value]),
  );
  return `${parts.month}/${parts.day}(${parts.weekday}) ${parts.hour}:${parts.minute}`;
}
