import { expect, test } from '@playwright/test';

import { ownerShopId, signInAs, withDb } from './support/seed';

// 알림 보내기와 목록을 한 메뉴로(#1075 ⑥, OPS-55): 왼쪽 메뉴 하나에서 두 탭을 오가고, 화면 위에는 종이 없다.
// 목록의 거르기와 정렬(OPS-60): 화면이 이어지는지만 본다. 조건마다 무엇이 나오는지는 src/app/admin/notifications/queries.db.test.ts가 본다.
// 수를 세는 법은 src/server/admin/notification-issues-store.db.test.ts가 본다
const TITLE = '알림';

// 운영자 화면은 PC만 만든다(11/26 nnoinn, #592 3차 폰 크기 실행에서 건너뛴다)
test.skip(({ isMobile }) => isMobile, '운영자 화면은 PC만 만든다');

test('운영자가 알림 메뉴 하나에서 보내기와 목록을 오가고, 목록 탭에 보내지 못한 알림 수가 보인다', async ({
  page,
  context,
  baseURL,
}) => {
  const key = `test:admin-tab:${Date.now()}`;
  await withDb(
    (sql) => sql`
      insert into notifications (user_id, account_type, event, channel, dedupe_key, payload, status)
      select id, 'customer', 'test.admin_tab', 'web_push', ${key},
             ${sql.json({ title: key, body: '내용', url: '/' })}, 'failed'
      from auth.users where email = 'customer-a@seed.test'`,
  );

  try {
    await signInAs(context, 'admin-a', baseURL!);
    const main = page.getByRole('main');
    const tabs = main.getByRole('navigation', { name: TITLE, exact: true });
    const menu = page.getByRole('link', { name: TITLE, exact: true });

    // 첫 화면: 메뉴는 하나이고, 화면 위쪽에 알림 종이 없다
    await page.goto('/admin');
    await expect(menu).toHaveCount(1);
    await expect(menu).not.toHaveAttribute('aria-current', 'page');
    await expect(page.getByRole('button', { name: /^알림/ })).toHaveCount(0);

    // 메뉴를 누르면 보내기가 열린다
    await menu.click();
    await expect(page).toHaveURL(/\/admin\/notify$/);
    await expect(main.getByRole('heading', { name: TITLE, exact: true })).toBeVisible();
    await expect(tabs.getByRole('link', { name: '보내기', exact: true })).toHaveAttribute(
      'aria-current',
      'page',
    );
    await expect(menu).toHaveAttribute('aria-current', 'page');

    // 목록 탭: 탭의 수와 '보내지 못함'의 수가 같고, 방금 넣은 알림이 보인다. 메뉴는 계속 켜져 있다
    await tabs.getByRole('link', { name: /^목록 [1-9][\d,]*$/ }).click();
    await expect(page).toHaveURL((url) => url.pathname === '/admin/notifications');
    await expect(main.getByText(key)).toBeVisible();
    await expect(menu).toHaveAttribute('aria-current', 'page');
    const failed = main.getByRole('link', { name: /^보내지 못함 [\d,]+$/ });
    const count = (await failed.innerText()).replace('보내지 못함', '').trim();
    await expect(tabs.getByRole('link', { name: `목록 ${count}`, exact: true })).toHaveAttribute(
      'aria-current',
      'page',
    );
  } finally {
    await withDb((sql) => sql`delete from notifications where dedupe_key = ${key}`);
  }
});

test('운영자가 알림 목록을 검색어와 받는 사람, 이유로 한 번에 거르고, 종류를 바꿔도 고른 조건이 남는다. 이유는 보내지 못함에만 있다', async ({
  page,
  context,
  baseURL,
}) => {
  const OWNER_EMAIL = 'owner-b@seed.test';
  const key = `test:admin-filter:${Date.now()}`;
  const failedTitle = `${key}:failed`;
  const noDeviceTitle = `${key}:no_device`;
  const [shop] = await withDb(
    (sql) =>
      sql<{ name: string }[]>`select name from shops where id = (${ownerShopId(sql, OWNER_EMAIL)})`,
  );
  await withDb(
    (sql) => sql`
      insert into notifications (user_id, account_type, event, channel, dedupe_key, payload, status, error)
      select u.id, 'owner', 'test.admin_filter', 'web_push', n.title,
             jsonb_build_object('title', n.title, 'body', '내용', 'url', '/owner'), n.status, n.error
      from auth.users u
      cross join (values (${failedTitle}, 'failed', 'expired'), (${noDeviceTitle}, 'no_device', null))
        as n (title, status, error)
      where u.email = ${OWNER_EMAIL}`,
  );

  try {
    await signInAs(context, 'admin-a', baseURL!);
    const main = page.getByRole('main');
    const search = main.getByRole('textbox', { name: '알림 검색' });
    const recipient = main.getByLabel('받는 사람', { exact: true });
    const reason = main.getByLabel('이유', { exact: true });
    const show = main.getByRole('button', { name: '보기', exact: true });
    const createdHead = main.getByRole('columnheader', { name: '생긴 시각' });
    const noDeviceTab = main.getByRole('link', { name: /^기기 없음 [\d,]+$/ });

    // 1. 검색어를 적고 [검색]을 누르지 않은 채 받는 사람과 이유를 골라 [보기]를 눌러도 셋 다 걸린다
    await page.goto('/admin/notifications');
    await search.fill(shop.name);
    await recipient.selectOption({ label: '원장님·매니저·디자이너' });
    await reason.selectOption({ label: '구독 끝남' });
    await show.click();
    await expect(main.getByText(/^찾은 [\d,]+건$/)).toBeVisible();
    await expect(main.getByText(failedTitle)).toBeVisible();
    await expect(recipient).toHaveValue('owner');
    await expect(reason).toHaveValue('expired');

    // 2. 표 제목을 누르면 오래된 것부터 본다. '기기 없음'으로 옮겨도 검색어와 받는 사람, 정렬이 남고 이유 칸은 없다
    await createdHead.getByRole('link').click();
    await expect(createdHead).toHaveAttribute('aria-sort', 'ascending');
    await noDeviceTab.click();
    await expect(noDeviceTab).toHaveAttribute('aria-current', 'page');
    await expect(createdHead).toHaveAttribute('aria-sort', 'ascending');
    await expect(search).toHaveValue(shop.name);
    await expect(recipient).toHaveValue('owner');
    await expect(reason).toHaveCount(0);

    // 3. 받는 사람을 고객으로 바꾸면 나오지 않고, [거르기 지우기]를 누르면 검색어만 남아서 다시 나온다
    await recipient.selectOption({ label: '고객' });
    await show.click();
    // [보기]는 화면을 새로 연다. 여는 사이에는 줄이 없으니 안내가 뜬 것을 먼저 본다
    await expect(main.getByText(`'${shop.name}'에 맞는 알림이 없어요`)).toBeVisible();
    await expect(main.getByText(noDeviceTitle)).toHaveCount(0);
    await main.getByRole('link', { name: '거르기 지우기' }).click();
    await expect(recipient).toHaveValue('');
    await expect(search).toHaveValue(shop.name);
    await createdHead.getByRole('link').click();
    await expect(createdHead).toHaveAttribute('aria-sort', 'descending');
    await expect(main.getByText(noDeviceTitle)).toBeVisible();
  } finally {
    await withDb(
      (sql) =>
        sql`delete from notifications where dedupe_key in ${sql([failedTitle, noDeviceTitle])}`,
    );
  }
});
