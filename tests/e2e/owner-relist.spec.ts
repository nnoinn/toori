import { expect, test } from '@playwright/test';
import type postgres from 'postgres';

import { useFakePaymentWindow } from './support/portone';
import { ownerShopId, releaseHoldsOf, signInAs, withDb } from './support/seed';

// 손님 취소 → 원장님 재등록 알림 → 알림에서 재등록(#23 원장님 E2E 8번 흐름, S-400·S-408, CANCEL-06).
// 재등록 안내는 손님이 직접 취소했을 때만 가서(원장님 사정 취소·합의 후 취소는 안 간다) 시드 예약은 쓰지 않는다.
// 테스트 안에서 원장님 A 샵에 매물을 하나 넣고(createOwnerSlot), 손님이 가짜 결제사로 결제하고 취소한다(payment.spec.ts와 같은 길).
// 손님은 B로 한다: 쿠폰이 없어서(C는 원장님 사정 취소 테스트에서 3,000원 쿠폰을 받는다) 결제가 쿠폰에 흔들리지 않는다.
// 취소한 예약은 방문이 아니라서 B의 아낀 금액·방문 건수(saved-amount.spec.ts)에 들어가지 않는다
const CUSTOMER = 'customer-b';
const OWNER = 'owner-a';
const OWNER_EMAIL = 'owner-a@seed.test';
const DISCOUNT_RATE = 30;
const MINUTE_MS = 60 * 1000;
const HOUR_MS = 60 * MINUTE_MS;
// 매물은 시작 48시간 전부터 게시한다(S-204)
const PUBLISH_BEFORE_MS = 48 * HOUR_MS;

/** shops.business_hours 한 줄(src/db/schema/shops.ts BusinessHours와 같은 모양, weekday 0=일) */
type BusinessHours = (
  { weekday: number; open: string; close: string } | { weekday: number; closed: true }
)[];

// 원장님 화면의 폰 배치는 사이클 5단계에서 만들어서, 그 전까지 PC에서만 본다(#592 3차 폰 크기 실행에서 건너뛴다)
test.skip(
  ({ isMobile }) => isMobile,
  '원장님 화면의 폰 배치는 사이클 5단계에서 만들어서, 그 전까지 PC에서만 본다',
);

/** 매일 24시간(여는 시각 = 닫는 시각, #332) */
const ALWAYS_OPEN: BusinessHours = [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({
  weekday,
  open: '00:00',
  close: '00:00',
}));

// 재등록도 새로 등록할 때처럼 영업시간을 본다. 원장님 A 샵은 월요일에 쉬어서, 시드 영업시간 그대로면 일요일 오전에는
// 게시할 수 있는 48시간 안에 빈 시각이 없다(12/27 #1124). 그래서 테스트하는 동안만 늘 열어 두고 끝나면 되돌린다
let seedHours: { shopId: string; hours: BusinessHours } | null = null;

test.beforeEach(async () => {
  seedHours = await withDb(async (sql) => {
    const [shop] = await sql<{ shopId: string; hours: BusinessHours }[]>`
      select id as "shopId", business_hours as hours from shops
      where id = (${ownerShopId(sql, OWNER_EMAIL)})`;
    await setHours(sql, shop.shopId, ALWAYS_OPEN);
    return shop;
  });
});

test.afterEach(async () => {
  const seed = seedHours;
  if (seed) await withDb((sql) => setHours(sql, seed.shopId, seed.hours));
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
  const slot = await createOwnerSlot();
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
  await expect(page.getByText('이미 다시 올렸어요')).toBeVisible();
  await expect(page.getByRole('button', { name: '예, 다시 올리기' })).toHaveCount(0);
});

/** 화면의 금액 표기(src/lib/format.ts formatWon과 같은 모양) */
function won(amount: number) {
  return `${amount.toLocaleString('ko-KR')}원`;
}

