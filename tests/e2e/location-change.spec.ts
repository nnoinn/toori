import { expect, type Locator, type Page, type Request, test } from '@playwright/test';

import { ownerShopId, withDb } from './support/seed';

// 동네와 내 위치가 엇갈릴 때(C-102, #1012). 동네는 쿠키 하나라서 다른 탭에서 바꾸면 이 탭도 바뀌고, 내 위치는 손님이 허용한 뒤에야 늦게 온다.
// 화면에 적힌 동네와 나온 매물이 늘 같은 동네인지, 마지막에 고른 것이 남는지 본다.
// 카카오 키가 없어서 '내 위치'가 어느 동네인지는 찾지 못한다. 여기서는 늦게 온 위치를 쓰지 않는 것만 본다
const DANWON = { name: '안산시 단원구', label: '단원구' };
const SANGNOK = { name: '안산시 상록구', label: '상록구' };
/** 단원구 샵. 매물을 직접 넣는다(시드 매물은 앞에서 도는 테스트가 써서 없을 수 있다) */
const SHOP_OWNER_EMAIL = 'owner-g@seed.test';
const SHOP_NAME = '샘플 헤어 초지';
const MENU = 'E2E 동네 커트';

async function insertDanwonSlot() {
  await withDb(
    (sql) => sql`
      insert into slots (shop_id, menu_id, service_type, menu_name, list_price, duration_minutes, discount_rate,
        sale_price, new_customer_only, start_at, end_at, publish_at, status, created_by)
      select m.shop_id, m.id, m.service_type, ${MENU}, m.list_price, m.duration_minutes, 30,
        floor(m.list_price * 0.7)::int, false, t.start_at, t.start_at + make_interval(mins => m.duration_minutes),
        now() - interval '1 minute', 'published', o.user_id
      from menus m
      join shops s on s.id = m.shop_id
      join owners o on o.id = s.owner_id
      cross join (select date_trunc('hour', now()) + interval '30 hours' as start_at) t
      where m.shop_id = (${ownerShopId(sql, SHOP_OWNER_EMAIL)})
      order by m.sort_order
      limit 1`,
  );
}

async function cleanUp() {
  await withDb(
    (sql) => sql`
      delete from slots
      where shop_id = (${ownerShopId(sql, SHOP_OWNER_EMAIL)}) and menu_name = ${MENU}`,
  );
}

test.beforeEach(cleanUp);
test.afterEach(cleanUp);

/** 허용할지 묻는 창에 손님이 답하지 않은 동안을 흉내 낸다. allow()를 불러야 위치가 온다 */
async function holdMyLocation(page: Page) {
  await page.addInitScript(() => {
    const waiting: PositionCallback[] = [];
    Object.defineProperty(navigator, 'geolocation', {
      value: { getCurrentPosition: (done: PositionCallback) => waiting.push(done) },
    });
    Object.assign(window, {
      allowMyLocation: () => {
        const coords = { latitude: 37.3189, longitude: 126.8386 };
        for (const done of waiting.splice(0)) done({ coords } as GeolocationPosition);
      },
    });
  });
  const saves: string[] = [];
  page.on('request', (request) => {
    if (request.postData()?.includes('"lat"')) saves.push(request.url());
  });
  return {
    allow: () =>
      page.evaluate(() => (window as unknown as { allowMyLocation(): void }).allowMyLocation()),
    /** 내 위치를 서버에 보낸 요청 */
    saves,
  };
}

/** 위쪽 동네 버튼. 이름이 지금 동네다 */
const areaButton = (page: Page, label: string) =>
  page.getByRole('main').getByRole('button', { name: label, exact: true });

const pickRegion = (place: Page | Locator, name: string) =>
  place
    .getByRole('region', { name: '지금 영업하는 동네' })
    .getByRole('button', { name, exact: true })
    .click();

/**
 * 최신순으로 열면 방금 넣은 매물이 맨 앞에 나온다. 처음 정렬(거리순)은 샵마다 매물을 세 개까지만 먼저 보여 줘서,
 * 그 샵에 더 이른 시드 매물이 셋 있으면 넣은 매물이 접혀 있다
 */
