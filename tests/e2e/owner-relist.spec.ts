import { expect, test } from '@playwright/test';
import type postgres from 'postgres';

import { useFakePaymentWindow } from './support/portone';
import {
  refundableSeedSlotIds,
  releaseHoldsOf,
  reservableSeedSlotIds,
  signInAs,
  withDb,
} from './support/seed';

// 손님 취소 → 원장님 재등록 알림 → 알림에서 재등록(#23 원장님 E2E 8번 흐름, S-400·S-408, CANCEL-06).
// 재등록 안내는 손님이 직접 취소했을 때만 가서(원장님 사정 취소·합의 후 취소는 안 간다) 시드 예약은 쓰지 않는다.
// 테스트 안에서 손님이 원장님 A 샵 매물을 가짜 결제사로 결제하고 취소한다(payment.spec.ts와 같은 길).
// 손님은 B로 한다: 쿠폰이 없어서(C는 원장님 사정 취소 테스트에서 3,000원 쿠폰을 받는다) 결제가 쿠폰에 흔들리지 않는다.
// 취소한 예약은 방문이 아니라서 B의 아낀 금액·방문 건수(saved-amount.spec.ts)에 들어가지 않는다
const CUSTOMER = 'customer-b';
const OWNER = 'owner-a';
const OWNER_EMAIL = 'owner-a@seed.test';

// 원장님 화면의 폰 배치는 사이클 5단계에서 만들어서, 그 전까지 PC에서만 본다(#592 3차 폰 크기 실행에서 건너뛴다)
test.skip(
  ({ isMobile }) => isMobile,
  '원장님 화면의 폰 배치는 사이클 5단계에서 만들어서, 그 전까지 PC에서만 본다',
);

test.afterEach(async () => {
  await releaseHoldsOf(CUSTOMER);
});

type SlotToBook = {
  id: string;
  menuId: string;
  menuName: string;
  startAt: Date;
  endAt: Date;
  discountRate: number;
  salePrice: number;
  newCustomerOnly: boolean;
};

test('손님이 예약을 취소하면 원장님에게 재등록 알림이 가고, 알림에서 [예, 다시 올리기]를 누르면 같은 조건의 새 매물이 바로 게시되며 같은 매물로 두 번 재등록할 수 없다', async ({
  page,
  context,
  baseURL,
}) => {
  // 1. 손님 B가 원장님 A 샵 매물을 결제해 예약을 만든다
  await signInAs(context, CUSTOMER, baseURL!);
  await useFakePaymentWindow(page, { mobile: false, outcome: () => 'paid' });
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
  const reservationId = await reservationOf(slot.id);

  // 2. 손님이 내 예약 상세에서 취소한다(위약금 비율은 남은 시간에 따라 달라서 payment.spec.ts가 본다)
  await page.goto(`/reservations/${reservationId}`);
  await page.getByRole('button', { name: '예약 취소', exact: true }).click();
  await page
    .getByRole('dialog', { name: '예약을 취소할까요?' })
    .getByRole('button', { name: '예약 취소하기' })
    .click();
  await expect(page.getByRole('dialog', { name: '예약을 취소했어요' })).toBeVisible();

  // 3. 시작 전이라 원장님 A에게 재등록 안내가 하나 간다(응답 뒤에 따로 저장되므로 기다린다). 누르면 재등록 화면이다
  await expect
    .poll(() => alertsOf(`reservation.cancelled:owner:${reservationId}`), {
      message: '원장님 재등록 안내',
    })
    .toEqual([
      {
        email: OWNER_EMAIL,
        accountType: 'owner',
        title: '예약 건이 취소되었습니다',
        body: '동일한 매물을 재등록하시겠습니까?',
        url: `/owner/slots/${slot.id}/relist`,
      },
    ]);

  // 4. 원장님 A로 바꿔 로그인 → 오른쪽 위 종 → 그 알림을 누르면 재등록 화면(S-408 원터치 재등록)
  // 시드를 넣을 때 시드 계정 알림을 지워서, 이 제목의 알림은 이 테스트가 만든 것뿐이다
  await context.clearCookies();
  await signInAs(context, OWNER, baseURL!);
  await page.goto('/owner');
  await page.getByRole('button', { name: /^알림(, 안 읽은 알림 .+개)?$/ }).click();
  await page
    .getByRole('button', { name: /예약 건이 취소되었습니다/ })
    .first()
    .click();
  await expect(page).toHaveURL(new RegExp(`/owner/slots/${slot.id}/relist$`));

  // 5. 재등록 화면은 취소된 매물과 같은 메뉴·가격을 미리 보여 준다(시드 메뉴 정가는 그대로라 판매가도 같다)
  await expect(page.getByText('예약이 취소됐어요. 같은 매물을 다시 올릴까요?')).toBeVisible();
  await expect(page.getByRole('definition').filter({ hasText: slot.menuName })).toBeVisible();
  await expect(page.getByText(won(slot.salePrice)).first()).toBeVisible();
  await expect(page.getByText('메뉴 정가가 바뀌어서')).toHaveCount(0);

  // 6. [예, 다시 올리기] → 대시보드로 간다
  await page.getByRole('button', { name: '예, 다시 올리기', exact: true }).click();
  await expect(page).toHaveURL(/\/owner$/);

  // 7. DB: 원래 매물은 '취소'로 남고, 같은 메뉴·시간·할인율·신규 고객 조건의 새 매물이 바로 게시중이며 원래 매물을 가리킨다
  expect(await slotStatusOf(slot.id), '취소된 매물은 기록으로 남는다').toBe('cancelled');
  expect(await relistedFrom(slot.id)).toEqual([
    {
      status: 'published',
      menuId: slot.menuId,
      startAt: slot.startAt,
      endAt: slot.endAt,
      discountRate: slot.discountRate,
      salePrice: slot.salePrice,
      newCustomerOnly: slot.newCustomerOnly,
    },
  ]);

  // 8. 같은 매물의 재등록 화면을 다시 열면 막힌다(같은 매물로 두 번 재등록하지 못한다, CANCEL-06)
  await page.goto(`/owner/slots/${slot.id}/relist`);
  await expect(page.getByText('재등록할 수 없어요')).toBeVisible();
  await expect(page.getByText('이미 재등록한 매물이에요')).toBeVisible();
  await expect(page.getByRole('button', { name: '예, 다시 올리기' })).toHaveCount(0);
});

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
 * 24시간 넘게 남은 시드 매물은 결제 테스트(payment.spec.ts)가 PC·폰에서 하나씩 써서 남겨 둔다(owner-fault-cancel.spec.ts와 같은 이유).
 * 재등록은 남은 시간과 상관없이 시작 전이면 되므로 24시간 아래 매물로도 같은 것을 본다
 */
