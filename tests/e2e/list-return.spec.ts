import { expect, type Page, test } from '@playwright/test';

import { holdAs, ownerShopId, releaseHoldsOf, withDb } from './support/seed';

// 매물을 보고 목록으로 돌아올 때(C-203, 3-1 점검 23·26번). 떠난 목록은 숨겨 두었다가 다시 보여 주면서 매물을 새로 읽는다.
// 그래서 더 불러온 매물과 보던 자리가 남는지, 그 사이 바뀐 매물이 지금 상태로 보이는지를 함께 본다.
// 매물은 직접 넣는다(시드 매물은 앞에서 도는 테스트가 써서 없을 수 있다). 샵은 search.spec.ts와 같은 "샘플 헤어 초지"(단원구)다
const SHOP_OWNER_EMAIL = 'owner-g@seed.test';
const MENU = 'E2E 목록 커트';
const HALF_HOUR_MS = 30 * 60 * 1000;
/** 최신순으로 열면 방금 올린 이 테스트의 매물이 맨 앞에 나온다 */
const LIST_URL = '/home/list?region=41273&sort=newest';

/** 26시간 뒤부터 30분 간격으로 넣는다. 그 샵의 시드 매물(2·9·40시간 뒤)과 시작 시각이 겹치지 않는다 */
async function insertOwnSlots(count: number): Promise<string[]> {
  return withDb(async (sql) => {
    const [menu] = await sql<
      {
        id: string;
        shopId: string;
        ownerUserId: string;
        serviceType: string;
        listPrice: number;
        minutes: number;
      }[]
    >`
      select m.id, m.shop_id as "shopId", o.user_id as "ownerUserId", m.service_type as "serviceType",
        m.list_price as "listPrice", m.duration_minutes as minutes
      from menus m
      join shops s on s.id = m.shop_id
      join owners o on o.id = s.owner_id
      where m.shop_id = (${ownerShopId(sql, SHOP_OWNER_EMAIL)})
      order by m.sort_order
      limit 1`;
    const now = Date.now();
    const firstStart = Math.ceil((now + 52 * HALF_HOUR_MS) / HALF_HOUR_MS) * HALF_HOUR_MS;
    const rows = Array.from({ length: count }, (_, index) => {
      const startAt = new Date(firstStart + index * HALF_HOUR_MS);
      return {
        id: crypto.randomUUID(),
        shop_id: menu.shopId,
        menu_id: menu.id,
        service_type: menu.serviceType,
        menu_name: MENU,
        list_price: menu.listPrice,
        duration_minutes: menu.minutes,
        discount_rate: 30,
        sale_price: Math.floor((menu.listPrice * 70) / 100),
        new_customer_only: false,
        start_at: startAt,
        end_at: new Date(startAt.getTime() + menu.minutes * 60 * 1000),
        publish_at: new Date(now - 60 * 1000),
        status: 'published',
        created_by: menu.ownerUserId,
      };
    });
    await sql`insert into slots ${sql(rows)}`;
    return rows.map(({ id }) => id);
  });
}

async function closeSlot(slotId: string) {
  await withDb(
    (sql) => sql`
      update slots set status = 'closed', close_reason = 'other_channel', closed_at = now()
      where id = ${slotId}`,
  );
}

async function cleanUp() {
  await releaseHoldsOf('customer-a');
  await withDb(
    (sql) => sql`
      delete from slots
      where shop_id = (${ownerShopId(sql, SHOP_OWNER_EMAIL)}) and menu_name = ${MENU}`,
  );
}

async function openList(page: Page) {
  await page.goto(LIST_URL);
  const list = page.getByRole('region', { name: '매물 목록' });
  await expect(list.locator('a[href^="/slots/"]').first()).toBeVisible();
  return list;
}

test.beforeEach(cleanUp);
test.afterEach(cleanUp);

test('더 불러온 매물을 보고 뒤로 가면 고른 정렬과 불러온 매물, 보던 자리가 그대로다', async ({
  page,
}) => {
  // 한 쪽(20개)을 넘게 넣는다
  await insertOwnSlots(25);
  const list = await openList(page);
  const cards = list.locator('a[href^="/slots/"]');
  const firstPage = await cards.count();
  await cards.last().scrollIntoViewIfNeeded();
  await expect.poll(() => cards.count()).toBeGreaterThan(firstPage);

  // 불러온 매물 가운데 맨 아래 것을 보고 돌아온다
  const loaded = await cards.count();
  const href = await cards.nth(loaded - 1).getAttribute('href');
  const card = list.locator(`a[href="${href}"]`).first();
  await card.evaluate((element) => element.scrollIntoView({ block: 'center' }));
  const top = (await card.boundingBox())!.y;
  // 목록이 잠깐이라도 줄었는지 적어 둔다. 짧은 목록은 줄었다가 늘면 브라우저가 자리를 다시 맞춰서 끝 모습만으로는 모른다
  const record = await list.evaluateHandle((element) => {
    const count = () => element.querySelectorAll('a[href^="/slots/"]').length;
    const kept = { fewest: count() };
    new MutationObserver(() => {
      kept.fewest = Math.min(kept.fewest, count());
    }).observe(element, { childList: true, subtree: true });
    return kept;
  });
  await card.click();
  await expect(page).toHaveURL(new RegExp(`${href}$`));

  // 돌아오면 보던 쪽까지 새로 읽는다. 둘째 쪽의 답이 온 뒤에도 그대로여야 한다
  const secondPage = page.waitForResponse(
    (response) => response.request().postData()?.includes('"cursor":"') ?? false,
  );
  await page.goBack();
  await expect(page).toHaveURL(LIST_URL);
  await secondPage;
  await expect
    .poll(async () => Math.round((await card.boundingBox())?.y ?? -1))
    .toBe(Math.round(top));
  expect(await record.evaluate(({ fewest }) => fewest)).toBeGreaterThanOrEqual(loaded);
});

test('목록을 열어 둔 사이 바뀐 매물은 들어가면 지금 상태로 보이고, 돌아오면 목록도 바뀌어 있다', async ({
  page,
}) => {
  const [slotId] = await insertOwnSlots(1);
  const list = await openList(page);
  const card = list.locator(`a[href^="/slots/${slotId}"]`).first();
  await expect(card).toBeVisible();
  await expect(card).not.toContainText('결제 중');

  // 다른 손님이 결제를 시작했다
  await holdAs('customer-a', slotId);
  await card.click();
  await expect(page.getByRole('button', { name: '다른 고객이 결제 중이에요' })).toBeDisabled();
  await page.goBack();
  await expect(card).toContainText('결제 중');

  // 결제하지 않고 그만둔 뒤 원장님이 마감했다. 한 번 본 상세도 예전 모습으로 남지 않는다
  await releaseHoldsOf('customer-a');
  await closeSlot(slotId);
  await card.click();
  await expect(page.getByRole('button', { name: '예약할 수 없는 매물이에요' })).toBeDisabled();
  await page.goBack();
  await expect(list.locator('a[href^="/slots/"]').first()).toBeVisible();
  await expect(card).toHaveCount(0);
});
