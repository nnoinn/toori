import { expect, test, type Locator, type Page } from '@playwright/test';

import { RECENT_SEARCH_KEY, RECENT_SLOTS_KEY } from '@/features/recent/recent-records';

import { signInAs, withDb } from './support/seed';

// 고객 회원 탈퇴와 되살리기(C-106, #154, AUTH-17·AUTH-18·AUTH-20). 내 정보 > [회원 탈퇴]를 누르면 서버가 먼저 탈퇴할 수 있는지 본다.
// 탈퇴는 예약한 적이 없는 시드 고객 A로만 한다. 중간에 실패해도 afterEach가 탈퇴 전으로 돌린다.
// 고객 A의 시드 홀딩은 탈퇴하면 풀린다. 다른 E2E는 필요할 때 직접 홀딩하므로(holdAs) 되돌리지 않는다
const LEAVING = 'customer-a';
const LEAVING_EMAIL = 'customer-a@seed.test';
/** 이용 예정·방문 확인 중인 시드 예약이 있어서 탈퇴할 수 없는 고객 */
const BLOCKED = 'customer-b';
const COUPON_AMOUNT = 3000;

/** 이 기기에만 남는 기록(최근 본 매물, 최근 검색어). 탈퇴하면 로그아웃할 때처럼 지운다(AUTH-29) */
const RECENT_KEYS = [RECENT_SLOTS_KEY, RECENT_SEARCH_KEY];

/** 이 테스트가 고객 A에게 넣은 쿠폰. 끝나면 지운다 */
let couponId: string | null = null;

test.afterEach(async () => {
  const id = couponId;
  couponId = null;
  if (!id) return;
  await withDb(async (sql) => {
    await sql`delete from coupons where id = ${id}`;
    const [customer] = await sql<{ id: string }[]>`
      select c.id from customers c join auth.users u on u.id = c.user_id
      where u.email = ${LEAVING_EMAIL}`;
    await sql`update customers set withdrawn_at = null where id = ${customer.id}`;
    await sql`delete from account_withdrawals where customer_id = ${customer.id}`;
  });
});

test('탈퇴할 수 없는 이유를 보고 내 예약에 갔다 오면 예전 이유가 적힌 창이 남아 있지 않다', async ({
  page,
  context,
  baseURL,
}) => {
  await signInAs(context, BLOCKED, baseURL!);
  await page.goto('/me');
  const withdraw = page.getByRole('button', { name: '회원 탈퇴' });
  const blocked = page.getByRole('dialog', { name: '지금은 탈퇴할 수 없어요' });
  await clickUntilVisible(withdraw, blocked);
  await expect(blocked.getByRole('listitem').first()).toBeVisible();

  await blocked.getByRole('link', { name: '내 예약 보기' }).click();
  await expect(page).toHaveURL(/\/reservations$/);
  await customerMenu(page).getByRole('link', { name: '내 정보' }).click();
  await expect(page).toHaveURL(/\/me$/);
  // 창이 떠 있으면 창 밖의 버튼은 역할로 찾을 수 없다
  await expect(withdraw).toBeVisible();
  await expect(blocked).toHaveCount(0);
});

