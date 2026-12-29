import { expect, test, type Page } from '@playwright/test';

import { SIGNED_IN_USER_KEY } from '@/components/ui/account-watch';
import { RECENT_SEARCH_KEY, RECENT_SLOTS_KEY } from '@/features/recent/recent-records';

import { reservableSeedSlotIds, signInAs, withDb } from './support/seed';
import { signOut } from './support/sign-out';

// 탭 두 개(AUTH-25, #1012 49번, #1055). 한 탭에서 로그아웃하거나 다른 계정으로 로그인하면, 열어 둔 다른 탭은 아무것도 누르지 않아도
// 새로 열려서 앞 계정의 이름·연락처·예약이 남지 않는다(src/components/ui/account-watch.ts). 고객·원장님·운영자 화면이 같다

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
  await signOut(other, `${baseURL}/`);

  await expect(page).toHaveURL(/\/login\?/);
  await expect(profile).toHaveCount(0);
});

test('한 탭에서 로그아웃하면 최근 본 매물과 최근 검색어가 지워지고, 매물을 열어 둔 다른 탭이 새로 열려도 다시 남지 않는다', async ({
  page,
  context,
  baseURL,
}) => {
  const recentRecords = () =>
    page.evaluate(
      (keys) => keys.map((key) => localStorage.getItem(key)),
      [RECENT_SLOTS_KEY, RECENT_SEARCH_KEY],
    );
  const [slotId] = await reservableSeedSlotIds();
  expect(slotId, '예약할 수 있는 시드 매물').toBeDefined();
  await signInAs(context, 'customer-c', baseURL!);
  await page.goto(`/slots/${slotId}`);
  await expect.poll(recentRecords).toEqual([expect.stringContaining(slotId), null]);
  await waitUntilWatching(page);

  const other = await context.newPage();
  await other.goto('/me');
  await other.evaluate((key) => localStorage.setItem(key, '["커트"]'), RECENT_SEARCH_KEY);
  const reopened = page.waitForEvent('load');
  await signOut(other, `${baseURL}/`);

  // 매물 상세는 로그인하지 않아도 볼 수 있어서, 로그아웃한 모습으로 그 자리에 새로 열린다
  await reopened;
  await page.waitForLoadState('networkidle');
  await expect(page).toHaveURL(new RegExp(`/slots/${slotId}$`));
  expect(await recentRecords()).toEqual([null, null]);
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

test('한 탭에서 같은 사람이 고객으로 계속하면 열어 둔 다른 탭의 원장님 화면은 로그인 화면으로 가고, 원장님으로 계속하면 보던 화면으로 돌아온다 (#1034 99번)', async ({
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

  // 로그아웃하지 않고 로그인 화면에서 고객 쪽으로 바꾼다(고객 계정이 없으면 고객 가입 화면)
  const other = await context.newPage();
  await other.goto('/login?mode=customer');
  let reopened = 0;
  other.on('request', (request) => {
    if (request.isNavigationRequest() && request.frame() === other.mainFrame()) reopened += 1;
  });
  await other.getByRole('button', { name: /^고객으로 (계속|시작)하기$/ }).click();
  await expect(other).not.toHaveURL(/\/login/);

  await expect(page).toHaveURL(/\/login\?mode=owner/);
  await expect(heading).toHaveCount(0);
  // 쪽을 바꾼 탭은 새 화면을 이미 받았으므로 다시 열지 않는다
  expect(reopened).toBe(0);
  await page.getByRole('button', { name: /^원장님으로 (계속|시작)하기$/ }).click();
  await expect(page).toHaveURL(/\/owner\/account$/);
  await expect(heading).toBeVisible();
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

test.describe('같은 계정으로 탭 두 개에서 내 정보를 고치기 (#1012)', () => {
  const EMAIL = 'customer-c@seed.test';
  type Profile = { nickname: string; phone: string };

  const readProfile = () =>
    withDb(async (sql) => {
      const [profile] = await sql<Profile[]>`
        select c.nickname, c.phone from customers c join auth.users u on u.id = c.user_id
        where u.email = ${EMAIL}`;
      return profile;
    });

  /** 고치기 전 값. 끝나면 되돌린다 */
  let before: Profile | null = null;
  test.beforeEach(async () => {
    before = await readProfile();
  });
  test.afterEach(async () => {
    if (!before) return;
    const { nickname, phone } = before;
    await withDb(async (sql) => {
      await sql`
        update customers set nickname = ${nickname}, phone = ${phone}
        where user_id = (select id from auth.users where email = ${EMAIL})`;
    });
  });

  const profileForm = (page: Page) => page.getByRole('form', { name: '내 정보 고치기' });

  /** 한 칸을 고쳐 저장한다. 화면이 막 열려 아직 동작하기 전에 적으면 [저장]이 켜지지 않으므로, 켜질 때까지 다시 적는다 */
  async function saveField(page: Page, label: string, value: string) {
    const form = profileForm(page);
    const field = form.getByLabel(label, { exact: true });
    const save = form.getByRole('button', { name: '저장' });
    await expect(async () => {
      await field.fill('');
      await field.fill(value);
      await expect(save).toBeEnabled({ timeout: 2_000 });
    }).toPass({ timeout: 15_000 });
    await save.click();
    await expect(form.getByRole('status')).toHaveText('저장했어요');
  }

  test('한 탭에서 번호를 바꾼 뒤 예전 번호가 보이는 다른 탭에서 닉네임만 고쳐도 새 번호가 그대로다', async ({
    page,
    context,
    baseURL,
  }) => {
    await signInAs(context, 'customer-c', baseURL!);
    await page.goto('/me');
    const other = await context.newPage();
    await other.goto('/me');

    await saveField(other, '연락처', '01000000009');
    await expect(profileForm(page).getByLabel('연락처')).toHaveValue(before!.phone);
    await saveField(page, '닉네임', '두 탭 손님');

    await expect(profileForm(page).getByLabel('연락처')).toHaveValue('010-0000-0009');
    expect(await readProfile()).toEqual({ nickname: '두 탭 손님', phone: '010-0000-0009' });
  });
});
