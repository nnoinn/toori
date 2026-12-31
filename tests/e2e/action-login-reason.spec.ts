import { expect, test } from '@playwright/test';

import { ownerShopId, signInAs, withDb } from './support/seed';

// 화면을 열어 둔 채 로그인이 풀리거나 고객으로 바뀐 뒤 버튼을 누르면(AUTH-35, #1224) 저장하지 않고 맞는 까닭을 알려 준다.
// 예전에는 src/proxy.ts가 버튼의 요청을 로그인 화면으로 돌려보내서 "연결을 확인하고 다시 눌러 주세요"가 나왔다.
// 다른 탭에서 로그아웃한 경우는 화면이 저절로 새로 열린다(two-tabs.spec.ts). 여기서는 이 화면의 쿠키만 바꾼다

const OWNER = 'owner-a';
const OWNER_EMAIL = `${OWNER}@seed.test`;
const TYPED = '로그인이 풀린 뒤에 고친 소개예요';

test.beforeEach(({ isMobile }) => {
  test.skip(
    isMobile,
    '원장님·운영자 화면의 폰 배치는 사이클 5단계에서 만들어서, 그 전까지 PC에서만 본다',
  );
});

const savedDescription = () =>
  withDb(async (sql) => {
    const [shop] = await sql<{ description: string | null }[]>`
      select description from shops where id = (${ownerShopId(sql, OWNER_EMAIL)})`;
    return shop.description;
  });

for (const { title, change, reason } of [
  { title: '로그인이 풀린', change: 'signed-out', reason: '다시 로그인해 주세요' },
  { title: '고객으로 바뀐', change: 'customer', reason: '원장님 계정으로 로그인해 주세요' },
] as const) {
  test(`${title} 뒤 원장님이 [저장]을 누르면 저장하지 않고 맞는 까닭을 알려 주고, 적던 글은 남는다`, async ({
    page,
    context,
    baseURL,
  }) => {
    const before = await savedDescription();
    await signInAs(context, OWNER, baseURL!);
    await page.goto('/owner/settings/shop');
    const description = page.getByLabel('고객에게 보여줄 샵 소개');
    // 화면이 준비되기 전에 넣으면 저장된 소개가 뒤에 남는다. 글자 수가 바뀔 때까지 다시 넣는다
    await expect(async () => {
      await description.fill(TYPED);
      await expect(page.getByText(`${TYPED.length} / 1000`)).toBeVisible({ timeout: 1_000 });
    }).toPass({ timeout: 15_000 });

    if (change === 'signed-out') await context.clearCookies();
    else await context.addCookies([{ name: 'account_mode', value: 'customer', url: baseURL! }]);
    await page.getByRole('main').getByRole('button', { name: '저장', exact: true }).click();

    await expect(page.getByText(reason)).toBeVisible();
    await expect(page).toHaveURL(/\/owner\/settings\/shop$/);
    await expect(description).toHaveValue(TYPED);
    expect(await savedDescription()).toBe(before);
  });
}

test('로그인이 풀린 뒤 운영자가 새 공지를 올리면 올리지 않고 맞는 까닭을 알려 준다', async ({
  page,
  context,
  baseURL,
}) => {
  const title = `로그인이 풀린 뒤 올린 공지 ${Date.now()}`;
  await signInAs(context, 'admin-a', baseURL!);
  await page.goto('/admin/notices');
  await page.getByRole('button', { name: '새 공지' }).click();
  const dialog = page.getByRole('dialog', { name: '새 공지' });
  await dialog.getByLabel('제목', { exact: true }).fill(title);
  await dialog.getByLabel('본문', { exact: true }).fill('올라가면 안 되는 공지예요');

  await context.clearCookies();
  await dialog.getByRole('button', { name: '올리기' }).click();

  await expect(dialog.getByRole('alert')).toHaveText('다시 로그인해 주세요');
  await expect(dialog.getByLabel('제목', { exact: true })).toHaveValue(title);
  const [{ count }] = await withDb(
    (sql) =>
      sql<{ count: number }[]>`select count(*)::int as count from notices where title = ${title}`,
  );
  expect(count).toBe(0);
});
