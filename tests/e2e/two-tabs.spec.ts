import { expect, test, type Page } from '@playwright/test';

import { SIGNED_IN_USER_KEY } from '@/app/(customer)/account-watch';

import { signInAs } from './support/seed';

// 탭 두 개(AUTH-25, #1012 49번). 한 탭에서 로그아웃하거나 다른 계정으로 로그인하면, 열어 둔 다른 탭은 아무것도 누르지 않아도
// 새로 열려서 앞 계정의 이름·연락처·예약이 남지 않는다(src/app/(customer)/account-watch.ts)

/** 이 탭이 지금 로그인을 적을 때까지 기다린다. 그 뒤부터 다른 탭의 로그인이 바뀐 것을 안다 */
const waitUntilWatching = (page: Page) =>
  expect
    .poll(() => page.evaluate((key) => localStorage.getItem(key), SIGNED_IN_USER_KEY))
    .toBeTruthy();

test('한 탭에서 로그아웃하면 열어 둔 다른 탭의 내 정보도 로그인 화면으로 간다', async ({
  page,
  context,
  baseURL,
}) => {
  await signInAs(context, 'customer-c', baseURL!);
  await page.goto('/me');
  const profile = page.getByRole('form', { name: '내 정보 고치기' });
  await expect(profile).toBeVisible();
  await waitUntilWatching(page);

  const other = await context.newPage();
  await other.goto('/me');
  await other.getByRole('button', { name: '로그아웃', exact: true }).click();
  await expect(other).toHaveURL(`${baseURL}/`);

  await expect(page).toHaveURL(/\/login\?/);
  await expect(profile).toHaveCount(0);
});

test('한 탭에서 다른 계정으로 로그인하면 열어 둔 다른 탭도 지금 계정의 내 정보로 바뀐다', async ({
  page,
  context,
  baseURL,
}) => {
  await signInAs(context, 'customer-b', baseURL!);
  await page.goto('/me');
  const before = page.getByText('customer-b@seed.test');
  await expect(before).toBeVisible();
  await waitUntilWatching(page);

  // 간편 로그인 화면은 로봇이 누르지 않으므로(AUTH-07) 로그인 쿠키를 바꾸고 새 탭을 연다
  await signInAs(context, 'customer-c', baseURL!);
  const other = await context.newPage();
  await other.goto('/me');
  await expect(other.getByText('customer-c@seed.test')).toBeVisible();

  await expect(page.getByText('customer-c@seed.test')).toBeVisible();
  await expect(before).toHaveCount(0);
});
