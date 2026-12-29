import { expect, type Page, test } from '@playwright/test';

import { PUBLISH_PAUSED_MESSAGE } from '@/server/shops/publish-pause-message';

import { ownerShopId, signInAs, withDb } from './support/seed';

// 역할이나 샵 상태 때문에 볼 수 없는 원장님 화면 (#1034 96번, S-415 권한 표, S-102, MEMBER-26).
// - 디자이너·매니저: 메뉴에 없는 화면의 주소를 직접 열면 "접근 권한이 없어요"
// - 샵이 없는 계정: 어느 원장님 화면을 열어도 고르는 화면(/owner/start)
// - 심사 중·반려·게시가 멈춘 샵: 매물 등록에서 왜 못 하는지와 지금 할 수 있는 것
// 시드 계정으로 화면을 열기만 한다. 디자이너가 있는 샵(m)의 상태만 DB에서 잠깐 바꾸고 끝나면 되돌린다.
// 디자이너가 자기 예약만 보는 것은 owner-role-screens, 매니저가 매장 설정을 저장하는 것은 owner-manager-settings가 본다
const STAFF_SHOP_OWNER_EMAIL = 'owner-m@seed.test';
const PAUSE_REASON = 'E2E 게시 멈춤';

/** 원장님만 여는 화면 */
const OWNER_ONLY = [
  '/owner/settings/business',
  '/owner/settings/payout',
  '/owner/settlements',
  '/owner/stats',
  '/owner/account/history',
];
/** 원장님과 매니저가 여는 화면 */
const MANAGER_TOO = [
  '/owner/settings',
  '/owner/settings/shop',
  '/owner/settings/menu',
  '/owner/settings/designers',
  '/owner/settings/images',
];

test.skip(
  ({ isMobile }) => isMobile,
  '원장님 화면의 폰 배치는 사이클 5단계에서 만들어서, 그 전까지 PC에서만 본다',
);

async function restoreStaffShop() {
  await withDb(
    (sql) => sql`
      update shops
      set status = 'approved', publish_paused_at = null, publish_paused_reason = null,
        publish_paused_code = null
      where id = (${ownerShopId(sql, STAFF_SHOP_OWNER_EMAIL)})`,
  );
}

test.afterEach(restoreStaffShop);

const main = (page: Page) => page.getByRole('main');
const noAccess = (page: Page) => page.getByRole('heading', { name: '접근 권한이 없어요' });

/** 볼 수 없는 화면: 주소를 직접 열면 막히고, 그 화면으로 가는 메뉴도 없다 */
async function expectNoAccess(page: Page, role: '디자이너' | '매니저', paths: string[]) {
  for (const path of paths) {
    await test.step(path, async () => {
      await page.goto(path);
      await expect(noAccess(page)).toBeVisible();
      await expect(
        main(page).getByRole('link', { name: '대시보드로', exact: true }),
      ).toHaveAttribute('href', '/owner');
      const menu = page.getByRole('complementary', { name: `${role} 메뉴` });
      await expect(menu).toBeVisible();
      await expect(menu.locator(`a[href="${path}"]`)).toHaveCount(0);
    });
  }
}

test('디자이너가 매장 설정·정산·통계·계정 이력의 주소를 직접 열면 모두 접근 권한이 없다고 나온다', async ({
  page,
  context,
  baseURL,
}) => {
  await signInAs(context, 'designer-jisu', baseURL!, { mode: 'owner' });
  await expectNoAccess(page, '디자이너', [...MANAGER_TOO, ...OWNER_ONLY]);
});

test('매니저가 사업자 정보·정산 계좌·정산·통계·계정 이력의 주소를 직접 열면 접근 권한이 없다고 나오고, 매장 설정의 나머지는 열린다', async ({
  page,
  context,
  baseURL,
}) => {
  await signInAs(context, 'manager-m', baseURL!, { mode: 'owner' });
  await expectNoAccess(page, '매니저', OWNER_ONLY);
  for (const path of MANAGER_TOO) {
    await page.goto(path);
    await expect(main(page).getByRole('heading', { level: 1 }), path).toBeVisible();
    await expect(noAccess(page), path).toHaveCount(0);
  }
});

test('샵이 없는 계정이 원장님 화면의 주소를 직접 열면 어느 것이든 고르는 화면으로 간다', async ({
  page,
  context,
  baseURL,
}) => {
  await signInAs(context, 'noshop-c', baseURL!, { mode: 'owner' });
  for (const path of [
    '/owner',
    '/owner/schedule',
    '/owner/slots/new',
    '/owner/slots/partial-close',
    '/owner/inquiries',
    '/owner/notifications',
    '/owner/account',
    ...MANAGER_TOO,
    ...OWNER_ONLY,
  ]) {
    await page.goto(path);
    await expect(page, path).toHaveURL(/\/owner\/start$/);
  }
  await expect(page.getByRole('link', { name: '내 샵 입점 신청하기' })).toBeVisible();
});

