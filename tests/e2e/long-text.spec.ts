import { expect, type Page, test } from '@playwright/test';

import { MENU_LIMITS } from '@/app/owner/(console)/settings/menu/menu';
import { SHOP_PROFILE_LIMITS } from '@/app/owner/(console)/settings/shop/shop-profile';
import { OWNER_FIELD_LIMITS } from '@/app/owner/business-fields';
import { BOOKING_EVENTS, bookingAlertKey } from '@/server/notifications/booking-alert-keys';
import {
  EXTRA_OPTION_AMOUNT_MAX,
  EXTRA_OPTION_GROUP_MAX,
  EXTRA_OPTION_NAME_MAX,
} from '@/server/policy';

import { useFakePaymentWindow } from './support/portone';
import {
  insertOwnSlots,
  ownerShopId,
  releaseHoldsOf,
  removeOwnSlots,
  signInAs,
  withDb,
} from './support/seed';

// 원장님이 적을 수 있는 가장 긴 글(띄어쓰기 없음)이 든 매물 상세·시간대 상세·샵 프로필(손 점검 18번, SHOW-36, #1012).
// 글자 칸은 그냥 두면 가장 긴 낱말만큼 넓어지고, 흰 칸은 넘친 부분을 잘라 낸다. 그래서 메뉴 이름·주소·상호의 끝이 안 보였고,
// 시간대 상세는 옵션 금액과 걸리는 시간, [팔로우]까지 밀려나 안 보였다.
// 예약 확인·결제 결과도 같은 글로 본다(#1012 가22, #1123 리뷰). 긴 주소와 옵션 칸, 샵 이름이 든 동의 줄이 칸보다 넓어졌었다.
// 디자이너 E2E와 같은 상록구 시드 샵 K(샘플 헤어 월피)에 매물과 시간대를 넣고 샵 글을 바꿔 본 뒤, 끝나면 되돌린다
const OWNER_EMAIL = 'owner-k@seed.test';
// 예약 확인·결제 결과를 보려고 결제하는 손님. 결제한 예약은 끝나면 지운다
const CUSTOMER = 'customer-b';
const HOUR = 60 * 60 * 1000;

const longText = (length: number) =>
  `E2E긴글${'가나다라마바사아자차카타파하'.repeat(80)}`.slice(0, length);
const MENU_NAME = longText(MENU_LIMITS.name);
const MENU_DESCRIPTION = longText(MENU_LIMITS.description);
const OPTIONS = [1, 2].map((number) => ({
  id: `5e120001-0000-4000-8000-00000000000${number}`,
  name: `${number}${longText(EXTRA_OPTION_NAME_MAX - 1)}`,
  amount: EXTRA_OPTION_AMOUNT_MAX,
  group: longText(EXTRA_OPTION_GROUP_MAX),
}));

type ShopTexts = {
  name: string;
  description: string | null;
  road_address: string;
  address_detail: string | null;
  business_name: string;
  representative_name: string;
};
const LONG_SHOP: ShopTexts = {
  name: longText(SHOP_PROFILE_LIMITS.name),
  description: longText(SHOP_PROFILE_LIMITS.description),
  road_address: longText(SHOP_PROFILE_LIMITS.roadAddress),
  address_detail: longText(SHOP_PROFILE_LIMITS.addressDetail),
  business_name: longText(OWNER_FIELD_LIMITS.businessName),
  representative_name: longText(OWNER_FIELD_LIMITS.personName),
};
/** 바꾸기 전 샵 글. 테스트가 끝나면(실패해도) 이 값으로 되돌린다 */
let shopBefore: ShopTexts | null = null;

test.afterEach(async () => {
  await releaseHoldsOf(CUSTOMER);
  await removeBookings();
  await removeOwnSlots([MENU_NAME]);
  await withDb(async (sql) => {
    const windows = await sql<{ id: string }[]>`
      delete from slot_window_menus where menu_name = ${MENU_NAME} returning window_id as id`;
    for (const { id } of windows) await sql`delete from slot_windows where id = ${id}`;
    if (shopBefore) {
      await sql`update shops set ${sql(shopBefore)} where id = (${ownerShopId(sql, OWNER_EMAIL)})`;
      shopBefore = null;
    }
  });
});