test('탈퇴하면 로그아웃되고, 같은 로그인으로 다시 들어와 되살리면 보던 화면으로 돌아오지만 없어진 쿠폰은 돌아오지 않는다', async ({
  page,
  context,
  baseURL,
}) => {
  couponId = await insertCoupon();
  await signInAs(context, LEAVING, baseURL!);

  // 1. 없어지는 쿠폰을 먼저 알려 주고, 한 번 더 물은 뒤 탈퇴한다
  await page.goto('/me');
  await page.evaluate(
    (keys) => keys.forEach((key) => localStorage.setItem(key, '[]')),
    RECENT_KEYS,
  );
  const notice = page.getByRole('dialog', { name: '회원 탈퇴' });
  await clickUntilVisible(page.getByRole('button', { name: '회원 탈퇴' }), notice);
  await expect(notice).toContainText('쿠폰 1장이 없어져요. 계정을 되살려도 돌아오지 않아요');
  await expect(notice).toContainText('30일 안에 같은 로그인으로 들어오면 계정을 되살릴 수 있어요');
  await notice.getByRole('button', { name: '다음' }).click();
  const confirm = page.getByRole('dialog', { name: '정말 탈퇴할까요?' });
  await confirm.getByRole('button', { name: '탈퇴하기' }).click();
  await expect(page).toHaveURL(new URL('/', baseURL).href);
  expect(await leavingState()).toEqual({ withdrawn: true, couponGone: true, restored: [false] });
  expect(
    await page.evaluate((keys) => keys.map((key) => localStorage.getItem(key)), RECENT_KEYS),
  ).toEqual([null, null]);

  // 2. 로그아웃돼서 내 정보는 로그인으로 보낸다
  await page.goto('/me');
  await expect(page).toHaveURL(/\/login\?/);

  // 3. 30일 안에 다시 로그인하면 새로 가입하는 대신 되살리기 화면이 나온다
  await signInAs(context, LEAVING, baseURL!);
  await page.goto('/me');
  await expect(page).toHaveURL(/\/restore\?next=%2Fme$/);
  await expect(page.getByRole('heading', { name: '탈퇴한 계정이 있어요' })).toBeVisible();
  await expect(page.getByText(/예약·결제 기록은 그대로 돌아와요/)).toBeVisible();

  // 4. 되살리면 보던 내 정보로 가고, 이름은 그대로, 쿠폰은 없다
  const restore = page.getByRole('button', { name: '계정 되살리기' });
  const profile = page.getByRole('form', { name: '내 정보 고치기' });
  await clickUntilVisible(restore, profile);
  await expect(page).toHaveURL(/\/me$/);
  await expect(profile.getByLabel('이름', { exact: true })).toHaveValue('샘플 김하나');
  await expect(page.getByRole('region', { name: '쿠폰' })).toContainText(
    '쓸 수 있는 쿠폰이 없어요',
  );
  expect(await leavingState()).toEqual({ withdrawn: false, couponGone: true, restored: [true] });
});

/** PC는 위, 폰은 아래에 있는 고객 메뉴 */
const customerMenu = (page: Page) => page.getByRole('navigation', { name: '고객 메뉴' });

/** 화면이 막 열려 버튼이 아직 동작하기 전에 누르면 클릭이 사라질 때가 있어서, 나올 때까지 다시 누른다(owner-withdraw.spec.ts와 같다) */
async function clickUntilVisible(button: Locator, shown: Locator) {
  await expect(async () => {
    if (!(await shown.isVisible())) await button.click({ timeout: 2_000 });
    await expect(shown).toBeVisible({ timeout: 2_000 });
  }).toPass({ timeout: 15_000 });
}

/** 고객 A에게 기한이 남은 안 쓴 쿠폰 한 장을 넣는다 */
async function insertCoupon(): Promise<string> {
  return withDb(async (sql) => {
    const [coupon] = await sql<{ id: string }[]>`
      insert into coupons (customer_id, amount, reason, issued_at, expires_at)
      select c.id, ${COUPON_AMOUNT}, 'owner_fault_compensation', now(), now() + interval '30 days'
      from customers c join auth.users u on u.id = c.user_id
      where u.email = ${LEAVING_EMAIL}
      returning id`;
    expect(coupon, '시드 고객 A의 쿠폰').toBeDefined();
    return coupon.id;
  });
}

/** 고객 A의 탈퇴 여부, 넣은 쿠폰이 없어졌는지, 탈퇴 기록마다 되살렸는지 */
async function leavingState() {
  return withDb(async (sql) => {
    const [customer] = await sql<{ id: string; withdrawn: boolean }[]>`
      select c.id, c.withdrawn_at is not null as withdrawn
      from customers c join auth.users u on u.id = c.user_id
      where u.email = ${LEAVING_EMAIL}`;
    const [coupon] = await sql<{ gone: boolean }[]>`
      select forfeited_at is not null as gone from coupons where id = ${couponId}`;
    const records = await sql<{ restored: boolean }[]>`
      select restored_at is not null as restored from account_withdrawals
      where customer_id = ${customer.id}`;
    return {
      withdrawn: customer.withdrawn,
      couponGone: coupon.gone,
      restored: records.map((record) => record.restored),
    };
  });
}
