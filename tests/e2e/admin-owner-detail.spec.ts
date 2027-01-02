import { expect, test } from '@playwright/test';

import { signInAs, withDb } from './support/seed';

// 운영자 원장님 회원 상세(A-102, #1075, OPS-40): 문의의 보낸 사람과 회원 목록에서 열리고, 샵 상세와 서로 오간다.
// 원장님·디자이너·샵이 없는 계정이 무엇을 보여 주는지는 src/app/admin/users/owner-queries.db.test.ts,
// [번호 보기]의 권한은 contact-actions.test.ts가 본다. 여기서는 화면이 이어지는지와, 누를 때마다 기록이 남는지(점검 73번)를 본다
const OWNER_EMAIL = 'owner-b@seed.test';
const NO_SHOP_EMAIL = 'noshop-a@seed.test';
const DESIGNER_EMAIL = 'designer-doyun@seed.test';
/** 자기 샵이 없는 계정의 [이력 보기](점검 72번) */
const NO_HISTORY = '이 계정이 원장님인 샵이 없어서 이력이 없어요';

// 운영자 화면은 PC만 만든다(11/26 nnoinn, #592 3차 폰 크기 실행에서 건너뛴다)
test.skip(({ isMobile }) => isMobile, '운영자 화면은 PC만 만든다');

/** 시드 원장님 쪽 계정 하나. 샵이 없으면 shop 칸이 null이다 */
async function seedOwner(email: string) {
  const [row] = await withDb(
    (sql) => sql<{ id: string; name: string; shopId: string | null; shopName: string | null }[]>`
      select o.id, o.name, s.id as "shopId", s.name as "shopName"
      from owners o join auth.users u on u.id = o.user_id left join shops s on s.owner_id = o.id
      where u.email = ${email} and o.withdrawn_at is null`,
  );
  expect(row, `시드 계정 ${email}`).toBeDefined();
  return row;
}

test('원장님이 보낸 문의에서 보낸 사람을 누르면 회원 상세가 열리고, 샵 상세와 오간다', async ({
  page,
  context,
  baseURL,
}) => {
  const owner = await seedOwner(OWNER_EMAIL);
  const [inquiry] = await withDb(
    (sql) => sql<{ id: string }[]>`
      insert into inquiries (owner_id, category, body)
      values (${owner.id}, 'other', '회원 상세 E2E 문의') returning id`,
  );

  try {
    await signInAs(context, 'admin-a', baseURL!);
    await page.goto(`/admin/inquiries/${inquiry.id}`);
    await page.getByRole('main').getByRole('link', { name: owner.shopName! }).first().click();
    await expect(page).toHaveURL(new RegExp(`/admin/users/owners/${owner.id}$`));
    await expect(page.getByRole('heading', { name: '원장님 정보', level: 1 })).toBeVisible();

    // 이메일은 가려져 있다가 [번호 보기]를 누르면 보인다
    await expect(page.getByText(OWNER_EMAIL)).toHaveCount(0);
    await expect(page.getByText('ow****@seed.test')).toBeVisible();
    await page.getByRole('button', { name: '번호 보기' }).click();
    await expect(page.getByText(OWNER_EMAIL)).toBeVisible();

    await page.getByRole('link', { name: '샵 상세 보기' }).click();
    await expect(page).toHaveURL(new RegExp(`/admin/shops/${owner.shopId}$`));
    await page.getByRole('link', { name: '회원 정보 보기' }).click();
    await expect(page).toHaveURL(new RegExp(`/admin/users/owners/${owner.id}$`));
  } finally {
    await withDb((sql) => sql`delete from inquiries where id = ${inquiry.id}`);
  }
});

test('회원 목록의 샵이 없는 원장님도 상세가 열리고 끝난 연결이 보인다', async ({
  page,
  context,
  baseURL,
}) => {
  const account = await seedOwner(NO_SHOP_EMAIL);
  expect(account.shopId).toBeNull();

  await signInAs(context, 'admin-a', baseURL!);
  await page.goto(`/admin/users?${new URLSearchParams({ tab: 'owners', q: account.name })}`);
  await page.getByRole('link', { name: `${account.name} 상세` }).click();
  await expect(page).toHaveURL(new RegExp(`/admin/users/owners/${account.id}$`));
  await expect(page.getByText('샵 없음', { exact: true })).toBeVisible();
  await expect(page.getByText('연결된 샵이 없어요')).toBeVisible();
  await expect(page.getByRole('table', { name: '끝난 연결' })).toBeVisible();

  await page.getByRole('link', { name: '이력 보기' }).click();
  await expect(page).toHaveURL(new RegExp(`/admin/users/owners/${account.id}/history$`));
  await expect(page.getByText(NO_HISTORY)).toBeVisible();
});

test('디자이너 상세: [번호 보기]는 새로고침하면 다시 가려지고 누를 때마다 운영자 기록에 남는다. [이력 보기]도 오류 없이 열린다', async ({
  page,
  context,
  baseURL,
}) => {
  const designer = await seedOwner(DESIGNER_EMAIL);
  expect(designer.shopId).toBeNull();
  const countReveals = () =>
    withDb(async (sql) => {
      const [row] = await sql<{ count: number }[]>`
        select count(*)::int as count from admin_access_logs
        where action = 'contact_reveal' and target_type = 'owner' and target_id = ${designer.id}`;
      return row.count;
    });
  const before = await countReveals();

  await signInAs(context, 'admin-a', baseURL!);
  await page.goto(`/admin/users/owners/${designer.id}`);
  for (const times of [1, 2]) {
    await expect(page.getByText(DESIGNER_EMAIL)).toHaveCount(0);
    await page.getByRole('button', { name: '번호 보기' }).click();
    await expect(page.getByText(DESIGNER_EMAIL)).toBeVisible();
    expect(await countReveals()).toBe(before + times);
    await page.reload();
  }

  await page.getByRole('link', { name: '이력 보기' }).click();
  await expect(page.getByText(NO_HISTORY)).toBeVisible();

  // 운영자 기록에서 누가 언제 봤는지 본다
  await page.goto('/admin/logs?tab=access&kind=contact_reveal&target=owner');
  const rows = page.getByRole('row').filter({ hasText: designer.name });
  await expect(rows).toHaveCount(before + 2);
  await expect(rows.first()).toContainText('샘플 운영자 A');
  await expect(rows.first()).toContainText('연락처 보기');
});