test('적을 수 있는 가장 긴 이름·주소·설명이 들어도 매물 상세·시간대 상세·샵 프로필에서 칸 밖으로 나가 잘리는 글이 없다', async ({
  page,
}) => {
  // 매물 둘(서로의 '이 샵의 다른 매물'과 샵 프로필 '지금 매물' 줄까지 본다)과 시간대 하나
  const [slotId] = await insertOwnSlots(OWNER_EMAIL, [{ name: MENU_NAME }, { name: MENU_NAME }]);
  const { shopId, createdBy } = await fillLongTexts();
  const windowId = await insertLongWindow(shopId, createdBy);

  await page.goto(`/slots/${slotId}`);
  await expect(page.getByRole('region', { name: '시술 정보' })).toContainText(MENU_NAME);
  await expect(page.getByRole('region', { name: '이 샵의 다른 매물' })).toContainText(MENU_NAME);
  expect.soft(await cutCards(page), '매물 상세').toEqual([]);

  await page.goto(`/windows/${windowId}`);
  // 고른 서비스 칸의 옵션 금액까지 보이는 채로 본다
  const picker = page.getByRole('region', { name: '서비스와 시작 시각 고르기' });
  await expect(picker).toContainText(OPTIONS[1].name);
  expect.soft(await cutCards(page), '시간대 상세').toEqual([]);

  await page.goto(`/shops/${shopId}`);
  await expect(page.getByRole('region', { name: '지금 매물' })).toContainText(MENU_NAME);
  expect.soft(await cutCards(page), '샵 프로필').toEqual([]);
});

test('적을 수 있는 가장 긴 샵 이름·주소·옵션 이름이 들어도 예약 확인과 결제 결과에서 칸 밖으로 나가는 글이 없다', async ({
  page,
  context,
  baseURL,
  isMobile,
}) => {
  await signInAs(context, CUSTOMER, baseURL!);
  await useFakePaymentWindow(page, { mobile: isMobile, outcome: () => 'paid' });
  const [slotId] = await insertOwnSlots(OWNER_EMAIL, [{ name: MENU_NAME }]);
  await fillLongTexts();

  // 예약 확인: 옵션 하나를 골라 결제 금액 아래 고른 옵션 줄까지 보이는 채로 본다
  await page.goto(`/slots/${slotId}`);
  await page.getByRole('button', { name: '예약하기', exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`/checkout/${slotId}$`));
  const picker = page.getByRole('region', { name: '추가 요금 옵션 고르기' });
  await picker.getByRole('radio', { name: OPTIONS[0].name }).check();
  await expect(page.getByLabel('결제 금액', { exact: true })).toContainText(OPTIONS[0].name);
  expect.soft(await overflowingBoxes(page), '예약 확인').toEqual([]);
  // 예약자 정보 [보기]를 펴면 받는 곳(샵 이름)이 표에 들어간다
  const bookerInfo = page.getByRole('button', { name: '보기', exact: true });
  await bookerInfo.click();
  await expect(bookerInfo).toHaveAttribute('aria-expanded', 'true');
  expect.soft(await overflowingBoxes(page), '예약 확인 [보기]').toEqual([]);

  // 결제 결과: 결제하면 예약 내용과 샵 위치를 불러온다
  await page
    .getByRole('checkbox', { name: /^\(필수\) 예약자 정보를 .+에 제공하는 데 동의해요$/ })
    .check();
  await page
    .getByRole('checkbox', { name: '(필수) 환불 규정과 추가 요금 옵션 안내를 확인했고 동의해요' })
    .check();
  await page.getByRole('button', { name: /결제하기$/ }).click();
  await expect(page.getByRole('heading', { name: '예약이 확정됐어요' })).toBeVisible();
  await expect(page.getByRole('region', { name: '샵 위치' })).toContainText(LONG_SHOP.road_address);
  expect.soft(await overflowingBoxes(page), '결제 결과').toEqual([]);
});

/**
 * 접힌 칸(환불 규정·판매자 정보)을 모두 펴고, 보이는 흰 칸 중 안의 글이 칸보다 넓은 것을 찾는다.
 * 흰 칸이 넘친 부분을 잘라 내서, 화면이 옆으로 밀리는지로는 알 수 없다
 */
async function cutCards(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    for (const details of document.querySelectorAll('details')) details.open = true;
    return [...document.querySelectorAll('[data-slot="card"]')]
      .filter((card) => card.getClientRects().length > 0 && card.scrollWidth > card.clientWidth + 1)
      .map((card) => {
        const name =
          card.getAttribute('aria-label') ??
          card.querySelector('h2, summary')?.textContent ??
          '이름 없는 칸';
        return `${name}: 글 ${card.scrollWidth}px > 칸 ${card.clientWidth}px`;
      });
  });
}

/**
 * 예약 확인·결제 결과는 흰 칸 부품 대신 테두리 칸을 쓰고, PC에서는 화면을 가운데 흰 카드(넘친 부분을 잘라 낸다)에 담는다.
 * 테두리나 바탕색이 있는 칸 중 안의 글이 칸보다 넓은 것과, 화면이 옆으로 밀리는지(폰)를 찾는다.
 * …으로 줄인 글과 옆으로 넘기는 칸은 일부러 넓은 것이라 뺀다
 */
