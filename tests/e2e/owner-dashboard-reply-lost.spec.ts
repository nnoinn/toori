import { expect, type Page, test } from '@playwright/test';

import { shortDate } from './support/dates';
import { ownerShopId, signInAs, withDb } from './support/seed';

// 대시보드의 마감·할인율 수정 창에서 연결이 끊긴 경우(ERR-05, S-206). 창과 고른 값은 그대로 두고 다시 누르라고 안내하고,
// 서버에서는 끝났는데 답만 끊겼으면 대시보드를 새로 읽어 창을 닫는다.
// 매물과 시간대는 DB로 넣는다: 원장님 A 샵, 11일 뒤 새벽(영업시간 밖이라 시드 매물·다른 테스트와 겹치지 않는다). 끝나면 지운다
const OWNER = 'owner-a';
const OWNER_EMAIL = 'owner-a@seed.test';
const SLOT_TIME = '02:00';
const WINDOW_FROM = '04:00';
const WINDOW_TO = '07:00';
const BEFORE = 20;
const AFTER = 40;
const LOST = '결과를 받지 못했어요. 연결을 확인하고 다시 눌러 주세요';
const HOUR_MS = 60 * 60 * 1000;
const DATE_KEY = new Date(Date.now() + 9 * HOUR_MS + 11 * 24 * HOUR_MS).toISOString().slice(0, 10);
const at = (time: string) => new Date(`${DATE_KEY}T${time}:00+09:00`);

test.skip(
  ({ isMobile }) => isMobile,
  '원장님 화면의 폰 배치는 사이클 5단계에서 만들어서, 그 전까지 PC에서만 본다',
);

test.afterEach(async () => {
  await withDb(async (sql) => {
    const shop = () => sql`${ownerShopId(sql, OWNER_EMAIL)}`;
    await sql`delete from slots where shop_id = (${shop()}) and start_at = ${at(SLOT_TIME)}`;
    const mine = () =>
      sql`select id from slot_windows where shop_id = (${shop()}) and start_at = ${at(WINDOW_FROM)}`;
    await sql`delete from slot_window_menus where window_id in (${mine()})`;
    await sql`delete from slot_windows where id in (${mine()})`;
  });
});

test('매물을 마감하다 연결이 끊기면 고른 사유를 두고 안내하고, 마감됐는데 답만 끊겼으면 창을 닫고 마감으로 보여 준다', async ({
  page,
  context,
  baseURL,
}) => {
  await addSlot();
  await signInAs(context, OWNER, baseURL!);
  await openUpcoming(page);
  const row = rowAt(page, SLOT_TIME);
  await row.getByRole('button', { name: '마감', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: '매물을 마감할까요?' });
  const close = dialog.getByRole('button', { name: '마감하기', exact: true });
  await dialog.getByText('잘못 올림', { exact: true }).click();

  // 1. 연결이 끊긴 채: 창과 고른 사유는 그대로다. 다시 연결돼 대시보드를 새로 읽어도 마감되지 않았으니 창이 남는다
  await context.setOffline(true);
  await close.click();
  await expect(dialog.getByRole('alert')).toHaveText(LOST);
  await expect(dialog.getByRole('radio', { name: '잘못 올림' })).toBeChecked();
  const reread = page.waitForResponse((response) => response.request().method() === 'GET');
  await context.setOffline(false);
  await reread;
  await expect(close).toBeEnabled();
  expect(await slotStatus()).toEqual({ status: 'scheduled', closeReason: null });

  // 2. 답만 끊긴 때: 다시 누르지 않아도 창이 닫히고 마감으로 보인다
  await loseNextReply(page);
  await close.click();
  await expect(dialog).toBeHidden();
  await expect(row).toContainText('잘못 올림');
  expect(await slotStatus()).toEqual({ status: 'closed', closeReason: 'mistake' });
});

