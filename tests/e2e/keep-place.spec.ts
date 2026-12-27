import { expect, type Page, test } from '@playwright/test';

import { ownerShopId, signInAs, withDb } from './support/seed';

// 하트와 [팔로우]를 누른 뒤 뒤로 가기(C-209, C-211, SHOW-48, #1012). 예전에는 저장할 때마다 화면을 새로 읽어서 뒤로 가기용으로 남겨 둔
// 목록까지 지워졌고, 돌아오면 맨 위였다. 이제 저장만 한다. 보던 자리가 남는지와, 먼저 그려 둔 화면에도 바뀐 값이 보이는지를 함께 본다.
// 주소로 새로 열면(page.goto) 서버가 지금 값을 줘서 문제가 보이지 않으므로, 처음 한 번 말고는 링크와 뒤로 가기로만 오간다.
// 매물은 직접 넣는다(시드 매물은 앞에서 도는 테스트가 써서 없을 수 있다). 샵은 search.spec.ts와 같은 "샘플 헤어 초지"(단원구)다
const CUSTOMER = 'customer-c';
const SHOP_OWNER_EMAIL = 'owner-g@seed.test';
const SHOP_NAME = '샘플 헤어 초지';
const MENU = 'E2E 자리 커트';

/** 26시간 뒤부터 30분 간격으로 넣는다. 그 샵의 시드 매물(2·9·40시간 뒤)과 시작 시각이 겹치지 않는다 */
async function insertOwnSlots(count: number): Promise<string[]> {
  return withDb(async (sql) => {
    const rows = await sql<{ id: string }[]>`
      insert into slots (shop_id, menu_id, service_type, menu_name, list_price, duration_minutes, discount_rate,
        sale_price, new_customer_only, start_at, end_at, publish_at, status, created_by)
      select m.shop_id, m.id, m.service_type, ${MENU}, m.list_price, m.duration_minutes, 30,
        floor(m.list_price * 0.7)::int, false, t.start_at, t.start_at + make_interval(mins => m.duration_minutes),
        now() - interval '1 minute', 'published', o.user_id
      from (
        select * from menus where shop_id = (${ownerShopId(sql, SHOP_OWNER_EMAIL)}) order by sort_order limit 1
      ) m
      join shops s on s.id = m.shop_id
      join owners o on o.id = s.owner_id
      cross join (
        select date_trunc('hour', now()) + interval '26 hours' + n * interval '30 minutes' as start_at
        from generate_series(1, ${count}::int) n
      ) t
      order by t.start_at
      returning id`;
    return rows.map(({ id }) => id);
  });
}

async function markInterested(slotIds: string[]) {
  await withDb(
    (sql) => sql`
      insert into slot_interests (customer_id, slot_id)
      select c.id, s.id
      from customers c
      join auth.users u on u.id = c.user_id
      cross join slots s
      where u.email = ${`${CUSTOMER}@seed.test`} and s.id in ${sql(slotIds)}`,
  );
}

async function followShop() {
  await withDb(
    (sql) => sql`
      insert into favorites (customer_id, shop_id)
      select c.id, (${ownerShopId(sql, SHOP_OWNER_EMAIL)})
      from customers c join auth.users u on u.id = c.user_id
      where u.email = ${`${CUSTOMER}@seed.test`}`,
  );
}

async function cleanUp() {
  await withDb(async (sql) => {
    const customer = sql`(
      select c.id from customers c join auth.users u on u.id = c.user_id
      where u.email = ${`${CUSTOMER}@seed.test`}
    )`;
    await sql`delete from slot_interests where customer_id in ${customer}`;
    await sql`delete from favorites where customer_id in ${customer}`;
    await sql`
      delete from slots
      where shop_id = (${ownerShopId(sql, SHOP_OWNER_EMAIL)}) and menu_name = ${MENU}`;
  });
}

test.beforeEach(cleanUp);
test.afterEach(cleanUp);

const followButton = (page: Page) => page.getByRole('button', { name: '팔로우', exact: true });

/** 상세의 [관심 매물]이나 [팔로우]를 누르고 저장이 끝날 때까지(다시 누를 수 있을 때까지) 기다린다 */
async function turn(page: Page, name: '관심 매물' | '팔로우', on: boolean) {
  const button = page.getByRole('button', { name, exact: true });
  await expect(button).toHaveAttribute('aria-pressed', String(!on));
  await expect(button).toBeEnabled();
  await button.click();
  await expect(button).toHaveAttribute('aria-pressed', String(on));
  // 누르면 저장이 끝나기 전에 바뀐 모양부터 보여 준다. 저장이 끝난 뒤에도 그 모양이어야 한다
  await expect(button).toBeEnabled();
  await expect(button).toHaveAttribute('aria-pressed', String(on));
}

