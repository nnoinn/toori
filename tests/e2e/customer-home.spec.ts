import { expect, type Page, test } from './support/zz-dialog-measure';

import { reservableSeedSlotIds, signInAs, withDb } from './support/seed';

// 고객 홈의 바로가기와 메뉴(C-213). 폰과 PC가 다르다(12/23 nnoinn).
// - 폰: 지도는 아래 메뉴의 홈 오른쪽에 있고, 바로가기는 업종 2개와 [팔로우]이고, 관심 동네 상자는 없다
// - PC: 위 메뉴에는 지도가 없고, 바로가기에 지도가 있고, 관심 동네 상자는 오른쪽 칸에 있다
// 시드 고객 C는 팔로우한 샵이 없다(시드가 지운다). 테스트가 남긴 팔로우는 끝나면 지운다
const CUSTOMER = 'customer-c';

async function clearFavorites() {
  await withDb(
    (sql) => sql`
      delete from favorites
      where customer_id in (
        select c.id from customers c join auth.users u on u.id = c.user_id
        where u.email = ${`${CUSTOMER}@seed.test`}
      )`,
  );
}

test.beforeEach(clearFavorites);
test.afterEach(clearFavorites);

/** 로그인하지 않고 안산시 단원구를 고른 홈 */
async function openHomeInDanwon(page: Page) {
  await page.goto('/');
  await page.getByRole('link', { name: '로그인 없이 둘러보기' }).click();
  await page.getByRole('button', { name: '동네 고르기' }).click();
  await page
    .getByRole('region', { name: '지금 영업하는 동네' })
    .getByRole('button', { name: '안산시 단원구' })
    .click();
  await expect(page.getByRole('region', { name: '곧 시작하는 매물' })).toBeVisible();
}

test('폰 홈: 지도는 아래 메뉴의 홈 오른쪽에 있고, 바로가기는 미용실·네일·속눈썹·팔로우이며, 관심 동네 상자는 없다', async ({
  page,
}) => {
  test.skip(test.info().project.name !== 'phone', '폰 배치');
  await openHomeInDanwon(page);

  const menu = page.getByRole('navigation', { name: '고객 메뉴' });
  await expect(menu.getByRole('link')).toHaveText(['홈', '지도', '내 예약', '내 정보']);
  const shortcuts = page.getByRole('navigation', { name: '바로가기' });
  await expect(shortcuts.getByRole('link')).toHaveText(['미용실', '네일·속눈썹', '팔로우']);
  // PC 오른쪽 칸(지도·관심 동네·팔로우한 샵)과 관심 동네 문구가 폰에는 하나도 보이지 않는다
  await expect(page.getByRole('complementary')).toHaveCount(0);
  await expect(page.getByText('관심 동네').filter({ visible: true })).toHaveCount(0);

  // 지도로 가면 메뉴에서 지도만 '지금 화면'이다(지도 주소가 홈 아래라도 홈은 아니다)
  await menu.getByRole('link', { name: '지도', exact: true }).click();
  await expect(page).toHaveURL(/\/home\/map$/);
  await expect(menu.locator('a[aria-current="page"]')).toHaveText(['지도']);

  await menu.getByRole('link', { name: '홈', exact: true }).click();
  await expect(page).toHaveURL(/\/home$/);
  await expect(menu.locator('a[aria-current="page"]')).toHaveText(['홈']);

  // 로그인하지 않고 [팔로우]를 누르면 고객 로그인이고, 로그인한 뒤에는 [샵 보기]로 돌아온다
  await shortcuts.getByRole('link', { name: '팔로우' }).click();
  await expect(page).toHaveURL(/\/login\?/);
  expect(new URL(page.url()).searchParams.get('next')).toBe('/home/favorites?tab=shops');
});

test('폰 홈의 [팔로우]를 누르면 팔로우한 샵의 매물이 샵마다 모여 보인다', async ({
  page,
  context,
  baseURL,
}) => {
  test.skip(test.info().project.name !== 'phone', '폰 배치');
  const [slotId] = await reservableSeedSlotIds();
  expect(slotId, '예약할 수 있는 시드 매물').toBeDefined();
  const shopName = await withDb(async (sql) => {
    const [row] = await sql<{ name: string }[]>`
      with followed as (
        insert into favorites (customer_id, shop_id)
        select c.id, s.shop_id
        from customers c
        join auth.users u on u.id = c.user_id
        cross join slots s
        where u.email = ${`${CUSTOMER}@seed.test`} and s.id = ${slotId}
        returning shop_id
      )
      select sh.name from shops sh join followed f on f.shop_id = sh.id`;
    return row.name;
  });

  await signInAs(context, CUSTOMER, baseURL!);
  await page.goto('/home');
  await page
    .getByRole('navigation', { name: '바로가기' })
    .getByRole('link', { name: '팔로우' })
    .click();
  await expect(page).toHaveURL(/\/home\/favorites\?tab=shops$/);
  await expect(
    page.getByRole('region', { name: '팔로우한 샵' }).getByRole('region', { name: shopName }),
  ).toBeVisible();
});

test('PC 홈: 위 메뉴에는 지도가 없고, 바로가기는 지도·미용실·네일·속눈썹이며, 관심 동네 상자는 오른쪽 칸에 있다', async ({
  page,
}) => {
  test.skip(test.info().project.name !== 'pc', 'PC 배치');
  await openHomeInDanwon(page);

  await expect(page.getByRole('navigation', { name: '고객 메뉴' }).getByRole('link')).toHaveText([
    '홈',
    '내 예약',
    '내 정보',
  ]);
  const shortcuts = page.getByRole('navigation', { name: '바로가기' });
  await expect(shortcuts.getByRole('link')).toHaveText(['지도', '미용실', '네일·속눈썹']);
  await expect(
    page
      .getByRole('complementary', { name: '지도·관심 동네·팔로우한 샵' })
      .getByText('관심 동네', { exact: true }),
  ).toBeVisible();

  await shortcuts.getByRole('link', { name: '지도' }).click();
  await expect(page).toHaveURL(/\/home\/map$/);
});