const NEWEST = '/home/list?sort=newest';

/** 처음 들어온 손님이 동네를 골라 매물 목록을 연다 */
async function openListOf(page: Page, name: string, address = '/home/list') {
  await page.goto(address);
  await page.getByRole('button', { name: '동네 고르기' }).click();
  await pickRegion(page, name);
  const list = page.getByRole('region', { name: '매물 목록' });
  await expect(list.getByRole('heading', { level: 1, name })).toBeVisible();
  return list;
}

test('다른 탭에서 동네를 바꾸면, 매물을 보고 돌아온 탭도 제목과 매물이 함께 바뀐 동네로 나온다', async ({
  page,
  context,
}) => {
  await insertDanwonSlot();
  const list = await openListOf(page, DANWON.name, NEWEST);
  const card = list.locator('a[href^="/slots/"]').filter({ hasText: MENU }).first();
  const href = await card.getAttribute('href');
  await card.click();
  await expect(page).toHaveURL(/\/slots\//);

  const other = await context.newPage();
  await other.goto('/home');
  await areaButton(other, DANWON.name).click();
  await pickRegion(other.getByRole('dialog'), SANGNOK.name);
  await expect(areaButton(other, SANGNOK.name)).toBeVisible();

  await page.goBack();
  // 고치기 전에는 제목은 단원구인데 매물은 상록구 것이 나왔다
  await expect(
    list.getByRole('heading', { level: 1, name: /안산시 상록구 매물 \d+개/ }),
  ).toBeVisible();
  await expect(areaButton(page, SANGNOK.label)).toBeVisible();
  await expect(list.locator(`a[href="${href}"]`)).toHaveCount(0);
});

test('위치를 묻는 창에 답하지 않아도 동네를 고를 수 있고, 뒤늦게 허용해도 고른 동네 그대로다', async ({
  page,
}) => {
  const location = await holdMyLocation(page);
  await page.goto('/home/list');
  await page.getByRole('button', { name: '내 위치 허용' }).click();
  await expect(page.getByRole('button', { name: '위치 확인 중…' })).toBeDisabled();

  // 고치기 전에는 [동네 고르기]도 같이 잠겨서 더 할 수 있는 것이 없었다
  await page.getByRole('button', { name: '동네 고르기' }).click();
  await pickRegion(page, SANGNOK.name);
  const heading = page
    .getByRole('region', { name: '매물 목록' })
    .getByRole('heading', { level: 1 });
  await expect(heading).toContainText(SANGNOK.name);

  await location.allow();
  await expectStillSangnok(page);
  expect(location.saves).toEqual([]);
});

test('[내 위치로]를 누르고 기다리다 동네를 고르면, 늦게 온 위치가 고른 동네를 바꾸지 않는다', async ({
  page,
}) => {
  const location = await holdMyLocation(page);
  await openListOf(page, DANWON.name);

  await areaButton(page, DANWON.label).click();
  const sheet = page.getByRole('dialog', { name: '동네 바꾸기' });
  await sheet.getByRole('button', { name: '내 위치로' }).click();
  await expect(sheet.getByRole('button', { name: '위치 확인 중…' })).toBeDisabled();
  await pickRegion(sheet, SANGNOK.name);
  await expect(areaButton(page, SANGNOK.label)).toBeVisible();

  await location.allow();
  await expectStillSangnok(page);
  expect(location.saves).toEqual([]);

  // 버린 뒤에도 [내 위치로]는 다시 누를 수 있다
  await areaButton(page, SANGNOK.label).click();
  await expect(sheet.getByRole('button', { name: '내 위치로' })).toBeEnabled();
});

/** 정렬을 바꿔 매물을 한 번 더 부른 뒤에도 상록구인지 본다. 서버 일은 부른 차례대로 하므로, 그 답이 왔으면 늦은 위치의 저장도 끝났다 */
async function expectStillSangnok(page: Page) {
  const reloaded = page.waitForResponse((response) =>
    Boolean(response.request().postData()?.includes('sort=newest')),
  );
  await page.getByRole('tab', { name: '최신순', exact: true }).click();
  await reloaded;
  await expect(areaButton(page, SANGNOK.label)).toBeVisible();
  await expect(
    page
      .getByRole('region', { name: '매물 목록' })
      .getByRole('heading', { level: 1, name: SANGNOK.name }),
  ).toBeVisible();
}

test('매물을 불러오는 중에 동네를 고르고 바로 매물로 들어가도, 고른 동네가 저장된다', async ({
  page,
}) => {
  await insertDanwonSlot();
  const list = await openListOf(page, DANWON.name, NEWEST);
  const card = list.locator('a[href^="/slots/"]').filter({ hasText: MENU }).first();
  await expect(card).toBeVisible();

  // 서버 일은 한 번에 하나씩 나간다. 정렬을 바꿔 부른 매물의 답을 붙잡아 두면, 동네 저장은 차례를 기다린다
  let answer: () => void = () => {};
  const answered = new Promise<void>((resolve) => {
    answer = resolve;
  });
  const asksByDiscount = (request: Request) =>
    Boolean(request.postData()?.includes('sort=discount'));
  await page.route('**/*', async (route) => {
    if (asksByDiscount(route.request())) await answered;
    await route.fallback();
  });
  const asked = page.waitForRequest(asksByDiscount);
  await page.getByRole('tab', { name: '할인율순', exact: true }).click();
  await asked;

  await areaButton(page, DANWON.label).click();
  const sheet = page.getByRole('dialog', { name: '동네 바꾸기' });
  await pickRegion(sheet, SANGNOK.name);
  await page.keyboard.press('Escape');
  await expect(sheet).toHaveCount(0);
  // 매물로 들어가면 기다리던 저장이 매물 화면에서 나간다. 고치기 전에는 성공이라는 답만 오고 동네는 단원구 그대로였다
  const saved = page.waitForResponse((response) => response.request().postData() === '["41271"]');
  await card.click();
  expect(new URL((await saved).url()).pathname).toMatch(/^\/slots\//);
  await expect(page).toHaveURL(/\/slots\//);
  answer();
  await page.goto('/home/list');
  await expect(areaButton(page, SANGNOK.label)).toBeVisible();
  await expect(list.getByRole('heading', { level: 1, name: SANGNOK.name })).toBeVisible();
});

test('위치를 기다리다 매물로 들어갔으면, 위치가 와도 보던 매물 그대로이고 돌아왔을 때 내 위치로 바뀐다', async ({
  page,
}) => {
  await insertDanwonSlot();
  const location = await holdMyLocation(page);
  // 알림이나 공유로 온 동네 링크. 위치를 받으면 주소의 동네를 지우려고 목록 주소를 다시 열어서, 보던 매물에서 목록으로 끌려갔다
  await page.goto(`${NEWEST}&region=41273`);
  const list = page.getByRole('region', { name: '매물 목록' });
  await expect(list.getByRole('heading', { level: 1, name: DANWON.name })).toBeVisible();
  await areaButton(page, DANWON.label).click();
  const sheet = page.getByRole('dialog', { name: '동네 바꾸기' });
  await sheet.getByRole('button', { name: '내 위치로' }).click();
  await page.keyboard.press('Escape');
  await expect(sheet).toHaveCount(0);

  await list.locator('a[href^="/slots/"]').filter({ hasText: MENU }).first().click();
  await expect(page).toHaveURL(/\/slots\//);
  await expect(page.getByRole('heading', { level: 1 })).toContainText(SHOP_NAME);
  await location.allow();
  await expect(page).toHaveURL(/\/slots\//);

  // 매물 화면에서는 보내지 않고, 돌아온 목록이 저장한다
  await page.goBack();
  await expect(areaButton(page, '내 위치')).toBeVisible();
  await expect(page).toHaveURL(NEWEST);
  expect(location.saves.map((url) => new URL(url).pathname)).toEqual(['/home/list']);
});
