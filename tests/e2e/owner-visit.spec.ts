import { expect, type Page, test } from '@playwright/test';

import { shortDate } from './support/dates';
import { ownerShopId, signInAs, withDb } from './support/seed';

// 원장님 예약 현황 → 예약 상세 → 방문 처리(#23 원장님 E2E 2번 흐름, S-402·S-403·S-405).
// 시드 원장님 A(샘플 헤어 중앙역점)에는 시작이 2시간쯤 지났는데 방문·노쇼를 처리하지 않은 예약이 하나 있다
// (scripts/seed-data.mjs `{ menu: 'cut', at: -2, status: 'reserved', book: 'b' }`, 예약자 샘플 이두리).
// [노쇼]는 확인 창을 열었다 닫기만 하고(노쇼는 고객 알림이 가서 처리하지 않는다), [방문 완료]로 처리한다.
// 그 예약 주문에 손님이 고른 추가 요금 옵션 두 개를 넣어 두고, 모두 체크된 채로 열린 방문 완료 창에서 하나의 체크를 푼다
// (S-111 ②, VISIT-05·06, 12/11 #827).
// 시드 주문은 포트원에 결제가 없어(seed_) 옵션 환불이 포트원을 부르지 않고 바로 끝난다.
// 날짜·시각은 DB의 시작 시각으로 정해서, 시드를 넣은 시각(자정 근처 등)에 따라 달라져도 맞는다
const OWNER = 'owner-a';
const OWNER_EMAIL = 'owner-a@seed.test';
const KST_MS = 9 * 60 * 60 * 1000;

// 원장님 화면의 폰 배치는 사이클 5단계에서 만들어서, 그 전까지 PC에서만 본다(#592 3차 폰 크기 실행에서 건너뛴다)
test.skip(
  ({ isMobile }) => isMobile,
  '원장님 화면의 폰 배치는 사이클 5단계에서 만들어서, 그 전까지 PC에서만 본다',
);

type PendingReservation = {
  id: string;
  code: string;
  slotId: string;
  orderId: string;
  /** 옵션을 넣기 전 결제액. 끝나면 되돌린다 */
  orderAmount: number;
  salePrice: number;
  startAt: Date;
  menuName: string;
  customerName: string;
  customerPhone: string;
};

/** 이 테스트가 처리한 시드 예약. 끝나면 처음 상태로 되돌린다 */
let pending: PendingReservation | null = null;

/** 시드 주문에 넣는 손님이 고른 옵션(주문에 복사된 줄 모양). 클리닉의 체크를 푼다 */
const OPTIONS = [
  { id: 'e2e-visit-long', name: '어깨 아래 기장', amount: 5000 },
  { id: 'e2e-visit-clinic', name: '클리닉', amount: 10000 },
];
const OPTIONS_AMOUNT = 15000;

// 처리한 시드 예약을 로컬 E2E DB에서 처리 전으로 되돌린다(화면에는 되돌리기가 없다, #130).
// 실패해서 다시 돌 때(GitHub 검사는 한 번 더 돈다) 같은 예약을 다시 "처리 필요"로 쓴다. 방문 완료는 알림·정산 기록을 따로 남기지 않는다
test.afterEach(async () => {
  if (!pending) return;
  const { id, slotId, orderId, orderAmount } = pending;
  pending = null;
  await withDb(async (sql) => {
    await sql`
      update reservations
      set status = 'confirmed', visit_result = null, visit_recorded_at = null, visit_recorded_by = null,
        skipped_option_ids = '{}', skipped_options_amount = 0
      where id = ${id}`;
    await sql`update slots set status = 'reserved' where id = ${slotId}`;
    // 옵션 환불 기록과 손님 알림을 지우고 주문을 옵션 없는 처음 결제액으로 되돌린다
    await sql`delete from refunds where reservation_id = ${id} and reason = 'option_skipped'`;
    await sql`delete from notifications where dedupe_key = ${`reservation.option_skipped_refunded:customer:${id}`}`;
    await sql`
      update orders set extra_options = '[]'::jsonb, options_amount = 0, amount = ${orderAmount}
      where id = ${orderId}`;
  });
});

