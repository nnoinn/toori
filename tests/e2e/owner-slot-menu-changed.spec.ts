import { type BrowserContext, expect, type Page, test } from '@playwright/test';

import { tutorialMemoryKey } from '@/app/owner/(console)/tutorial/tutorial-memory';

import { dateLabel, firstOpenDateKey } from './support/dates';
import { ownerShopId, signInAs, withDb } from './support/seed';

// 매물을 올리거나 고치는 화면을 연 사이 메뉴의 정가·옵션이 바뀌면 한 번 멈춰서 지금 금액을 보여 주고,
// 한 번 더 누르면 그 금액으로 저장한다(#1034 105번·원-8, SLOT-20). 한 시술 등록·수정, 재등록, 시간대 등록을 차례로 본다.
// 매물이 없는 시드 원장님 L(샘플 헤어 정왕, scripts/seed-data.mjs)에 이 테스트만 쓰는 메뉴를 넣고, 화면을 연 뒤 DB에서 정가를 바꾼다.
// 튜토리얼 E2E는 샵 L에 메뉴가 커트 하나뿐이고 매물이 없어야 해서, 넣은 것은 끝나면 모두 지운다.
// 정가를 바꾸면 DB가 정가 변경 기록(menu_price_changes)을 남겨서 그것도 같이 지운다
const OWNER = 'owner-l';
const OWNER_EMAIL = 'owner-l@seed.test';
const MENU = '정가 확인 커트';
const PRICE = 30_000;
const NEW_PRICE = 32_000;
const LAST_PRICE = 35_000;
const RATE = 30;
const LENGTH = [{ id: 'length', name: '기장 추가', amount: 10_000 }];
const PRESS_AGAIN = '확인하고 한 번 더 눌러 주세요';

// 원장님 화면의 폰 배치는 사이클 5단계에서 만들어서, 그 전까지 PC에서만 본다(#592 3차 폰 크기 실행에서 건너뛴다)
test.skip(
  ({ isMobile }) => isMobile,
  '원장님 화면의 폰 배치는 사이클 5단계에서 만들어서, 그 전까지 PC에서만 본다',
);

test.beforeEach(cleanUp);
test.afterEach(cleanUp);

test('매물 등록과 수정 화면을 연 사이 메뉴의 정가·옵션이 바뀌면 한 번 멈춰서 지금 금액을 보여 주고, 한 번 더 누르면 그 금액으로 저장한다', async ({
  page,
  context,
  baseURL,
}) => {
  const menu = await openAsOwner(context, baseURL!);
  const dateKey = firstOpenDateKey(4);

  // 1. 등록: ③ 할인율까지 고른 뒤 다른 곳에서 정가와 옵션이 바뀐다
  await page.goto('/owner/slots/new');
  await page
    .locator('[data-slot=card]')
    .filter({ hasText: '① 어떤 서비스를 올릴까요?' })
    .getByRole('button', { name: new RegExp(MENU) })
    .click();
  await next(page);
  await page
    .getByRole('group', { name: '날짜' })
    .getByRole('button', { name: dateLabel(dateKey), exact: true })
    .click();
  await page
    .getByRole('region', { name: '시작 시각' })
    .getByRole('button', { name: '11:00', exact: true })
    .click();
  await next(page);
  await chooseRate(page, '할인율', RATE);
  await expect(page.getByText(`정가 ${won(PRICE)}`).first()).toBeVisible();
  await changeMenu(menu.id, NEW_PRICE, LENGTH);

  const register = page.getByRole('button', { name: '등록하기', exact: true });
  await register.click();
  await expect(
    page.getByText(
      `그사이 ${MENU}의 정가가 ${won(PRICE)}에서 ${won(NEW_PRICE)}으로, 옵션이 바뀌었어요. ${PRESS_AGAIN}`,
    ),
  ).toBeVisible();
  await expect(page.getByText(`정가 ${won(NEW_PRICE)}`).first()).toBeVisible();
  await expect(page.getByRole('region', { name: '손님이 고를 수 있는 옵션' })).toContainText(
    '기장 추가',
  );
  expect(await slotsOf(menu.id), '아직 올라가지 않는다').toEqual([]);

  await register.click();
  await expect(page.getByText('매물을 올렸어요')).toBeVisible();
  const [created, ...others] = await slotsOf(menu.id);
  expect(others).toEqual([]);
  expect(created).toMatchObject({
    listPrice: NEW_PRICE,
    salePrice: salePriceOf(NEW_PRICE, RATE),
    options: LENGTH,
  });

  // 2. 수정: 그 매물의 수정 화면을 연 사이 정가가 또 바뀐다. 멈춘 뒤에도 고른 할인율(40%)은 그대로다
  await page.goto(`/owner/slots/${created.id}/edit`);
  await chooseRate(page, '할인율', 40);
  await changeMenu(menu.id, LAST_PRICE, LENGTH);
  const save = page.getByRole('button', { name: '저장하기', exact: true });
  await save.click();
  await expect(page.getByText(priceChanged(NEW_PRICE, LAST_PRICE))).toBeVisible();
  await expect(page.getByText(`정가 ${won(LAST_PRICE)}`).first()).toBeVisible();
  expect(await slotsOf(menu.id), '아직 고쳐지지 않는다').toEqual([created]);

  await save.click();
  await expect(page.getByText('매물을 고쳤어요')).toBeVisible();
  expect(await slotsOf(menu.id)).toEqual([
    { ...created, listPrice: LAST_PRICE, salePrice: salePriceOf(LAST_PRICE, 40) },
  ]);
});

