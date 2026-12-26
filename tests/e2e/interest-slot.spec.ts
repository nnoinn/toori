import { expect, type Page, test } from './support/zz-dialog-measure';

import { reservableSeedSlotIds, signInAs, withDb } from './support/seed';

// 관심 매물(C-211). 매물 상세의 [관심 매물]을 누르면 관심 화면 [매물 보기](기본 탭)에 그 매물이 나오고, 다시 누르면 빠진다.
// 매물 카드의 하트도 같은 값이다. 테스트가 남긴 관심 매물은 앞뒤로 지운다
const CUSTOMER = 'customer-c';

async function clearSlotInterests() {
  await withDb(async (sql) => {
    await sql`
      delete from slot_interests
      where customer_id in (
        select c.id from customers c join auth.users u on u.id = c.user_id
        where u.email = ${`${CUSTOMER}@seed.test`}
      )`;
  });
}

test.beforeEach(clearSlotInterests);
test.afterEach(clearSlotInterests);

test('매물 상세의 [관심 매물]을 누르면 관심 화면 [매물 보기]에 나오고, 다시 누르면 빠진다', async ({
  page,
  context,
  baseURL,
}) => {
  await signInAs(context, CUSTOMER, baseURL!);
  const [slotId] = await reservableSeedSlotIds();
  expect(slotId, '예약할 수 있는 시드 매물').toBeDefined();

  await page.goto(`/slots/${slotId}`);
  const button = page.getByRole('button', { name: '관심 매물', exact: true });
  await expect(button).toHaveAttribute('aria-pressed', 'false');
  await button.click();
  await expect(button).toHaveAttribute('aria-pressed', 'true');
  await expect(button).toBeEnabled();

  // 위 메뉴의 하트(관심)는 [매물 보기]로 연다
  await page.goto('/home/favorites');
  await expect(page.getByRole('link', { name: '매물 보기', exact: true })).toHaveAttribute(
    'aria-current',
    'page',
  );
  const open = page.getByRole('list', { name: '지금 예약할 수 있는 관심 매물' });
  await expect(open.locator(`a[href="/slots/${slotId}"]`)).toBeVisible();

  await open.locator(`a[href="/slots/${slotId}"]`).click();
  await expect(page).toHaveURL(new RegExp(`/slots/${slotId}$`));
  await expect(button).toHaveAttribute('aria-pressed', 'true');
  await button.click();
  await expect(button).toHaveAttribute('aria-pressed', 'false');
  await expect(button).toBeEnabled();

  await page.goto('/home/favorites');
  await expect(page.getByText('아직 관심 매물이 없어요')).toBeVisible();
});

/**
 * 홈에서 동네를 고른다(이미 골랐으면 그대로). 시드 샵은 안산시 단원구에 있다.
 * 동네를 고르면 홈에 검색 칸이 나온다. 그걸 보고 넘어가야 동네가 저장되기 전에 다른 화면으로 가지 않는다
 */
async function pickArea(page: Page) {
  await page.goto('/home');
  const pick = page.getByRole('button', { name: '동네 고르기' });
  const search = page.getByRole('searchbox', { name: '샵·메뉴·디자이너 이름으로 매물 찾기' });
  await expect(pick.or(search).first()).toBeVisible();
  if (await pick.first().isVisible()) {
    await pick.first().click();
    await page
      .getByRole('region', { name: '지금 영업하는 동네' })
      .getByRole('button', { name: '안산시 단원구' })
      .click();
  }
  await expect(search).toBeVisible();
}

