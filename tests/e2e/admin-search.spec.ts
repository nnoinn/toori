import { expect, test } from '@playwright/test';

import { signInAs, withDb } from './support/seed';

// 운영자 목록 검색(#1075, OPS-44): 문의·신고·입점 승인의 새 검색 칸에서 찾고, 탭을 바꿔도 검색어가 남는다.
// 무엇이 어떤 말로 찾아지는지는 목록마다 src/app/admin/**/queries.db.test.ts가 본다. 여기서는 화면이 이어지는지만 본다
const OWNER_EMAIL = 'owner-b@seed.test';
const CUSTOMER_EMAIL = 'customer-a@seed.test';
const ADMIN_EMAIL = 'admin-a@seed.test';

// 운영자 화면은 PC만 만든다(11/26 nnoinn, #592 3차 폰 크기 실행에서 건너뛴다)
test.skip(({ isMobile }) => isMobile, '운영자 화면은 PC만 만든다');

test('운영자가 신고와 문의, 입점 승인에서 검색하면 맞는 것만 보이고, 탭을 바꿔도 검색어가 남는다', async ({
  page,
  context,
  baseURL,
}) => {
  const key = `검색${Date.now()}`;
  const [shop] = await withDb(
    (sql) => sql<{ id: string; ownerId: string; name: string; number: string }[]>`
      select s.id, s.owner_id as "ownerId", s.name, s.business_registration_number as number
      from shops s join owners o on o.id = s.owner_id join auth.users u on u.id = o.user_id
      where u.email = ${OWNER_EMAIL}`,
  );
  expect(shop, `시드 샵 ${OWNER_EMAIL}`).toBeDefined();
  const [inquiry] = await withDb(
    (sql) => sql<{ id: string }[]>`
      insert into inquiries (owner_id, category, body)
      values (${shop.ownerId}, 'other', ${`${key} 띄어 쓴 문의`}) returning id`,
  );
  const [report] = await withDb(
    (sql) => sql<{ id: string }[]>`
      insert into reports (customer_id, shop_id, reason, status, handled_at, handled_by)
      select c.id, ${shop.id}, 'fake_info', 'dismissed', now(),
        (select id from auth.users where email = ${ADMIN_EMAIL})
      from customers c join auth.users u on u.id = c.user_id
      where u.email = ${CUSTOMER_EMAIL} returning id`,
  );

  try {
    await signInAs(context, 'admin-a', baseURL!);
    const main = page.getByRole('main');
    /** 보던 탭과 검색어가 주소에 남았는지. 주소에 적힌 순서는 보지 않는다 */
    const kept = (name: 'tab' | 'status', query: string) => (url: URL) =>
      url.searchParams.get(name) === 'all' && url.searchParams.get('q') === query;

    // 문의: 내용의 띄어쓰기와 달라도 찾고, 탭의 수도 찾은 수다
    await page.goto('/admin/inquiries');
    await main.getByRole('textbox', { name: '문의 검색' }).fill(`${key}띄어쓴문의`);
    await main.getByRole('button', { name: '검색', exact: true }).click();
    await expect(main.getByText('찾은 1건')).toBeVisible();
    await expect(main.getByRole('link', { name: `${key} 띄어 쓴 문의` })).toBeVisible();
    await main.getByRole('link', { name: '모두 1', exact: true }).click();
    await expect(page).toHaveURL(kept('tab', `${key}띄어쓴문의`));
    await expect(main.getByRole('textbox', { name: '문의 검색' })).toHaveValue(`${key}띄어쓴문의`);
    await expect(main.getByRole('link', { name: `${key} 띄어 쓴 문의` })).toBeVisible();

    // 신고: 처리한 신고는 모두 탭에서만 보인다. 검색해도 보던 탭에 그대로 있다
    const shopName = shop.name.replaceAll(' ', '');
    await page.goto('/admin/reports?tab=all');
    await main.getByRole('textbox', { name: '신고 검색' }).fill(shopName);
    await main.getByRole('button', { name: '검색', exact: true }).click();
    await expect(page).toHaveURL(kept('tab', shopName));
    await expect(main.getByRole('link', { name: shop.name, exact: true })).toBeVisible();
    await main.getByRole('textbox', { name: '신고 검색' }).fill(key);
    await main.getByRole('button', { name: '검색', exact: true }).click();
    await expect(main.getByText(`'${key}'에 맞는 신고가 없어요`)).toBeVisible();

    // 입점 승인: 사업자등록번호 전체로 찾고, 보던 탭에 그대로 있다(이 시드 샵은 승인 대기다)
    await page.goto('/admin/shops?status=all');
    await main.getByRole('textbox', { name: '입점 승인 검색' }).fill(shop.number);
    await main.getByRole('button', { name: '검색', exact: true }).click();
    await expect(page).toHaveURL(kept('status', shop.number));
    await expect(main.getByText('찾은 1곳')).toBeVisible();
    await expect(main.getByRole('link', { name: `${shop.name} 심사 화면` })).toBeVisible();
  } finally {
    await withDb(async (sql) => {
      await sql`delete from inquiries where id = ${inquiry.id}`;
      if (report) await sql`delete from reports where id = ${report.id}`;
    });
  }
});

// 검색 칸이 있는 목록 11개(OPS-44). 검색 칸을 새로 두면 여기에도 더한다
const SEARCH_LISTS = [
  '/admin/users?tab=customers',
  '/admin/users?tab=owners',
  '/admin/reservations?tab=reservations',
  '/admin/reservations?tab=slots',
  '/admin/reservations?tab=windows',
  '/admin/settlements?status=all',
  '/admin/disputes?status=all',
  '/admin/disputes/option-refunds?status=all',
  '/admin/shops?status=all',
  '/admin/reports?tab=all',
  '/admin/inquiries?tab=all',
];

test('주소의 검색어에 널 글자(%00)가 섞여도 목록마다 오류 화면 대신 나머지 글자로 찾는다', async ({
  page,
  context,
  baseURL,
}) => {
  await signInAs(context, 'admin-a', baseURL!);
  for (const list of SEARCH_LISTS) {
    await test.step(list, async () => {
      await page.goto(`${list}&q=${encodeURIComponent('없는말')}%00`);
      await expect(page.getByRole('main').locator('input[name="q"]')).toHaveValue('없는말');
    });
  }
});
