import { expect, test } from '@playwright/test';

import { reservableSeedSlotIds, signInAs, withDb } from './support/seed';

// 샵 팔로우(C-211, 예전 이름 찜·관심 샵. 12/19 회의 #932에서 샵은 '팔로우', 매물은 '관심'). 매물 상세의 [팔로우]를 누르면
// [팔로우 중]으로 바뀌고 관심 화면 [샵 보기](팔로우한 샵)에 그 샵이 나오며, 다시 누르면 빠진다.
// 시드 고객 C는 팔로우한 샵이 없다(시드가 지운다). 테스트가 남긴 팔로우는 끝나면 지운다
const CUSTOMER = 'customer-c';

async function clearFavorites() {
  await withDb(async (sql) => {
    await sql`
      delete from favorites
      where customer_id in (
        select c.id from customers c join auth.users u on u.id = c.user_id
        where u.email = ${`${CUSTOMER}@seed.test`}
      )`;
  });
}

test.beforeEach(clearFavorites);
test.afterEach(clearFavorites);

test('매물 상세의 [팔로우]를 누르면 [팔로우 중]으로 바뀌고 관심 화면 [샵 보기]에 그 샵이 나오며, 다시 누르면 빠진다', async ({
  page,
  context,
  baseURL,
}) => {
  await signInAs(context, CUSTOMER, baseURL!);
  const [slotId] = await reservableSeedSlotIds();
  expect(slotId, '예약할 수 있는 시드 매물').toBeDefined();
  const shopName = await withDb(async (sql) => {
    const [row] = await sql<{ name: string }[]>`
      select sh.name from slots s join shops sh on sh.id = s.shop_id where s.id = ${slotId}`;
    return row.name;
  });

  // 홈 바로가기 이름도 '관심'이다
  await page.goto('/home');
  await expect(
    page.getByRole('navigation', { name: '바로가기' }).getByRole('link', { name: '관심' }),
  ).toBeVisible();

  // 버튼 글자가 상태를 말한다: [팔로우] → 누르면 [팔로우 중]
  await page.goto(`/slots/${slotId}`);
  const follow = page.getByRole('button', { name: '팔로우', exact: true });
  const following = page.getByRole('button', { name: '팔로우 중', exact: true });
  await expect(follow).toBeVisible();
  await follow.click();
  await expect(following).toBeEnabled();
  await expect(follow).toBeHidden();

  await page.goto('/home/favorites?tab=shops');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('관심');
  const list = page.getByRole('region', { name: '팔로우한 샵' });
  await expect(list.getByRole('region', { name: shopName })).toBeVisible();

  // 다시 열어도 [팔로우 중]이고, 누르면 [팔로우]로 돌아온다
  await page.goto(`/slots/${slotId}`);
  await expect(following).toBeVisible();
  await following.click();
  await expect(follow).toBeEnabled();
  await expect(following).toBeHidden();

  await page.goto('/home/favorites?tab=shops');
  await expect(page.getByText('아직 팔로우한 샵이 없어요')).toBeVisible();
});