test('매물 카드의 하트를 누르면 관심 화면에 나오고 상세 [관심 매물]도 눌려 있다. 관심 화면에서 하트를 풀면 빠진다', async ({
  page,
  context,
  baseURL,
}) => {
  await signInAs(context, CUSTOMER, baseURL!);
  await pickArea(page);

  // 할인율순 목록은 매물마다 사진 카드다. 사진 위 하트는 카드 링크 밖이라 눌러도 상세로 가지 않는다
  await page.goto('/home/list?sort=discount');
  const list = page.getByRole('region', { name: '매물 목록' });
  const card = list
    .getByRole('listitem')
    .filter({ has: page.locator('button[aria-label$=" 관심 매물"]') })
    .first();
  const href = await card.locator('a[href^="/slots/"]').getAttribute('href');
  expect(href, '하트가 있는 매물 카드').toBeTruthy();
  const heart = card.locator('button[aria-label$=" 관심 매물"]');
  await expect(heart).toHaveAttribute('aria-pressed', 'false');
  await heart.click();
  await expect(heart).toHaveAttribute('aria-pressed', 'true');
  await expect(heart).toBeEnabled();
  await expect(page).toHaveURL(/\/home\/list\?sort=discount$/);

  // 관심 화면 [매물 보기]에 나오고, 그 카드의 하트도 눌려 있다
  await page.goto('/home/favorites');
  const open = page.getByRole('list', { name: '지금 예약할 수 있는 관심 매물' });
  const saved = open.getByRole('listitem').filter({ has: page.locator(`a[href="${href}"]`) });
  await expect(saved.locator('button[aria-label$=" 관심 매물"]')).toHaveAttribute(
    'aria-pressed',
    'true',
  );

  // 상세의 [관심 매물]도 같은 값이다
  await saved.locator(`a[href="${href}"]`).click();
  await expect(page).toHaveURL(new RegExp(`${href}$`));
  await expect(page.getByRole('button', { name: '관심 매물', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  );

  // 관심 화면에서 카드 하트를 풀면 빠진다
  await page.goto('/home/favorites');
  const savedHeart = open
    .getByRole('listitem')
    .filter({ has: page.locator(`a[href="${href}"]`) })
    .locator('button[aria-label$=" 관심 매물"]');
  await savedHeart.click();
  await expect(page.getByText('아직 관심 매물이 없어요')).toBeVisible();
});

test('로그인하지 않고 매물 카드의 하트를 누르면 고객 로그인으로 가고, 저장하지 않는다', async ({
  page,
}) => {
  await page.goto('/');
  await page.getByRole('link', { name: '로그인 없이 둘러보기' }).click();
  await pickArea(page);
  await page.goto('/home/list?sort=discount');
  const heart = page
    .getByRole('region', { name: '매물 목록' })
    .locator('button[aria-label$=" 관심 매물"]')
    .first();
  await expect(heart).toHaveAttribute('aria-pressed', 'false');
  await heart.click();
  await expect(page).toHaveURL(/\/login\?/);
  expect(new URL(page.url()).searchParams.get('next')).toBe('/home/list?sort=discount');
});

/** 시드 샵의 지금 시작할 수 있는 시간대 하나(게시중, 1시간 넘게 남음, 신규 고객 전용 아님) */
async function openSeedWindowId(): Promise<string | undefined> {
  return withDb(async (sql) => {
    const [row] = await sql<{ id: string }[]>`
      select w.id from slot_windows w join shops s on s.id = w.shop_id
      where s.status = 'approved' and w.status = 'published' and w.publish_at <= now()
        and w.end_at > now() + interval '1 hour' and not w.new_customer_only
      order by w.start_at limit 1`;
    return row?.id;
  });
}

test('시간대 상세의 [관심 매물]을 누르면 관심 화면에 시간대 카드가 나오고, 카드 하트를 풀면 빠진다', async ({
  page,
  context,
  baseURL,
}) => {
  await signInAs(context, CUSTOMER, baseURL!);
  const windowId = await openSeedWindowId();
  expect(windowId, '지금 시작할 수 있는 시드 시간대').toBeDefined();

  await page.goto(`/windows/${windowId}`);
  const button = page.getByRole('button', { name: '관심 매물', exact: true });
  await expect(button).toHaveAttribute('aria-pressed', 'false');
  await expect(button).toBeEnabled();
  await button.click();
  await expect(button).toHaveAttribute('aria-pressed', 'true');
  await expect(button).toBeEnabled();

  await page.goto('/home/favorites');
  const open = page.getByRole('list', { name: '지금 예약할 수 있는 관심 매물' });
  const saved = open
    .getByRole('listitem')
    .filter({ has: page.locator(`a[href="/windows/${windowId}"]`) });
  await expect(saved.getByText('시간대', { exact: true })).toBeVisible();
  const heart = saved.locator('button[aria-label$=" 관심 매물"]');
  await expect(heart).toHaveAttribute('aria-pressed', 'true');
  await heart.click();
  await expect(page.getByText('아직 관심 매물이 없어요')).toBeVisible();
});
