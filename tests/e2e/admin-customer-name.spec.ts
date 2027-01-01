import { expect, type Page, test } from '@playwright/test';

import { signInAs, withDb } from './support/seed';

// 운영자가 고객 상세에서 손님 이름을 고친다(#1248, OPS-63). 손님이 문의로 요청하면 운영자가 사유를 남기고 고친다.
// 이름 규칙과 사유 검사는 src/server/admin/customer-name.test.ts, 저장과 처리 기록은 customer-name-store.db.test.ts가 본다.
// 여기서는 창이 막힌 이유를 보여 주고 적던 것을 남기는지, 고친 이름이 화면과 운영자 기록에 보이는지 본다.
// 손님 한 명을 DB에 바로 넣고 테스트가 끝나면 지운다(처리 기록은 지울 수 없어서 남는다)

// 운영자 화면은 PC만 만든다(11/26 nnoinn, #592 3차 폰 크기 실행에서 건너뛴다)
test.skip(({ isMobile }) => isMobile, '운영자 화면은 PC만 만든다');

const REASON = '개명했다고 문의로 요청함';

async function withCustomer(name: string, run: (customerId: string) => Promise<void>) {
  const userId = crypto.randomUUID();
  const customerId = await withDb(async (sql) => {
    await sql`insert into profiles (id) values (${userId})`;
    const [row] = await sql<{ id: string }[]>`
      insert into customers (user_id, name, nickname) values (${userId}, ${name}, 'E2E닉네임') returning id`;
    return row.id;
  });
  try {
    await run(customerId);
  } finally {
    await withDb(async (sql) => {
      await sql`delete from customers where id = ${customerId}`;
      await sql`delete from profiles where id = ${userId}`;
    });
  }
}

const editButton = (page: Page) => page.getByRole('button', { name: '이름 고치기' });

test('고객 이름을 사유와 함께 고치면 고객 정보와 운영자 기록에 보이고, 사유에 이름을 적으면 막는다', async ({
  page,
  context,
  baseURL,
}) => {
  const key = Date.now();
  const [before, after] = [`김하나${key}`, `김두리${key}`];
  await withCustomer(before, async (customerId) => {
    await signInAs(context, 'admin-a', baseURL!);
    await page.goto(`/admin/users/customers/${customerId}`);
    await editButton(page).click();
    const dialog = page.getByRole('dialog');
    const save = dialog.getByRole('button', { name: '고치기', exact: true });

    // 1. 새 이름 칸에는 지금 이름이 들어 있고, 이름을 바꾸고 사유를 적어야 누를 수 있다
    await expect(dialog.getByLabel('새 이름')).toHaveValue(before);
    await dialog.getByLabel('사유').fill(`${before} 님이 개명함`);
    await expect(save).toBeDisabled();
    await dialog.getByLabel('새 이름').fill(after);

    // 2. 사유에 이름이 있으면 막고, 적던 것은 남는다
    await save.click();
    await expect(dialog.getByRole('alert')).toContainText('사유에서 손님 이름을 빼 주세요');
    await expect(dialog.getByLabel('새 이름')).toHaveValue(after);

    // 3. 사유를 고쳐 저장하면 창이 닫히고 새 이름이 보인다
    await dialog.getByLabel('사유').fill(REASON);
    await save.click();
    await expect(dialog).toBeHidden();
    await expect(page.getByText(after, { exact: true })).toBeVisible();
    await expect(page.getByText(before)).toHaveCount(0);

    // 4. 운영자 기록의 처리 기록에 무엇을 왜 했는지 남는다
    await page.goto('/admin/logs?tab=actions');
    const row = page.getByRole('row').filter({ hasText: after });
    await expect(row).toContainText('고객 이름 고침');
  });
});

test('창을 연 사이 이름이 바뀌면 덮어쓰지 않고, 새로고침하면 바뀐 이름을 보고 다시 고친다. 탈퇴한 고객에게는 버튼이 없다', async ({
  page,
  context,
  baseURL,
}) => {
  const key = Date.now();
  const [before, other, after] = [`이하나${key}`, `이세나${key}`, `이두리${key}`];
  await withCustomer(before, async (customerId) => {
    await signInAs(context, 'admin-a', baseURL!);
    await page.goto(`/admin/users/customers/${customerId}`);
    await editButton(page).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByLabel('새 이름').fill(after);
    await dialog.getByLabel('사유').fill(REASON);

    await withDb((sql) => sql`update customers set name = ${other} where id = ${customerId}`);
    await dialog.getByRole('button', { name: '고치기', exact: true }).click();
    await expect(dialog.getByRole('alert')).toContainText('그사이 이름이 바뀌었어요');
    const [row] = await withDb(
      (sql) => sql<{ name: string }[]>`select name from customers where id = ${customerId}`,
    );
    expect(row.name).toBe(other);

    await dialog.getByRole('button', { name: '새로고침' }).click();
    await expect(dialog.getByText(other)).toBeVisible();
    await expect(dialog.getByLabel('새 이름')).toHaveValue(after);
    await expect(dialog.getByLabel('사유')).toHaveValue(REASON);
    await dialog.getByRole('button', { name: '고치기', exact: true }).click();
    await expect(dialog).toBeHidden();
    await expect(page.getByText(after, { exact: true })).toBeVisible();

    await withDb((sql) => sql`update customers set withdrawn_at = now() where id = ${customerId}`);
    await page.reload();
    await expect(page.getByText(after, { exact: true })).toBeVisible();
    await expect(editButton(page)).toHaveCount(0);
  });
});