test('시작이 지난 예약을 예약 현황에서 열어 방문 완료로 처리하면 처리 필요에서 빠지고, 매물은 완료가 되고 연락처를 가린다. 체크를 푼 옵션은 돌려준다', async ({
  page,
  context,
  baseURL,
}) => {
  await signInAs(context, OWNER, baseURL!);
  pending = await pendingReservation();
  const reservation = pending;
  await chooseOptions(reservation);
  const day = kstDateKey(reservation.startAt);
  const time = kstTime(reservation.startAt);
  // 예약번호는 끝 4자리로 맞춰 본다(#262)
  const codeTail = reservation.code.slice(-4);

  // 1. 대시보드 맨 위 "처리 필요"에 그 예약이 있다
  await page.goto('/owner');
  await expect(needsVisitRow(page, day, time, codeTail)).toHaveCount(1);

  // 2. 예약 현황(그 날 하루 보기): 그 시간 칸이 "방문 처리 필요"이고, 누르면 예약 상세로 간다
  await page.goto(`/owner/schedule?view=day&date=${day}`);
  //    칸에는 손님이 고른 옵션도 보인다(12/21 회의)
  const block = scheduleBlock(
    page,
    reservation,
    time,
    '방문 처리 필요, 옵션 어깨 아래 기장, 클리닉',
  );
  await expect(block).toBeVisible();
  await block.click();
  await expect(page).toHaveURL(new RegExp(`/owner/reservations/${reservation.id}$`));

  // 3. 예약 상세: 방문 처리 필요, 처리 안내, 예약자 연락처 전체(이용이 끝날 때까지만 다 보여준다)
  const header = headerCard(page);
  await expect(header.locator('[data-slot=badge]')).toHaveText('방문 처리 필요');
  await expect(header.getByText('서비스 시작이 지났어요')).toBeVisible();
  // 처음 여는 브라우저라 안내 말풍선(S-412)이 뜬다. 띄워 둔 채로 아래를 처리한다
  const guide = page.getByRole('dialog', { name: '예약번호 맞춰 보기' });
  await expect(guide).toContainText('1/4');
  await expect(phoneLink(page, reservation.customerPhone)).toHaveAttribute(
    'href',
    `tel:${reservation.customerPhone}`,
  );
  // 서비스 칸: 손님이 고른 옵션(할인 없이 정가)과 예약 금액(판매가 + 옵션)
  const service = serviceCard(page);
  await expect(service.getByRole('list', { name: '고른 옵션' }).getByRole('listitem')).toHaveText([
    '어깨 아래 기장+5,000원',
    '클리닉+10,000원',
  ]);
  await expect(service).toContainText(`예약 금액${won(reservation.salePrice + OPTIONS_AMOUNT)}`);

  // 4. [노쇼] → 확인 창에 결과 안내 → [취소]: 창이 닫히고 아무것도 바뀌지 않는다
  await header.getByRole('button', { name: '노쇼', exact: true }).click();
  const noShow = page.getByRole('dialog', { name: '노쇼로 처리할까요?' });
  await expect(noShow).toContainText('결제 금액은 고객에게 환불되지 않고 정산에 들어가요.');
  await expect(noShow).toContainText('처리하면 바꿀 수 없어요.');
  // 🟡 노쇼에는 옵션을 뺄 수 없어서 옵션 칸이 없다
  await expect(noShow.getByRole('group', { name: '옵션', exact: true })).toHaveCount(0);
  await noShow.getByRole('button', { name: '취소', exact: true }).click();
  await expect(noShow).toBeHidden();
  expect(await visitState(reservation.id), '노쇼 창을 닫은 뒤').toEqual({
    status: 'confirmed',
    visitResult: null,
    visitRecordedAt: null,
    slotStatus: 'reserved',
  });

  // 5. [방문 완료] → 확인 창에 그 예약(시각·서비스·예약번호) → [방문 완료로 처리]
  await header.getByRole('button', { name: '방문 완료', exact: true }).click();
  const visit = page.getByRole('dialog', { name: '방문 완료로 처리할까요?' });
  await expect(visit).toContainText(`${time} ${reservation.menuName}`);
  await expect(visit).toContainText(codeTail);
  // 옵션 칸: 처음에는 모두 체크돼 있고 돌려줄 금액 안내가 없다. 클리닉의 체크를 풀면 돌려줄 금액을 알린다
  const optionBox = visit.getByRole('group', { name: '옵션', exact: true });
  await expect(optionBox).toContainText('서비스하지 않은 옵션이 있으면 체크를 풀어 주세요.');
  await expect(optionBox.getByRole('checkbox')).toHaveCount(2);
  await expect(optionBox.getByRole('checkbox', { checked: true })).toHaveCount(2);
  await expect(optionBox).not.toContainText('손님에게 돌려주고');
  await optionBox.getByRole('checkbox', { name: /클리닉/ }).uncheck();
  await expect(optionBox).toContainText(
    '체크를 푼 옵션 10,000원은 처리하면 손님에게 돌려주고, 정산에서도 빠져요.',
  );
  await visit.getByRole('button', { name: '방문 완료로 처리', exact: true }).click();
  await expect(visit).toBeHidden();

  // 화면이 새로 고쳐져 방문 완료로 보이고, 버튼이 사라지고, 연락처 가운데를 가린다(#21 Q11)
  await expect(header.locator('[data-slot=badge]')).toHaveText('방문 완료');
  await expect(header.getByText('처리한 예약은 바꿀 수 없어요')).toBeVisible();
  await expect(header.getByRole('button', { name: /^(방문 완료|노쇼)$/ })).toHaveCount(0);
  await expect(phoneLink(page, reservation.customerPhone)).toHaveCount(0);
  await expect(
    page.getByText(maskedPhone(reservation.customerPhone), { exact: true }),
  ).toBeVisible();
  await expect(page.getByText('방문·노쇼를 처리한 예약이라 연락처를 가렸어요.')).toBeVisible();
  // 띄워 둔 말풍선은 없어진 방문 처리·예약 취소 칸을 건너뛰고 예약자 연락처로 간다(TUTOR-02)
  await expect(guide).toContainText('1/2');
  await guide.getByRole('button', { name: '다음', exact: true }).click();
  const lastGuide = page.getByRole('dialog', { name: '예약자 연락처' });
  await expect(lastGuide).toContainText('2/2');
  await lastGuide.getByRole('button', { name: '마치기', exact: true }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  // 서비스 칸: 클리닉은 하지 않음이고, 예약 금액에서 빠진다
  await expect(service.getByRole('list', { name: '고른 옵션' }).getByRole('listitem')).toHaveText([
    '어깨 아래 기장+5,000원',
    '클리닉하지 않음+10,000원',
  ]);
  await expect(service).toContainText(`예약 금액${won(reservation.salePrice + 5000)}`);

  // DB: 예약은 이용 완료·방문이고 처리한 시각·사람이 남는다. 매물은 완료(노쇼 여부는 매물이 아니라 예약에 남긴다)
  const recorded = await visitState(reservation.id);
  expect(recorded).toMatchObject({
    status: 'completed',
    visitResult: 'visited',
    slotStatus: 'completed',
  });
  expect(recorded.visitRecordedAt, '처리한 시각').not.toBeNull();
  // 뺀 옵션 id·금액이 예약에 남고, 그 금액을 손님에게 돌려줬다(시드 주문이라 포트원 없이 바로 끝남)
  expect(await optionState(reservation.id)).toEqual({
    skippedOptionIds: ['e2e-visit-clinic'],
    skippedOptionsAmount: 10000,
    refunds: [{ status: 'done', refundAmount: 10000 }],
  });

  // 6. 예약 현황 칸은 방문 완료가 되고(하지 않은 클리닉은 빠진다), 대시보드 "처리 필요"에서 빠진다
  await page.goto(`/owner/schedule?view=day&date=${day}`);
  await expect(
    scheduleBlock(page, reservation, time, '방문 완료, 옵션 어깨 아래 기장'),
  ).toBeVisible();
  await page.goto('/owner');
  // 대시보드가 다 그려진 뒤에 없는지 본다
  await expect(page.getByRole('tab', { name: /^예정 \d+$/ })).toBeVisible();
  await expect(needsVisitRow(page, day, time, codeTail)).toHaveCount(0);

  // 7. 정산 내역의 거래 줄을 펼치면 고른 옵션과 하지 않은 옵션이 식에 들어 있어서 기준 금액과 맞는다(SETTLE-16)
  await page.goto('/owner/settlements?view=items');
  const settled = page.locator('details').filter({ hasText: codeTail });
  await settled.locator('summary').click();
  await expect(settled).toContainText(
    `판매가 ${won(reservation.salePrice)} + 옵션 15,000원 − 하지 않은 옵션 10,000원 = ${won(reservation.salePrice + 5000)}`,
  );
  await expect(settled).toContainText('고른 옵션15,000원');
  await expect(settled).toContainText('하지 않은 옵션− 10,000원');
});

/** 대시보드 맨 위 "처리 필요" 카드에서 그 예약 줄(날짜·시각과 예약번호 끝 4자리) */
function needsVisitRow(page: Page, day: string, time: string, codeTail: string) {
  return page
    .locator('[data-slot=card]')
    .filter({ has: page.locator('[data-slot=card-title]', { hasText: /^처리 필요 \d+건$/ }) })
    .getByRole('listitem')
    .filter({ hasText: `${shortDate(day)} ${time}` })
    .filter({ hasText: codeTail });
}

/**
 * 예약 현황 칸(일 보기). 이름은 "13:00~14:00, 여성 커트, 예약자 샘플 이두리, 방문 처리 필요, 옵션 클리닉, 1시간 · 예약 금액 …" 모양이다
 * (끝 시각은 보지 않는다). state에는 상태와 옵션을 준다
 */
function scheduleBlock(page: Page, reservation: PendingReservation, time: string, state: string) {
  const name = new RegExp(
    `^${time}~[^,]+, ${escapeRegExp(reservation.menuName)}, 예약자 ${escapeRegExp(reservation.customerName)}, ${state}, \\d+(시간|분)`,
  );
  return page.getByRole('link', { name });
}

/** 예약 상세의 서비스 카드(서비스·고른 옵션·금액) */
function serviceCard(page: Page) {
  return page
    .locator('[data-slot=card]')
    .filter({ has: page.locator('[data-slot=card-title]', { hasText: /^서비스$/ }) });
}

/** 예약 상세 맨 위 카드(예약번호·상태 배지·안내·방문 처리 버튼) */
function headerCard(page: Page) {
  return page
    .locator('[data-slot=card]')
    .filter({ has: page.locator('[data-slot=card-header]', { hasText: '예약번호' }) });
}

/** 예약자 칸의 전화 걸기 링크(연락처를 다 보여줄 때만 있다) */
function phoneLink(page: Page, phone: string) {
  return page.getByRole('link', { name: phone, exact: true });
}

/** 원장님 A 샵에서 시작이 지났는데 방문·노쇼를 처리하지 않은 예약. 시드에는 하나만 있다 */
async function pendingReservation(): Promise<PendingReservation> {
  const rows = await withDb(
    (sql) => sql<PendingReservation[]>`
      select r.id, r.code, r.slot_id as "slotId", r.order_id as "orderId", o.amount as "orderAmount",
        s.sale_price as "salePrice", s.start_at as "startAt", s.menu_name as "menuName",
        c.name as "customerName", c.phone as "customerPhone"
      from reservations r
      join slots s on s.id = r.slot_id
      join orders o on o.id = r.order_id
      join customers c on c.id = r.customer_id
      where s.shop_id = (${ownerShopId(sql, OWNER_EMAIL)})
        and r.status = 'confirmed' and r.visit_result is null and s.start_at < now()`,
  );
  expect(rows, '시드의 시작이 지난 처리 전 예약').toHaveLength(1);
  expect(rows[0].customerPhone, '예약자 휴대폰').toMatch(/^010-\d{4}-\d{4}$/);
  return rows[0];
}

/** 손님이 예약할 때 옵션 두 개를 골라 같이 결제한 것처럼 시드 주문을 바꾼다(결제액 = 원래 결제액 + 옵션 금액) */
async function chooseOptions(reservation: PendingReservation) {
  await withDb(async (sql) => {
    await sql`
      update orders
      set extra_options = ${sql.json(OPTIONS)}, options_amount = ${OPTIONS_AMOUNT},
        amount = ${reservation.orderAmount + OPTIONS_AMOUNT}
      where id = ${reservation.orderId}`;
  });
}

/** 방문 처리 때 뺀 옵션과 그 옵션 환불 기록 */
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

/** 화면의 금액 모양. 예: 21000 → "21,000원" */
function won(amount: number): string {
  return `${amount.toLocaleString('ko-KR')}원`;
}

/** 예약 상태·방문 결과·처리한 시각과 매물 상태 */
async function visitState(reservationId: string) {
  return withDb(async (sql) => {
    const [row] = await sql<
      {
        status: string;
        visitResult: string | null;
        visitRecordedAt: Date | null;
        slotStatus: string;
      }[]
    >`
      select r.status, r.visit_result as "visitResult", r.visit_recorded_at as "visitRecordedAt",
        s.status as "slotStatus"
      from reservations r
      join slots s on s.id = r.slot_id
      where r.id = ${reservationId}`;
    return row;
  });
}

/** 한국 날짜 'YYYY-MM-DD' */
function kstDateKey(date: Date): string {
  return new Date(date.getTime() + KST_MS).toISOString().slice(0, 10);
}

/** 한국 시각 "13:00" */
function kstTime(date: Date): string {
  return new Date(date.getTime() + KST_MS).toISOString().slice(11, 16);
}

/** "010-0001-0002" → "010-****-0002"(가운데를 가린 모양) */
function maskedPhone(phone: string): string {
  const [head, middle, tail] = phone.split('-');
  return [head, '*'.repeat(middle.length), tail].join('-');
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
