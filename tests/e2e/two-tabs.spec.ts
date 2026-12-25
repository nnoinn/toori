import { expect, test, type Locator, type Page } from '@playwright/test';

import { SIGNED_IN_USER_KEY } from '@/components/ui/account-watch';

import { signInAs } from './support/seed';

// 탭 두 개(AUTH-25, #1012 49번, #1055). 한 탭에서 로그아웃하거나 다른 계정으로 로그인하면, 열어 둔 다른 탭은 아무것도 누르지 않아도
// 새로 열려서 앞 계정의 이름·연락처·예약이 남지 않는다(src/components/ui/account-watch.ts). 고객·원장님·운영자 화면이 같다

/** 이 탭이 지금 로그인을 적을 때까지 기다린다. 그 뒤부터 다른 탭의 로그인이 바뀐 것을 안다 */
const waitUntilWatching = (page: Page) =>
  expect
    .poll(() => page.evaluate((key) => localStorage.getItem(key), SIGNED_IN_USER_KEY))
    .toBeTruthy();

/** 로그아웃해서 첫 화면으로 간다. 화면이 막 열려 버튼이 아직 동작하기 전에 누르면 클릭이 사라질 때가 있어서, 갈 때까지 다시 누른다(owner-withdraw.spec.ts와 같다) */
async function signOut(page: Page, home: string, place: Page | Locator = page) {
  const button = place.getByRole('button', { name: '로그아웃', exact: true });
  await expect(async () => {
    if (page.url() !== home) await button.click({ timeout: 2_000 });
    await expect(page).toHaveURL(home, { timeout: 2_000 });
  }).toPass({ timeout: 15_000 });
}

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
  await signOut(other, `${baseURL}/`);

  await expect(page).toHaveURL(/\/login\?/);
  await expect(profile).toHaveCount(0);
});

test('한 탭에서 로그아웃하면 열어 둔 다른 탭의 원장님 화면도 로그인 화면으로 간다 (#1055)', async ({
  page,
  context,
  baseURL,
  isMobile,
}) => {
  test.skip(isMobile, '원장님 화면의 폰 배치는 사이클 5단계에서 만들어서, 그 전까지 PC에서만 본다');
  await signInAs(context, 'owner-a', baseURL!);
  await page.goto('/owner/account');
  const heading = page.getByRole('heading', { name: '내 계정', exact: true });
  await expect(heading).toBeVisible();
  await waitUntilWatching(page);

  const other = await context.newPage();
  await other.goto('/owner/account');
  // PC는 옆 메뉴에도 [로그아웃]이 있다. 내 계정 화면 안의 것을 누른다
  await signOut(other, `${baseURL}/`, other.getByRole('main'));

  await expect(page).toHaveURL(/\/login\?/);
  await expect(heading).toHaveCount(0);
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

test('운영자 화면을 열어 둔 채 다른 탭에서 고객으로 로그인하면 운영자 화면은 운영자 입구로 간다 (#1055)', async ({
  page,
  context,
  baseURL,
  isMobile,
}) => {
  test.skip(isMobile, '운영자 화면은 PC만 만든다');
  await signInAs(context, 'admin-a', baseURL!);
  await page.goto('/admin/users');
  const heading = page.getByRole('heading', { name: '회원', exact: true });
  await expect(heading).toBeVisible();
  await waitUntilWatching(page);

  await signInAs(context, 'customer-c', baseURL!);
  const other = await context.newPage();
  await other.goto('/me');
  await expect(other.getByText('customer-c@seed.test')).toBeVisible();

  await expect(page).toHaveURL(/\/admin\/login/);
  await expect(heading).toHaveCount(0);
});
