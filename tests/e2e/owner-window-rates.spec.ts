import { expect, type Locator, type Page, test } from '@playwright/test';

import { shortDate } from './support/dates';
import { ownerShopId, signInAs, withDb } from './support/seed';

// 두 사람(원장님과 매니저 등)이 같은 시간대의 할인율 수정 창을 같이 열어 둔 경우 (#1034 원-4, WINDOW-12·SLOT-19).
// 창은 바꾼 서비스만 보내서, 늦게 저장한 쪽이 먼저 바꾼 서비스의 할인율을 예전 값으로 되돌리지 않는다.
// 같은 서비스를 바꿨으면 늦은 쪽은 저장되지 않고, [새로 보기]를 누르고 다시 열면 먼저 바꾼 할인율이 보인다.
// 같은 계정의 창 두 개로 본다. 화면에서 다른 점이 없고, 저장하는 값은 창마다 따로다.
// 시간대는 DB로 넣는다: 원장님 A 샵, 열흘 뒤 새벽 6~9시(영업시간 밖이라 시드 매물·다른 테스트와 겹치지 않는다), 서비스 두 개. 끝나면 지운다
const OWNER = 'owner-a';
const OWNER_EMAIL = 'owner-a@seed.test';
const FROM = '06:00';
const TO = '09:00';
/** 처음 할인율과, 두 창에서 하나씩 바꿀 할인율 */
const BEFORE = 20;
const FIRST = 50;
const SECOND = 40;
const HOUR_MS = 60 * 60 * 1000;
const DATE_KEY = new Date(Date.now() + 9 * HOUR_MS + 10 * 24 * HOUR_MS).toISOString().slice(0, 10);

test.skip(
  ({ isMobile }) => isMobile,
  '원장님 화면의 폰 배치는 사이클 5단계에서 만들어서, 그 전까지 PC에서만 본다',
);

let windowId: string | null = null;

test.afterEach(async () => {
  const id = windowId;
  windowId = null;
  if (!id) return;
  await withDb(async (sql) => {
    await sql`delete from slot_window_menus where window_id = ${id}`;
    await sql`delete from slot_windows where id = ${id}`;
  });
});

test('두 창에서 같은 시간대의 서로 다른 서비스 할인율을 바꾸면 둘 다 남는다', async ({
  page,
  context,
  baseURL,
}) => {
  const [first, second] = await addWindow();
  await signInAs(context, OWNER, baseURL!);
  const other = await context.newPage();

  // 두 창을 모두 연 뒤에 차례로 저장한다
  const mine = await openRates(page);
  const theirs = await openRates(other);
  await choose(mine, first, FIRST);
  await choose(theirs, second, SECOND);

  await mine.getByRole('button', { name: '저장', exact: true }).click();
  await expect(mine).toBeHidden();
  await expect(row(page)).toContainText(`${first} ${FIRST}%`);
  await theirs.getByRole('button', { name: '저장', exact: true }).click();
  await expect(theirs).toBeHidden();

  // 늦게 저장한 쪽 화면에도 먼저 바꾼 할인율이 보인다
  await expect(row(other)).toContainText(`${first} ${FIRST}%`);
  await expect(row(other)).toContainText(`${second} ${SECOND}%`);
  expect(await ratesOf()).toEqual({ [first]: FIRST, [second]: SECOND });
});

test('두 창에서 같은 서비스의 할인율을 바꾸면 늦게 저장한 쪽은 저장되지 않고, 창을 다시 열면 먼저 바꾼 할인율이 보인다', async ({
  page,
  context,
  baseURL,
}) => {
  const [first, second] = await addWindow();
  await signInAs(context, OWNER, baseURL!);
  const other = await context.newPage();

  const mine = await openRates(page);
  const theirs = await openRates(other);
  await choose(mine, first, FIRST);
  // 늦은 쪽은 같은 서비스와 다른 서비스를 같이 바꾼다
  await choose(theirs, first, SECOND);
  await choose(theirs, second, SECOND);

  await mine.getByRole('button', { name: '저장', exact: true }).click();
  await expect(mine).toBeHidden();
  // [새로 보기]는 막혔을 때만 [취소] 자리에 나온다
  const cancel = theirs.getByRole('button', { name: '취소', exact: true });
  const reload = theirs.getByRole('button', { name: '새로 보기', exact: true });
  await expect(cancel).toBeVisible();
  await expect(reload).toHaveCount(0);
  await theirs.getByRole('button', { name: '저장', exact: true }).click();
  await expect(
    theirs.getByText('그사이 다른 사람이 바꿨어요. 새로 보고 다시 해 주세요'),
  ).toBeVisible();
  expect(await ratesOf(), '늦은 쪽은 하나도 저장되지 않는다').toEqual({
    [first]: FIRST,
    [second]: BEFORE,
  });

  // [새로 보기]를 누르면 창을 닫고 대시보드를 다시 읽어서, 다시 연 창에 먼저 바꾼 할인율이 골라져 있다
  await expect(cancel).toHaveCount(0);
  await reload.click();
  await expect(theirs).toBeHidden();
  await expect(row(other)).toContainText(`${first} ${FIRST}%`);
  const again = await openDialog(other);
  await expect(chip(again, first, FIRST)).toBeChecked();
  await choose(again, second, SECOND);
  await again.getByRole('button', { name: '저장', exact: true }).click();
  await expect(again).toBeHidden();
  expect(await ratesOf()).toEqual({ [first]: FIRST, [second]: SECOND });
});