test('재등록 화면을 연 사이 메뉴의 정가가 바뀌면 한 번 멈춰서 지금 금액을 보여 주고, 한 번 더 누르면 그 금액으로 올라간다', async ({
  page,
  context,
  baseURL,
}) => {
  const menu = await openAsOwner(context, baseURL!);
  const original = await insertCancelledSlot(menu);

  await page.goto(`/owner/slots/${original}/relist`);
  await expect(page.getByText('예약이 취소됐어요. 같은 매물을 다시 올릴까요?')).toBeVisible();
  await expect(page.getByText(won(salePriceOf(PRICE, RATE))).first()).toBeVisible();
  await changeMenu(menu.id, NEW_PRICE, []);

  const relist = page.getByRole('button', { name: '예, 다시 올리기', exact: true });
  await relist.click();
  await expect(page.getByText(priceChanged(PRICE, NEW_PRICE))).toBeVisible();
  await expect(page.getByText(won(salePriceOf(NEW_PRICE, RATE))).first()).toBeVisible();
  expect(await slotsOf(menu.id), '원래 매물뿐이다').toHaveLength(1);

  await relist.click();
  await expect(page).toHaveURL(/\/owner$/);
  const relisted = (await slotsOf(menu.id)).filter((slot) => slot.id !== original);
  expect(relisted).toEqual([
    expect.objectContaining({ listPrice: NEW_PRICE, salePrice: salePriceOf(NEW_PRICE, RATE) }),
  ]);
});

test('시간대 매물 등록 화면을 연 사이 고른 서비스의 정가가 바뀌면 한 번 멈춰서 지금 금액을 보여 주고, 한 번 더 누르면 그 금액으로 올라간다', async ({
  page,
  context,
  baseURL,
}) => {
  const menu = await openAsOwner(context, baseURL!);

  await page.goto('/owner/slots/new');
  await page.getByRole('tab', { name: /^시간대 매물/ }).click();
  await page
    .getByRole('group', { name: '날짜' })
    .getByRole('button', { name: dateLabel(firstOpenDateKey(4)), exact: true })
    .click();
  const timetable = page.getByRole('group', { name: '시간표' });
  await timetable.getByRole('button', { name: '11:00~11:30', exact: true }).focus();
  await page.keyboard.press('Space');
  await timetable.getByRole('button', { name: '12:30~13:00', exact: true }).focus();
  await page.keyboard.press('Shift+Space');
  await expect(page.getByText('고른 시간:')).toContainText('11:00~13:00');
  await next(page);
  await page
    .locator('[data-slot=card]')
    .filter({ hasText: '② 어떤 서비스를 올릴까요?' })
    .getByRole('button', { name: new RegExp(MENU) })
    .click();
  await next(page);
  await chooseRate(page, '전체 할인율', RATE);
  await next(page);
  // 확인 칸 안에서만 금액을 본다. 샵 L의 원래 메뉴 커트의 정가도 21,000원이라, 숨은 ② 서비스 목록의 글자와 헷갈린다
  const confirm = page.locator('[data-slot=card]').filter({ hasText: '④ 이대로 올릴까요?' });
  await expect(confirm.getByText(won(salePriceOf(PRICE, RATE))).first()).toBeVisible();
  await changeMenu(menu.id, NEW_PRICE, []);

  const register = page.getByRole('button', { name: '등록하기', exact: true });
  await register.click();
  await expect(page.getByText(priceChanged(PRICE, NEW_PRICE))).toBeVisible();
  await expect(confirm.getByText(won(salePriceOf(NEW_PRICE, RATE))).first()).toBeVisible();
  expect(await windowPricesOf(menu.id), '아직 올라가지 않는다').toEqual([]);

  await register.click();
  await expect(page.getByText('시간대 1개를 올렸어요')).toBeVisible();
  expect(await windowPricesOf(menu.id)).toEqual([
    { listPrice: NEW_PRICE, salePrice: salePriceOf(NEW_PRICE, RATE) },
  ]);
});

const next = (page: Page) => page.getByRole('button', { name: '다음', exact: true }).click();

const chooseRate = (page: Page, group: string, rate: number) =>
  page
    .getByRole('radiogroup', { name: group, exact: true })
    .getByRole('radio', { name: `${rate}%`, exact: true })
    .click();

/** 화면의 금액 모양. 예: 17,500원 */
const won = (amount: number) => `${amount.toLocaleString('ko-KR')}원`;