async function overflowingBoxes(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const root = document.documentElement;
    const problems =
      root.scrollWidth > root.clientWidth + 1
        ? [`화면: 글 ${root.scrollWidth}px > 화면 ${root.clientWidth}px`]
        : [];
    for (const box of document.body.querySelectorAll<HTMLElement>('*')) {
      if (box.clientWidth < 2 || box.scrollWidth <= box.clientWidth + 1) continue;
      const style = getComputedStyle(box);
      const drawn =
        parseFloat(style.borderLeftWidth) > 0 ||
        parseFloat(style.borderRightWidth) > 0 ||
        style.backgroundColor !== 'rgba(0, 0, 0, 0)';
      const meant = style.textOverflow === 'ellipsis' || /auto|scroll/.test(style.overflowX);
      if (!drawn || meant) continue;
      const name =
        box.getAttribute('aria-label') ??
        box.querySelector('h1, h2, legend')?.textContent ??
        '이름 없는 칸';
      problems.push(`${name.slice(0, 20)}: 글 ${box.scrollWidth}px > 칸 ${box.clientWidth}px`);
    }
    return problems;
  });
}

/** 넣어 둔 매물의 설명·옵션과 샵 글을 가장 길게 채운다 */
async function fillLongTexts(): Promise<{ shopId: string; createdBy: string }> {
  return withDb(async (sql) => {
    const [shop] = await sql<(ShopTexts & { id: string; owner_user_id: string })[]>`
      select sh.id, o.user_id as owner_user_id, sh.name, sh.description, sh.road_address,
        sh.address_detail, sh.business_name, sh.representative_name
      from shops sh join owners o on o.id = sh.owner_id
      where sh.id = (${ownerShopId(sql, OWNER_EMAIL)})`;
    const { id: shopId, owner_user_id: createdBy, ...texts } = shop;
    shopBefore = texts;
    await sql`update shops set ${sql(LONG_SHOP)} where id = ${shopId}`;
    await sql`
      update slots set menu_description = ${MENU_DESCRIPTION}, extra_options = ${sql.json(OPTIONS)}
      where menu_name = ${MENU_NAME}`;
    return { shopId, createdBy };
  });
}

/** 같은 글이 든 시간대를 그 샵에 하나 넣는다 */
async function insertLongWindow(shopId: string, createdBy: string): Promise<string> {
  return withDb(async (sql) => {
    const [menu] = await sql<{ id: string; service_type: string }[]>`
      select id, service_type from menus
      where shop_id = ${shopId} and hidden_at is null order by sort_order limit 1`;
    const windowId = crypto.randomUUID();
    const startAt = new Date(Math.ceil((Date.now() + 5 * HOUR) / HOUR) * HOUR);
    await sql`
      insert into slot_windows (id, shop_id, start_at, end_at, publish_at, status, created_by)
      values (${windowId}, ${shopId}, ${startAt}, ${new Date(startAt.getTime() + 3 * HOUR)},
        ${new Date(Date.now() - HOUR)}, 'published', ${createdBy})`;
    await sql`
      insert into slot_window_menus (window_id, menu_id, service_type, menu_name, menu_description,
        list_price, duration_minutes, discount_rate, sale_price, extra_options)
      values (${windowId}, ${menu.id}, ${menu.service_type}, ${MENU_NAME}, ${MENU_DESCRIPTION},
        9000000, 60, 10, 8100000, ${sql.json(OPTIONS)})`;
    return windowId;
  });
}

/**
 * 결제 결과를 보려고 결제한 예약을 지운다. 매물을 가리키는 것을 예약(과 그 알림), 쓴 쿠폰, 주문, 홀딩 기록 차례로 지워야
 * 매물을 지울 수 있다. 손님 B를 쓰는 다른 테스트(내 예약·쿠폰·알림)에도 이 예약이 남지 않는다
 */
async function removeBookings() {
  await withDb(async (sql) => {
    const longSlots = () => sql`select id from slots where menu_name = ${MENU_NAME}`;
    const reservations = await sql<{ id: string }[]>`
      delete from reservations where slot_id in (${longSlots()}) returning id`;
    const keys = reservations.flatMap(({ id }) =>
      (['customer', 'owner'] as const).map((to) =>
        bookingAlertKey(BOOKING_EVENTS.confirmed, to, id),
      ),
    );
    if (keys.length > 0) await sql`delete from notifications where dedupe_key in ${sql(keys)}`;
    await sql`
      update coupons set used_order_id = null, used_at = null
      where used_order_id in (select id from orders where slot_id in (${longSlots()}))`;
    await sql`delete from orders where slot_id in (${longSlots()})`;
    await sql`delete from slot_hold_logs where slot_id in (${longSlots()})`;
  });
}
