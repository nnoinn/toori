import { expect, test } from '@playwright/test';

import { signInAs, withDb } from './support/seed';

// 손님 알림함(/notifications, #371). 빈 알림함의 [매물 보러 가기]와, 펼친 알림이 다녀와도 남는지 본다(#1012).
// 알림은 알림 표에만 직접 넣고(보내지 않는다) 앞뒤로 지운다. 원장님 알림함도 같은 부품(notification-inbox.tsx)이다
const CUSTOMER = 'customer-c';
const TITLE = 'E2E 알림';
const COUNT = 45;

/** 손님 알림함에 알림을 넣는다. 01번이 가장 최근이고 1분씩 오래된 것이다 */
async function addNotifications(names: string[]) {
  const now = Date.now();
  await withDb(async (sql) => {
    const [user] = await sql<{ id: string }[]>`
      select id from auth.users where email = ${`${CUSTOMER}@seed.test`}`;
    const rows = names.map((name, index) => ({
      user_id: user.id,
      account_type: 'customer',
      event: 'reservation.confirmed',
      channel: 'web_push',
      dedupe_key: `e2e:notification-inbox:${name}`,
      payload: sql.json({ title: `${TITLE} ${name}`, body: '', url: '/me' }),
      status: 'sent',
      created_at: new Date(now - index * 60 * 1000),
    }));
    await sql`insert into notifications ${sql(rows)}`;
  });
}

async function clearNotifications() {
  await withDb(
    (sql) => sql`
      delete from notifications
      where account_type = 'customer'
        and user_id = (select id from auth.users where email = ${`${CUSTOMER}@seed.test`})`,
  );
}

test.beforeEach(clearNotifications);
test.afterEach(clearNotifications);

test('받은 알림이 없으면 [매물 보러 가기]를 눌러 홈으로 간다', async ({
  page,
  context,
  baseURL,
}) => {
  await signInAs(context, CUSTOMER, baseURL!);
  await page.goto('/notifications');
  await expect(page.getByText('최근 90일 동안 받은 알림이 없어요')).toBeVisible();
  await page.getByRole('link', { name: '매물 보러 가기', exact: true }).click();
  await expect(page).toHaveURL(/\/home$/);
});

test('[더 보기]로 펼친 알림 하나를 보고 돌아와도 펼친 알림과 보던 자리가 그대로고, 그사이 온 알림도 보인다', async ({
  page,
  context,
  baseURL,
}) => {
  await addNotifications(
    Array.from({ length: COUNT }, (_, index) => String(index + 1).padStart(2, '0')),
  );
  await signInAs(context, CUSTOMER, baseURL!);
  await page.goto('/notifications');

  const rows = page.getByRole('listitem').filter({ hasText: TITLE });
  const row = (name: string) => rows.filter({ hasText: `${TITLE} ${name}` });
  const more = page.getByRole('button', { name: '더 보기', exact: true });
  await expect(rows).toHaveCount(20);
  await more.click();
  await expect(rows).toHaveCount(40);
  await more.click();
  await expect(rows).toHaveCount(COUNT);
  await expect(more).toHaveCount(0);

  await expect(row('33').getByText('안 읽음')).toHaveCount(1);
  await row('33').getByRole('link').click();
  await expect(page).toHaveURL(/\/me$/);
  await addNotifications(['새로 온 것']);
  await page.goBack();

  // 그사이 온 알림이 보이면 목록을 새로 받은 것이다
  await expect(row('새로 온 것')).toHaveCount(1);
  await expect(rows).toHaveCount(COUNT + 1);
  await expect(row('33')).toBeInViewport();
  await expect(row('33').getByText('안 읽음')).toHaveCount(0);
});