/** 할인가: 정가 × (1 − 할인율)을 그대로(원 미만 버림, S-203) */
const salePriceOf = (listPrice: number, rate: number) =>
  Math.floor((listPrice * (100 - rate)) / 100);

const priceChanged = (from: number, to: number) =>
  `그사이 ${MENU}의 정가가 ${won(from)}에서 ${won(to)}으로 바뀌었어요. ${PRESS_AGAIN}`;

type TestMenu = { id: string; shopId: string };

/** 샵 L에 메뉴를 넣고 원장님 L로 들어온다. 화면별 말풍선(S-412)은 [다음]이 겹치지 않게 이미 본 것으로 둔다 */
async function openAsOwner(context: BrowserContext, baseURL: string): Promise<TestMenu> {
  const menu = await withDb(async (sql) => {
    const [row] = await sql<TestMenu[]>`
      insert into menus (shop_id, service_type, name, list_price, duration_minutes, sort_order)
      values ((${ownerShopId(sql, OWNER_EMAIL)}), 'cut', ${MENU}, ${PRICE}, 60, 90)
      returning id, shop_id as "shopId"`;
    return row;
  });
  await context.addInitScript(
    ({ key, value }) => {
      try {
        localStorage.setItem(key, value);
      } catch {
        // 저장소를 못 쓰면 말풍선이 뜬 채로 둔다
      }
    },
    {
      key: tutorialMemoryKey(menu.shopId),
      value: JSON.stringify({ checklistHidden: false, seenTours: ['slot_single', 'slot_window'] }),
    },
  );
  await signInAs(context, OWNER, baseURL);
  return menu;
}

/** 다른 곳에서 메뉴를 고친 것처럼 DB의 정가와 옵션을 바꾼다 */
async function changeMenu(menuId: string, listPrice: number, options: typeof LENGTH) {
  await withDb(
    (sql) => sql`
      update menus set list_price = ${listPrice}, extra_options = ${sql.json(options)}
      where id = ${menuId}`,
  );
}

/** 4일 뒤부터 첫 영업일 11시의 취소된 매물. 재등록 화면은 메뉴의 지금 값으로 가격을 보여 준다 */
async function insertCancelledSlot(menu: TestMenu): Promise<string> {
  const startAt = new Date(`${firstOpenDateKey(4)}T11:00:00+09:00`);
  const hoursFromStart = (hours: number) => new Date(startAt.getTime() + hours * 60 * 60 * 1000);
  const id = crypto.randomUUID();
  await withDb(async (sql) => {
    const [owner] = await sql<{ userId: string }[]>`
      select o.user_id as "userId" from shops s
      join owners o on o.id = s.owner_id
      where s.id = ${menu.shopId}`;
    await sql`
      insert into slots ${sql({
        id,
        shop_id: menu.shopId,
        menu_id: menu.id,
        service_type: 'cut',
        menu_name: MENU,
        list_price: PRICE,
        duration_minutes: 60,
        discount_rate: RATE,
        sale_price: salePriceOf(PRICE, RATE),
        new_customer_only: false,
        start_at: startAt,
        end_at: hoursFromStart(1),
        publish_at: hoursFromStart(-48),
        status: 'cancelled',
        created_by: owner.userId,
      })}`;
  });
  return id;
}

/** 그 메뉴로 올린 한 시술 매물(올린 순서) */
async function slotsOf(menuId: string) {
  const rows = await withDb(
    (sql) => sql<{ id: string; listPrice: number; salePrice: number; options: unknown }[]>`
      select id, list_price as "listPrice", sale_price as "salePrice", extra_options as options
      from slots where menu_id = ${menuId} order by created_at`,
  );
  return [...rows];
}

/** 그 메뉴가 든 시간대의 정가와 할인가 */
async function windowPricesOf(menuId: string) {
  const rows = await withDb(
    (sql) => sql<{ listPrice: number; salePrice: number }[]>`
      select list_price as "listPrice", sale_price as "salePrice"
      from slot_window_menus where menu_id = ${menuId}`,
  );
  return [...rows];
}

/** 이 테스트의 메뉴와 그 메뉴로 올린 매물·시간대·정가 변경 기록을 지운다. 시간대에는 이 메뉴만 담는다 */
async function cleanUp() {
  await withDb(async (sql) => {
    const menuIds = () => sql`
      select id from menus where shop_id = (${ownerShopId(sql, OWNER_EMAIL)}) and name = ${MENU}`;
    await sql`delete from slots where menu_id in (${menuIds()})`;
    const windows = await sql<{ id: string }[]>`
      delete from slot_window_menus where menu_id in (${menuIds()}) returning window_id as id`;
    const windowIds = windows.map((window) => window.id);
    if (windowIds.length > 0) await sql`delete from slot_windows where id in ${sql(windowIds)}`;
    await sql`delete from menu_price_changes where menu_id in (${menuIds()})`;
    await sql`delete from menus where id in (${menuIds()})`;
  });
}