test('시간대의 할인율을 바꾸거나 마감했는데 답만 끊기면, 창을 닫고 바뀐 대시보드를 보여 준다', async ({
  page,
  context,
  baseURL,
}) => {
  const menu = await addWindow();
  await signInAs(context, OWNER, baseURL!);
  await openUpcoming(page);
  const row = rowAt(page, WINDOW_FROM);

  await row.getByRole('button', { name: '수정', exact: true }).click();
  const rates = page.getByRole('dialog', { name: '시간대 매물 할인율 수정' });
  await rates.getByRole('radio', { name: `${AFTER}%`, exact: true }).click();
  await loseNextReply(page);
  await rates.getByRole('button', { name: '저장', exact: true }).click();
  await expect(rates).toBeHidden();
  await expect(row).toContainText(`${menu} ${AFTER}%`);
  // 다시 열면 앞의 안내 없이 지금 할인율이 골라져 있다
  await row.getByRole('button', { name: '수정', exact: true }).click();
  await expect(rates.getByRole('radio', { name: `${AFTER}%`, exact: true })).toBeChecked();
  await expect(rates.getByRole('alert')).toHaveCount(0);
  await rates.getByRole('button', { name: '취소', exact: true }).click();
  await expect(rates).toBeHidden();

  await row.getByRole('button', { name: '마감', exact: true }).click();
  const closing = page.getByRole('dialog', { name: '시간대를 마감할까요?' });
  await closing.getByText('다른 곳 예약', { exact: true }).click();
  await loseNextReply(page);
  await closing.getByRole('button', { name: '마감하기', exact: true }).click();
  await expect(closing).toBeHidden();
  await expect(row).toContainText('다른 곳 예약');
  await expect(row.getByRole('button', { name: '마감', exact: true })).toHaveCount(0);
});

async function openUpcoming(page: Page) {
  await page.goto('/owner');
  await page.getByRole('tab', { name: /^예정 \d+$/ }).click();
}

function rowAt(page: Page, time: string) {
  return page.getByRole('listitem').filter({ hasText: `${shortDate(DATE_KEY)} ${time}` });
}

/** 다음 저장은 서버에서 끝나게 두고 답만 끊는다 */
async function loseNextReply(page: Page) {
  let lost = false;
  await page.route('**/owner*', async (route) => {
    if (lost || route.request().method() !== 'POST') return route.fallback();
    lost = true;
    await route.fetch();
    await route.abort();
  });
}

/** 원장님 A 샵의 첫 메뉴로 게시예정 매물을 넣는다 */
async function addSlot() {
  await withDb(
    (sql) => sql`
      insert into slots (shop_id, menu_id, service_type, menu_name, list_price, duration_minutes, discount_rate,
        sale_price, new_customer_only, start_at, end_at, publish_at, status, created_by)
      select m.shop_id, m.id, m.service_type, m.name, m.list_price, m.duration_minutes, ${BEFORE}::int,
        floor(m.list_price * 0.8)::int, false, ${at(SLOT_TIME)},
        ${at(SLOT_TIME)}::timestamptz + make_interval(mins => m.duration_minutes),
        ${new Date(at(SLOT_TIME).getTime() - 48 * HOUR_MS)}, 'scheduled', o.user_id
      from menus m
      join shops s on s.id = m.shop_id
      join owners o on o.id = s.owner_id
      where m.shop_id = (${ownerShopId(sql, OWNER_EMAIL)}) and m.hidden_at is null
      order by m.sort_order, m.id
      limit 1`,
  );
}

async function slotStatus() {
  const [row] = await withDb(
    (sql) => sql<{ status: string; closeReason: string | null }[]>`
      select status, close_reason as "closeReason" from slots
      where shop_id = (${ownerShopId(sql, OWNER_EMAIL)}) and start_at = ${at(SLOT_TIME)}`,
  );
  return { ...row };
}

/** 원장님 A 샵의 첫 메뉴 하나로 게시예정 시간대를 넣고 서비스 이름을 돌려준다 */
async function addWindow(): Promise<string> {
  return withDb(async (sql) => {
    const [created] = await sql<{ id: string }[]>`
      insert into slot_windows (shop_id, start_at, end_at, publish_at, status, new_customer_only, created_by)
      select s.id, ${at(WINDOW_FROM)}, ${at(WINDOW_TO)},
        ${new Date(at(WINDOW_FROM).getTime() - 48 * HOUR_MS)}, 'scheduled', false, o.user_id
      from shops s
      join owners o on o.id = s.owner_id
      where s.id = (${ownerShopId(sql, OWNER_EMAIL)})
      returning id`;
    const [menu] = await sql<{ name: string }[]>`
      insert into slot_window_menus
        (window_id, menu_id, service_type, menu_name, list_price, duration_minutes, discount_rate, sale_price)
      select ${created.id}, m.id, m.service_type, m.name, m.list_price, m.duration_minutes, ${BEFORE}::int,
        floor(m.list_price * 0.8)::int
      from menus m
      where m.shop_id = (${ownerShopId(sql, OWNER_EMAIL)}) and m.hidden_at is null
      order by m.sort_order, m.id
      limit 1
      returning menu_name as name`;
    return menu.name;
  });
}