/**
 * 원장님 A 샵에 이 테스트만 쓰는 게시중 매물을 하나 넣는다(시드 메뉴 '여성 커트', 30% 할인).
 * 시드 매물은 결제 테스트가 쓰고 시작 시각도 돌리는 때마다 달라서 고르지 않는다(12/4 #23). 그 샵의 다른 매물·시간대와
 * 겹치지 않는 가장 이른 시각에 넣고, 48시간 안이라 바로 게시중이다
 */
async function createOwnerSlot(): Promise<SlotToBook> {
  return withDb(async (sql) => {
    const [shop] = await sql<{ id: string; ownerUserId: string }[]>`
      select s.id, o.user_id as "ownerUserId"
      from shops s
      join owners o on o.id = s.owner_id
      join auth.users u on u.id = o.user_id
      where u.email = ${OWNER_EMAIL}`;
    const [menu] = await sql<
      {
        id: string;
        serviceType: string;
        name: string;
        listPrice: number;
        durationMinutes: number;
      }[]
    >`
      select id, service_type as "serviceType", name, list_price as "listPrice",
        duration_minutes as "durationMinutes"
      from menus where shop_id = ${shop.id} and name = '여성 커트' and hidden_at is null`;
    expect(menu, '원장님 A 샵의 시드 메뉴 여성 커트').toBeDefined();

    for (const startAt of upcomingStarts(menu.durationMinutes, Date.now())) {
      const endAt = new Date(startAt.getTime() + menu.durationMinutes * MINUTE_MS);
      const [{ overlapping }] = await sql<{ overlapping: number }[]>`
        select (
          (select count(*) from slots
            where shop_id = ${shop.id} and start_at < ${endAt} and end_at > ${startAt})
          + (select count(*) from slot_windows
            where shop_id = ${shop.id} and start_at < ${endAt} and end_at > ${startAt})
        )::int as overlapping`;
      if (overlapping > 0) continue;

      const slot: SlotToBook = {
        id: crypto.randomUUID(),
        menuId: menu.id,
        menuName: menu.name,
        startAt,
        endAt,
        discountRate: DISCOUNT_RATE,
        // 할인가는 정가 × (1 − 할인율)을 그대로(원 미만 버림, S-203)
        salePrice: Math.floor((menu.listPrice * (100 - DISCOUNT_RATE)) / 100),
        newCustomerOnly: false,
      };
      await sql`
        insert into slots ${sql({
          id: slot.id,
          shop_id: shop.id,
          menu_id: menu.id,
          service_type: menu.serviceType,
          menu_name: menu.name,
          list_price: menu.listPrice,
          duration_minutes: menu.durationMinutes,
          discount_rate: slot.discountRate,
          sale_price: slot.salePrice,
          new_customer_only: slot.newCustomerOnly,
          start_at: startAt,
          end_at: endAt,
          publish_at: new Date(startAt.getTime() - PUBLISH_BEFORE_MS),
          status: 'published',
          created_by: shop.ownerUserId,
        })}`;
      return slot;
    }
    throw new Error('8~48시간 뒤에 원장님 A 샵의 빈 시각이 없어요');
  });
}

/**
 * 지금부터 8~48시간 뒤의 30분 단위 시작 시각(이른 순).
 * 8시간: 시드 고객이 예약할 수 있는 매물처럼 6시간 미만(환불 불가) 표시와 섞이지 않게. 48시간: 바로 게시중이 되게(S-204)
 */
function upcomingStarts(durationMinutes: number, now: number): Date[] {
  const step = 30 * MINUTE_MS;
  const first = Math.ceil((now + 8 * HOUR_MS) / step) * step;
  const last = now + 48 * HOUR_MS - durationMinutes * MINUTE_MS;
  return Array.from(
    { length: Math.floor((last - first) / step) + 1 },
    (_, index) => new Date(first + index * step),
  );
}

/** 샵의 영업시간을 바꾼다 */
async function setHours(sql: postgres.Sql, shopId: string, hours: BusinessHours) {
  await sql`update shops set business_hours = ${sql.json(hours)} where id = ${shopId}`;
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