test('목록에서 연 매물에 [관심 매물]과 [팔로우]를 누르고 뒤로 가도 보던 자리가 그대로고, 그 매물의 하트가 켜져 있다', async ({
  page,
  context,
  baseURL,
}) => {
  const slotId = (await insertOwnSlots(12))[10];
  await signInAs(context, CUSTOMER, baseURL!);
  // 최신순으로 열면 방금 올린 이 테스트의 매물이 맨 앞에 나온다
  await page.goto('/home/list?region=41273&sort=newest');
  const row = page
    .getByRole('region', { name: '매물 목록' })
    .getByRole('listitem')
    .filter({ has: page.locator(`a[href="/slots/${slotId}"]`) });
  const link = row.locator('a[href^="/slots/"]');
  const heart = row.getByRole('button', { name: `${MENU} 관심 매물`, exact: true });
  await expect(heart).toHaveAttribute('aria-pressed', 'false');

  await link.evaluate((element) => element.scrollIntoView({ block: 'center' }));
  const top = (await link.boundingBox())!.y;
  await link.click();
  await expect(page).toHaveURL(new RegExp(`/slots/${slotId}$`));
  await turn(page, '관심 매물', true);
  await turn(page, '팔로우', true);

  // 돌아온 목록은 매물을 새로 읽는다. 그 답이 온 뒤에도 보던 자리여야 한다
  const reread = page.waitForResponse(
    (response) => response.request().postData()?.includes('sort=newest') ?? false,
  );
  await page.goBack();
  await reread;
  await expect(heart).toHaveAttribute('aria-pressed', 'true');
  await expect
    .poll(async () => Math.round((await link.boundingBox())?.y ?? -1))
    .toBe(Math.round(top));
});

test('관심 화면과 매물 상세, 샵 프로필을 뒤로 가기로 오가도 어디서나 마지막에 누른 값이 보인다', async ({
  page,
  context,
  baseURL,
}) => {
  const [first, second] = await insertOwnSlots(2);
  await markInterested([first, second]);
  await followShop();
  await signInAs(context, CUSTOMER, baseURL!);
  await page.goto('/home/favorites');
  const interested = page
    .getByRole('list', { name: '지금 예약할 수 있는 관심 매물' })
    .locator('a[href^="/slots/"]');
  await expect(interested).toHaveCount(2);

  // [매물 보기]: 상세에서 하트를 끄고 돌아오면 그 매물만 빠진다
  await interested.and(page.locator(`[href="/slots/${first}"]`)).click();
  await expect(page).toHaveURL(new RegExp(`/slots/${first}$`));
  await turn(page, '관심 매물', false);
  await page.goBack();
  await expect(interested).toHaveCount(1);
  await expect(interested).toHaveAttribute('href', `/slots/${second}`);

  // [샵 보기] → 그 샵의 첫 매물(시드 매물일 수 있다) → 샵 프로필. 샵 프로필에서 팔로우를 끊고 두 번 돌아온다
  await page.getByRole('link', { name: '샵 보기', exact: true }).click();
  await page.getByRole('region', { name: SHOP_NAME }).locator('a[href^="/slots/"]').first().click();
  await expect(page).toHaveURL(/\/slots\/[0-9a-f-]+$/);
  await expect(followButton(page)).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('link', { name: SHOP_NAME, exact: true }).click();
  await expect(page).toHaveURL(/\/shops\/[0-9a-f-]+$/);
  await turn(page, '팔로우', false);
  await page.goBack();
  await expect(page).toHaveURL(/\/slots\/[0-9a-f-]+$/);
  await expect(followButton(page)).toHaveAttribute('aria-pressed', 'false');
  await page.goBack();
  await expect(page).toHaveURL(/\/home\/favorites\?tab=shops$/);
  await expect(page.getByText('아직 팔로우한 샵이 없어요')).toBeVisible();
});

test('PC 홈에서 연 매물에 [팔로우]를 누르고 돌아오면 팔로우한 샵 상자의 수가 바뀌어 있다', async ({
  page,
  context,
  baseURL,
}) => {
  test.skip(test.info().project.name !== 'pc', '팔로우한 샵 상자는 PC에만 있다');
  await insertOwnSlots(1);
  await signInAs(context, CUSTOMER, baseURL!);
  await page.goto('/home');
  await page.getByRole('button', { name: '동네 고르기' }).click();
  await page
    .getByRole('region', { name: '지금 영업하는 동네' })
    .getByRole('button', { name: '안산시 단원구' })
    .click();
  const box = page.getByRole('complementary', { name: '지도·관심 동네·팔로우한 샵' });
  await expect(box).toContainText('아직 팔로우한 샵이 없어요');

  await page
    .getByRole('region', { name: '곧 시작하는 매물' })
    .locator('a[href^="/slots/"]')
    .first()
    .click();
  await expect(page).toHaveURL(/\/slots\/[0-9a-f-]+$/);
  await turn(page, '팔로우', true);
  await page.goBack();
  await expect(box).toContainText(/팔로우한 샵 1곳에 지금 매물 \d+개/);
});
