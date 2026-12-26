import { expect, test, type Page } from '@playwright/test';

import { signInAs, withDb } from './support/seed';

// 관심 동네(C-601, NOTI-26). 시드 고객 C로 내 정보를 탭 두 개에 열어 두고 하나씩 고른다.
// 예전에는 화면이 아는 목록을 통째로 저장해서, 나중에 고른 탭이 먼저 고른 동네를 지웠다(#1012).
// 시드 고객은 관심 동네가 없다. 테스트가 남긴 동네는 끝나면 지운다
const CUSTOMER = 'customer-c';
const EMAIL = `${CUSTOMER}@seed.test`;

function cleanUp() {
  return withDb(async (sql) => {
    await sql`
      delete from interest_areas where customer_id in (
        select c.id from customers c join auth.users u on u.id = c.user_id
        where u.email = ${EMAIL})`;
  });
}

test.beforeEach(cleanUp);
test.afterEach(cleanUp);

const savedAreas = () =>
  withDb(async (sql) => {
    const rows = await sql<{ sigungu_code: string }[]>`
      select a.sigungu_code
      from interest_areas a
        join customers c on c.id = a.customer_id
        join auth.users u on u.id = c.user_id
      where u.email = ${EMAIL}
      order by 1`;
    return rows.map((row) => row.sigungu_code);
  });

/** 고른 동네 칩. 저장하는 동안에는 잠겨 있다 */
const pickedArea = (page: Page, name: string) => page.getByRole('button', { name: `${name} 빼기` });

/** [동네 더하기]를 펼쳐 동네를 누른다. 화면이 막 열려 아직 동작하기 전에 누르면 펼쳐지지 않으므로, 펼쳐질 때까지 다시 누른다 */
async function pickArea(page: Page, name: string) {
  const areas = page.getByRole('region', { name: '지금 영업하는 동네' });
  await expect(async () => {
    if (!(await areas.isVisible())) {
      await page.getByRole('button', { name: '동네 더하기' }).click({ timeout: 2_000 });
    }
    await expect(areas).toBeVisible({ timeout: 2_000 });
  }).toPass({ timeout: 15_000 });
  await areas.getByRole('button', { name }).click();
}

test('탭 두 개에서 관심 동네를 하나씩 고르면 둘 다 남고, 한쪽에서 뺀 동네만 빠진다', async ({
  page,
  context,
  baseURL,
}) => {
  await signInAs(context, CUSTOMER, baseURL!);
  await page.goto('/me');
  const other = await context.newPage();
  await other.goto('/me');

  await pickArea(other, '안산시 단원구');
  await expect(pickedArea(other, '안산시 단원구')).toBeEnabled();
  await expect(pickedArea(page, '안산시 단원구')).toHaveCount(0);

  // 단원구를 모르는 탭에서 상록구를 고른다
  await pickArea(page, '안산시 상록구');
  await expect(pickedArea(page, '안산시 상록구')).toBeEnabled();
  await expect(pickedArea(page, '안산시 단원구')).toBeVisible();
  expect(await savedAreas()).toEqual(['41271', '41273']);

  // 상록구를 모르는 탭에서 단원구를 뺀다
  await pickedArea(other, '안산시 단원구').click();
  await expect(pickedArea(other, '안산시 상록구')).toBeEnabled();
  await expect(pickedArea(other, '안산시 단원구')).toHaveCount(0);
  expect(await savedAreas()).toEqual(['41271']);
});
