import { expect, test } from '@playwright/test';

import { signInAs, withDb } from './support/seed';

// 매물 목록의 새 매물 알림 권유(C-208, NOTI-27). 시드 고객 C로 맞는 매물이 없는 목록에서 [새 매물 알림 받기]와 동의까지 누른다.
// 폰은 매물이 없을 때만 빈 화면 아래에, PC는 오른쪽 칸에 늘 있다. 그래서 두 크기 모두 보이게 없는 검색어로 연다.
// 시드 고객은 관심 동네와 선택 동의가 없다. 테스트가 남긴 것은 끝나면 지운다
const CUSTOMER = 'customer-c';
const EMAIL = `${CUSTOMER}@seed.test`;
const AREA = { code: '41271', label: '안산시 상록구' };
const NO_MATCH = 'E2E없는매물';

test.beforeEach(cleanUp);
test.afterEach(cleanUp);

test('매물이 없는 목록에서 [새 매물 알림 받기]를 누르면 그 동네가 관심 동네가 되고, 동의까지 하면 내 정보에도 켜져 있다', async ({
  page,
  context,
  baseURL,
}) => {
  await signInAs(context, CUSTOMER, baseURL!);
  await page.goto(`/home/list?region=${AREA.code}&q=${encodeURIComponent(NO_MATCH)}`);
  await expect(page.getByText(`'${NO_MATCH}'에 맞는 매물이 없어요`)).toBeVisible();

  // 화면이 막 열려 아직 동작하기 전에 누르면 누름이 사라질 때가 있어서 등록될 때까지 다시 누른다(이미 있는 동네는 그대로 둔다)
  const watch = page.getByRole('button', { name: '새 매물 알림 받기' });
  const watching = page.getByRole('status').filter({ hasText: '관심 동네로 등록된 동네예요' });
  await expect(async () => {
    if (await watch.isVisible()) await watch.click({ timeout: 1000 });
    await expect(watching).toBeVisible({ timeout: 3000 });
  }).toPass();
  expect(await saved()).toEqual({ areas: [AREA.code], agreed: false });

  // 광고성 알림이라 동의가 없으면 이 자리에서 받는다
  await page.getByRole('button', { name: '동의하고 알림 받기' }).click();
  await expect(
    page.getByRole('status').filter({ hasText: '새 매물 알림 수신 동의 처리가 끝났어요' }),
  ).toBeVisible();
  await expect(page.getByRole('button', { name: '동의하고 알림 받기' })).toHaveCount(0);
  expect(await saved()).toEqual({ areas: [AREA.code], agreed: true });

  // 내 정보에도 그 동네와 켜진 스위치가 보인다
  await page.goto('/me');
  await expect(page.getByRole('button', { name: `${AREA.label} 빼기` })).toBeVisible();
  await expect(
    page.getByRole('switch', { name: '관심 동네·팔로우한 샵 새 매물 알림 받기' }),
  ).toBeChecked();
});

function saved() {
  return withDb(async (sql) => {
    const areas = await sql<{ code: string }[]>`
      select a.sigungu_code as code from interest_areas a
      join customers c on c.id = a.customer_id
      join auth.users u on u.id = c.user_id
      where u.email = ${EMAIL}`;
    const agreements = await sql`
      select 1 from terms_agreements t join auth.users u on u.id = t.user_id
      where u.email = ${EMAIL} and t.account_type = 'customer' and t.terms_type = 'interest_alert'
        and t.withdrawn_at is null`;
    return { areas: areas.map(({ code }) => code), agreed: agreements.length > 0 };
  });
}

async function cleanUp() {
  await withDb(async (sql) => {
    await sql`
      delete from interest_areas where customer_id in (
        select c.id from customers c join auth.users u on u.id = c.user_id where u.email = ${EMAIL})`;
    await sql`
      delete from terms_agreements
      where account_type = 'customer' and terms_type = 'interest_alert'
        and user_id = (select id from auth.users where email = ${EMAIL})`;
  });
}