/** 대시보드 [예정] 탭에서 그 시간대의 [수정] 창을 연다 */
async function openRates(page: Page) {
  await page.goto('/owner');
  await page.getByRole('tab', { name: /^예정 \d+$/ }).click();
  return openDialog(page);
}

async function openDialog(page: Page) {
  await row(page).getByRole('button', { name: '수정', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: '시간대 매물 할인율 수정' });
  await expect(dialog).toBeVisible();
  return dialog;
}

/** 창에서 그 서비스의 할인율 칩 */
function chip(dialog: Locator, menu: string, rate: number) {
  return dialog
    .getByRole('radiogroup', { name: `${menu} 할인율`, exact: true })
    .getByRole('radio', { name: `${rate}%`, exact: true });
}

async function choose(dialog: Locator, menu: string, rate: number) {
  await chip(dialog, menu, rate).click();
  await expect(chip(dialog, menu, rate)).toBeChecked();
}

function row(page: Page) {
  return page
    .getByRole('listitem')
    .filter({ hasText: '시간대 매물' })
    .filter({ hasText: `${shortDate(DATE_KEY)} ${FROM}` });
}

/** 원장님 A 샵의 메뉴 두 개로 시간대를 넣고, 서비스 이름 둘을 돌려준다 */
async function addWindow(): Promise<[string, string]> {
  return withDb(async (sql) => {
    const shopMenus = await sql<
      {
        id: string;
        shopId: string;
        ownerUserId: string;
        serviceType: string;
        name: string;
        listPrice: number;
        durationMinutes: number;
      }[]
    >`
      select m.id, m.shop_id as "shopId", o.user_id as "ownerUserId", m.service_type as "serviceType", m.name,
        m.list_price as "listPrice", m.duration_minutes as "durationMinutes"
      from menus m
      join shops sh on sh.id = m.shop_id
      join owners o on o.id = sh.owner_id
      where m.shop_id = (${ownerShopId(sql, OWNER_EMAIL)}) and m.hidden_at is null
      order by m.sort_order, m.id
      limit 2`;
    expect(shopMenus, '원장님 A 샵의 메뉴 두 개').toHaveLength(2);
    const [{ shopId, ownerUserId }] = shopMenus;
    const startAt = new Date(`${DATE_KEY}T${FROM}:00+09:00`);
    const [created] = await sql<{ id: string }[]>`
      insert into slot_windows (shop_id, start_at, end_at, publish_at, status, new_customer_only, created_by)
      values (${shopId}, ${startAt}, ${new Date(`${DATE_KEY}T${TO}:00+09:00`)},
        ${new Date(startAt.getTime() - 48 * HOUR_MS)}, 'scheduled', false, ${ownerUserId})
      returning id`;
    windowId = created.id;
    for (const menu of shopMenus) {
      await sql`
        insert into slot_window_menus
          (window_id, menu_id, service_type, menu_name, list_price, duration_minutes, discount_rate, sale_price)
        values (${created.id}, ${menu.id}, ${menu.serviceType}, ${menu.name}, ${menu.listPrice},
          ${menu.durationMinutes}, ${BEFORE}, ${Math.floor((menu.listPrice * (100 - BEFORE)) / 100)})`;
    }
    return [shopMenus[0].name, shopMenus[1].name];
  });
}

/** 저장된 서비스별 할인율 */
async function ratesOf(): Promise<Record<string, number>> {
  const rows = await withDb(
    (sql) => sql<{ name: string; rate: number }[]>`
      select menu_name as name, discount_rate as rate from slot_window_menus where window_id = ${windowId}`,
  );
  return Object.fromEntries(rows.map(({ name, rate }) => [name, rate]));
}
