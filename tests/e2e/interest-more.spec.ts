import { expect, test } from '@playwright/test';

import { ownerShopId, signInAs, withDb } from './support/seed';

// 관심 화면의 마감된 매물이 20개보다 많을 때(C-211, #1012 손-4). 예전에는 최근에 표시한 50개까지만 나오고 나머지는 볼 방법이 없었다.
// 매물과 관심 표시는 직접 넣고 앞뒤로 지운다. 샵은 search.spec.ts와 같은 "샘플 헤어 초지"다.
// 팔로우한 샵의 [더 보기]는 같은 부품이고 샵마다 원장님 계정이 따로 있어야 해서, 화면 없이 interest-lists.test.ts와 DB 테스트가 본다
const CUSTOMER = 'customer-c';
const SHOP_OWNER_EMAIL = 'owner-g@seed.test';
const MENU = 'E2E 지난 커트';
const COUNT = 25;
const HOUR_MS = 60 * 60 * 1000;

/** 사흘 전부터 한 시간 간격으로 지난 매물을 넣고 모두 관심 표시한다. 01번을 가장 먼저 표시해서 목록 맨 아래에 나온다 */
async function insertClosedInterests() {
  await withDb(async (sql) => {
    const [menu] = await sql<
      { id: string; shopId: string; ownerUserId: string; serviceType: string }[]
    >`
      select m.id, m.shop_id as "shopId", o.user_id as "ownerUserId", m.service_type as "serviceType"
      from menus m
      join shops s on s.id = m.shop_id
      join owners o on o.id = s.owner_id
      where m.shop_id = (${ownerShopId(sql, SHOP_OWNER_EMAIL)})
      order by m.sort_order
      limit 1`;
    const [customer] = await sql<{ id: string }[]>`
      select c.id from customers c join auth.users u on u.id = c.user_id
      where u.email = ${`${CUSTOMER}@seed.test`}`;
    const first = Math.floor(Date.now() / HOUR_MS) * HOUR_MS - 72 * HOUR_MS;
    const slots = Array.from({ length: COUNT }, (_, index) => {
      const startAt = new Date(first + index * HOUR_MS);
      return {
        id: crypto.randomUUID(),
        shop_id: menu.shopId,
        menu_id: menu.id,
        service_type: menu.serviceType,
        menu_name: `${MENU} ${String(index + 1).padStart(2, '0')}`,
        list_price: 20000,
        duration_minutes: 60,
        discount_rate: 30,
        sale_price: 14000,
        new_customer_only: false,
        start_at: startAt,
        end_at: new Date(startAt.getTime() + HOUR_MS),
        publish_at: new Date(first - 24 * HOUR_MS),
        status: 'closed',
        close_reason: 'other_channel',
        closed_at: new Date(first - HOUR_MS),
        created_by: menu.ownerUserId,
      };
    });
    await sql`insert into slots ${sql(slots)}`;
    await sql`insert into slot_interests ${sql(
      slots.map((slot, index) => ({
        customer_id: customer.id,
        slot_id: slot.id,
        created_at: new Date(first - 12 * HOUR_MS + index * 60 * 1000),
      })),
    )}`;
  });
}

async function cleanUp() {
  await withDb(async (sql) => {
    await sql`
      delete from slot_interests
      where customer_id in (
        select c.id from customers c join auth.users u on u.id = c.user_id
        where u.email = ${`${CUSTOMER}@seed.test`}
      )`;
    await sql`
      delete from slots
      where shop_id = (${ownerShopId(sql, SHOP_OWNER_EMAIL)}) and menu_name like ${`${MENU} %`}`;
  });
}

test.beforeEach(cleanUp);
test.afterEach(cleanUp);

test('마감된 관심 매물이 20개보다 많으면 [더 보기]로 끝까지 보고, 매물에 다녀오거나 하트를 풀어도 펼친 그대로다', async ({
  page,
  context,
  baseURL,
}) => {
  await insertClosedInterests();
  await signInAs(context, CUSTOMER, baseURL!);
  await page.goto('/home/favorites');

  const closed = page.getByRole('region', { name: '마감된 매물' });
  const links = closed.locator('a[href^="/slots/"]');
  const row = (number: string) =>
    closed.getByRole('listitem').filter({ hasText: `${MENU} ${number}` });
  await expect(closed.getByRole('heading', { name: `마감된 매물 ${COUNT}개` })).toBeVisible();
  await expect(links).toHaveCount(20);
  await expect(row('25')).toBeVisible();
  await expect(row('05')).toHaveCount(0);

  // 화면이 막 열려 버튼이 아직 동작하기 전에 누르면 클릭이 사라질 때가 있어서, 붙을 때까지 다시 누른다
  const more = closed.getByRole('button', { name: '더 보기', exact: true });
  await expect(async () => {
    if (await more.isVisible()) await more.click({ timeout: 1_000 });
    await expect(row('01')).toBeVisible({ timeout: 3_000 });
  }).toPass({ timeout: 15_000 });
  await expect(links).toHaveCount(COUNT);
  await expect(more).toHaveCount(0);

  await row('01').getByRole('link').click();
  await expect(page).toHaveURL(/\/slots\/[0-9a-f-]+$/);
  await page.goBack();
  await expect(row('01')).toBeVisible();
  await expect(links).toHaveCount(COUNT);

  // 펼친 뒤쪽의 하트를 풀면 그 매물만 빠지고 나머지는 남는다
  const heart = row('03').getByRole('button', { name: `${MENU} 03 관심 매물` });
  await expect(heart).toHaveAttribute('aria-pressed', 'true');
  await heart.click();
  await expect(closed.getByRole('heading', { name: `마감된 매물 ${COUNT - 1}개` })).toBeVisible();
  await expect(row('03')).toHaveCount(0);
  await expect(row('01')).toBeVisible();
  await expect(links).toHaveCount(COUNT - 1);
});