async function ownerSlotToBook(): Promise<SlotToBook> {
  const [reservable, refundable] = await Promise.all([
    reservableSeedSlotIds(),
    refundableSeedSlotIds(),
  ]);
  const candidates = reservable.filter((id) => !refundable.includes(id));
  expect(candidates.length, '예약할 수 있고 24시간 아래로 남은 시드 매물').toBeGreaterThan(0);
  const rows = await withDb(
    (sql) => sql<SlotToBook[]>`
      select s.id, s.menu_id as "menuId", s.menu_name as "menuName", s.start_at as "startAt",
        s.end_at as "endAt", s.discount_rate as "discountRate", s.sale_price as "salePrice",
        s.new_customer_only as "newCustomerOnly"
      from slots s
      where s.id in ${sql(candidates)} and s.shop_id = (${ownerShopId(sql)})
      order by s.start_at desc
      limit 1`,
  );
  expect(rows, '원장님 A 샵의 예약할 수 있는 시드 매물').toHaveLength(1);
  return rows[0];
}

/** 손님이 결제해서 그 매물에 생긴 예약 id */
async function reservationOf(slotId: string): Promise<string> {
  const rows = await withDb(
    (sql) => sql<{ id: string }[]>`
      select id from reservations where slot_id = ${slotId} and status = 'confirmed'`,
  );
  expect(rows, '결제로 생긴 예약').toHaveLength(1);
  return rows[0].id;
}

/** 매물 상태 */
async function slotStatusOf(slotId: string): Promise<string | undefined> {
  const [row] = await withDb(
    (sql) => sql<{ status: string }[]>`select status from slots where id = ${slotId}`,
  );
  return row?.status;
}

/** 그 매물로 재등록한 새 매물(재등록 매물은 relisted_from_slot_id에 원래 매물을 적는다) */
async function relistedFrom(slotId: string) {
  const rows = await withDb(
    (sql) => sql<(Omit<SlotToBook, 'id' | 'menuName'> & { status: string })[]>`
      select status, menu_id as "menuId", start_at as "startAt", end_at as "endAt",
        discount_rate as "discountRate", sale_price as "salePrice",
        new_customer_only as "newCustomerOnly"
      from slots where relisted_from_slot_id = ${slotId}`,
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