/** 매물 등록 화면의 막힌 안내: 제목, 이유, 지금 할 수 있는 것 하나 */
async function expectBlockedCreate(
  page: Page,
  guide: { title: string; reason: string; link: { name: string; href: string } },
) {
  await page.goto('/owner/slots/new');
  await expect(main(page).getByText(guide.title, { exact: true })).toBeVisible();
  await expect(main(page).getByText(guide.reason, { exact: true })).toBeVisible();
  const links = main(page).getByRole('link');
  await expect(links).toHaveText([guide.link.name]);
  await expect(links).toHaveAttribute('href', guide.link.href);
}

const NOT_APPROVED = '입점 승인 후에 매물을 올릴 수 있어요';

test('심사 중인 샵은 매물 등록 메뉴가 잠기고, 주소로 열면 원장님·매니저에게는 먼저 등록할 것을, 디자이너에게는 승인 대기라고만 알린다', async ({
  page,
  context,
  baseURL,
}) => {
  await withDb(
    (sql) => sql`
      update shops set status = 'pending'
      where id = (${ownerShopId(sql, STAFF_SHOP_OWNER_EMAIL)})`,
  );
  const forManager = {
    title: NOT_APPROVED,
    reason: '지금은 승인 대기 상태예요. 기다리는 동안 샵 정보와 메뉴를 먼저 등록해 주세요.',
    link: { name: '매장 설정으로', href: '/owner/settings' },
  };

  // 원장님: 시드에 심사 중인 샵이 있다. 대시보드에 기다리는 중이라고 나온다
  await signInAs(context, 'owner-b', baseURL!);
  await page.goto('/owner');
  await expect(main(page).getByText('입점 승인을 기다리고 있어요', { exact: true })).toBeVisible();
  const menu = page.getByRole('complementary', { name: '원장님 메뉴' });
  await expect(menu.getByText('입점 승인 후에 등록할 수 있어요')).toBeVisible();
  await expect(menu.locator('a[href="/owner/slots/new"]')).toHaveCount(0);
  await expectBlockedCreate(page, forManager);

  await context.clearCookies();
  await signInAs(context, 'manager-m', baseURL!, { mode: 'owner' });
  await expectBlockedCreate(page, forManager);

  await context.clearCookies();
  await signInAs(context, 'designer-jisu', baseURL!, { mode: 'owner' });
  await expectBlockedCreate(page, {
    title: NOT_APPROVED,
    reason: '지금은 승인 대기 상태예요.',
    link: { name: '대시보드로', href: '/owner' },
  });
});

test('반려된 샵의 원장님이 매물 등록을 주소로 열면 사유와 다시 신청하는 버튼이 보이고, 누르면 사업자 정보가 열린다', async ({
  page,
  context,
  baseURL,
}) => {
  await signInAs(context, 'owner-c', baseURL!);
  const [shop] = await withDb(
    (sql) => sql<{ status: string; reason: string }[]>`
      select status, rejection_reason as reason from shops
      where id = (${ownerShopId(sql, 'owner-c@seed.test')})`,
  );
  expect(shop.status, '시드 원장님 C 샵은 반려된 샵이다').toBe('rejected');
  await expectBlockedCreate(page, {
    title: NOT_APPROVED,
    reason: `입점 신청이 반려됐어요. 사유: ${shop.reason}`,
    link: { name: '사업자 정보 고치고 다시 신청하기', href: '/owner/settings/business' },
  });
  await main(page).getByRole('link', { name: '사업자 정보 고치고 다시 신청하기' }).click();
  await expect(page).toHaveURL(/\/owner\/settings\/business$/);
  await expect(page.getByRole('heading', { level: 1, name: '사업자 정보' })).toBeVisible();
});

test('게시가 멈춘 샵은 매물 등록에서 멈췄다는 안내와 문의할 곳이 보이고, 올려 둔 매물은 대시보드에 그대로 보인다', async ({
  page,
  context,
  baseURL,
}) => {
  await withDb(
    (sql) => sql`
      update shops
      set publish_paused_at = now(), publish_paused_reason = ${PAUSE_REASON},
        publish_paused_code = 'owner_request'
      where id = (${ownerShopId(sql, STAFF_SHOP_OWNER_EMAIL)})`,
  );
  await signInAs(context, 'manager-m', baseURL!, { mode: 'owner' });
  await expectBlockedCreate(page, {
    title: '새 매물 등록이 잠시 멈췄어요',
    reason: PUBLISH_PAUSED_MESSAGE,
    link: { name: '대시보드로', href: '/owner' },
  });
  // 운영자가 직접 쓴 메모는 보이지 않는다
  await expect(page.getByText(PAUSE_REASON)).toHaveCount(0);
  await main(page).getByRole('link', { name: '대시보드로', exact: true }).click();
  await expect(page.getByRole('tab', { name: /^전체 [1-9]\d*$/ })).toBeVisible();
});
