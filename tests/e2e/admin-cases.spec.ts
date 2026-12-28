import { expect, test } from '@playwright/test';

import { signInAs, withDb } from './support/seed';

// 이의제기·신고·문의를 한 화면으로(#1075 ④, OPS-49): 홈 카드에서 탭으로 가고, 탭을 옮겨도 검색어와 왼쪽 메뉴 표시가 남는다.
// 문의를 유형과 보낸 사람으로 걸렀다가 거르기만 지운다(OPS-53).
// 수를 세는 법은 src/app/admin/cases/queries.db.test.ts가 본다
const TITLE = '이의제기·신고·문의';
const OWNER_EMAIL = 'owner-b@seed.test';

// 운영자 화면은 PC만 만든다(11/26 nnoinn, #592 3차 폰 크기 실행에서 건너뛴다)
test.skip(({ isMobile }) => isMobile, '운영자 화면은 PC만 만든다');

test('운영자가 홈 카드에서 문의 탭을 열고, 탭을 옮겨도 검색어와 메뉴 표시가 남는다', async ({
  page,
  context,
  baseURL,
}) => {
  const key = `탭${Date.now()}`;
  const made = await withDb(
    (sql) => sql<{ id: string }[]>`
      insert into inquiries (owner_id, category, body)
      select o.id, 'other', text.body
      from owners o join auth.users u on u.id = o.user_id
      cross join (values (${`${key} 문의`}), (${'다른 문의'})) as text(body)
      where u.email = ${OWNER_EMAIL} returning id`,
  );
  expect(made, `시드 원장님 ${OWNER_EMAIL}`).toHaveLength(2);
  const [{ open }] = await withDb(
    (sql) => sql<{ open: number }[]>`
      select count(*)::int as open from inquiries where status = 'open'`,
  );

  try {
    await signInAs(context, 'admin-a', baseURL!);
    const main = page.getByRole('main');
    const tabs = main.getByRole('navigation', { name: TITLE });
    const menu = page.getByRole('link', { name: TITLE, exact: true });
    const search = (name: string) => main.getByRole('textbox', { name });

    // 홈: 카드 한 장에 종류마다 수가 있고, 줄을 누르면 그 탭이 열린다
    await page.goto('/admin');
    await expect(menu).not.toHaveAttribute('aria-current', 'page');
    await main.getByRole('link', { name: /^문의.*건$/ }).click();
    await expect(page).toHaveURL(/\/admin\/inquiries$/);
    await expect(tabs.getByRole('link', { name: `문의 ${open}`, exact: true })).toHaveAttribute(
      'aria-current',
      'page',
    );
    await expect(menu).toHaveAttribute('aria-current', 'page');

    // 검색해도 탭의 수는 처리할 수 그대로다
    await search('문의 검색').fill(key);
    await main.getByRole('button', { name: '검색', exact: true }).click();
    await expect(main.getByText('찾은 1건')).toBeVisible();
    await expect(tabs.getByRole('link', { name: `문의 ${open}`, exact: true })).toBeVisible();

    // 거르기를 고르면 검색어와 모두 맞는 것만 나오고, 거르기만 지울 수 있다(OPS-53). 탭의 수는 그대로다
    const sender = main.getByLabel('보낸 사람');
    const category = main.getByLabel('유형');
    const view = main.getByRole('button', { name: '보기', exact: true });
    const none = main.getByText(`'${key}'에 맞는 문의가 없어요`);
    await sender.selectOption({ label: '고객' });
    await view.click();
    await expect(none).toBeVisible();
    await sender.selectOption({ label: '원장님·매니저·디자이너' });
    await view.click();
    await expect(main.getByRole('link', { name: '거르기 지우기' })).toBeVisible();
    await expect(main.getByText('찾은 1건')).toBeVisible();
    await category.selectOption({ label: '오류 신고' });
    await view.click();
    await expect(none).toBeVisible();
    await expect(sender.locator('option:checked')).toHaveText('원장님·매니저·디자이너');
    await expect(tabs.getByRole('link', { name: `문의 ${open}`, exact: true })).toBeVisible();
    await main.getByRole('link', { name: '거르기 지우기' }).click();
    await expect(main.getByText('찾은 1건')).toBeVisible();
    await expect(category).toHaveValue('');
    await expect(sender).toHaveValue('');
    await expect(search('문의 검색')).toHaveValue(key);

    // 탭을 옮겨도 검색어가 남고 왼쪽 메뉴는 계속 켜져 있다
    for (const [tab, box, path, empty] of [
      ['이의제기', '이의제기 검색', '/admin/disputes', '이의제기가'],
      ['옵션 환불 신청', '옵션 환불 신청 검색', '/admin/disputes/option-refunds', '신청이'],
      ['신고', '신고 검색', '/admin/reports', '신고가'],
    ]) {
      await tabs.getByRole('link', { name: new RegExp(`^${tab} \\d+$`) }).click();
      await expect(page).toHaveURL((url) => url.pathname === path);
      await expect(search(box)).toHaveValue(key);
      await expect(main.getByText(`'${key}'에 맞는 ${empty} 없어요`)).toBeVisible();
      await expect(menu).toHaveAttribute('aria-current', 'page');
    }

    // 문의 상세에서도 메뉴가 켜져 있다
    await tabs.getByRole('link', { name: /^문의 \d+$/ }).click();
    await main.getByRole('link', { name: `${key} 문의` }).click();
    await expect(page).toHaveURL(new RegExp(`/admin/inquiries/(${made[0].id}|${made[1].id})$`));
    await expect(menu).toHaveAttribute('aria-current', 'page');
  } finally {
    await withDb(
      (sql) => sql`delete from inquiries where id = any(${made.map((row) => row.id)}::uuid[])`,
    );
  }
});
