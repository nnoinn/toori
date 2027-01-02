import { expect, test } from '@playwright/test';

import { signInAs, withDb } from './support/seed';

// 운영자 문의 답변(A-116, INQUIRY-04)과 탈퇴한 사람의 문의(3-1 점검 80번, #1023).
// 탈퇴한 계정에는 답변 알림이 가지 않으므로 화면도 그렇게 알려 주고, 답변은 한 번 보내면 칸이 사라진다.
// 글은 가장 긴 2,000자로 넣어 화면이 옆으로 밀리지 않는지도 같이 본다
const NAME = 'E2E탈퇴문의';
const LONG_BODY = `${'w'.repeat(1000)}\n${'가'.repeat(999)}`;
const LONG_ANSWER = `${'https://example.com/'.repeat(50)}\n${'나'.repeat(999)}`;

// 운영자 화면은 PC만 만든다(11/26 nnoinn, #592 3차 폰 크기 실행에서 건너뛴다)
test.skip(({ isMobile }) => isMobile, '운영자 화면은 PC만 만든다');

test('탈퇴한 사람의 문의: 탈퇴라고 보이고 알림이 가지 않는다고 알려 준다. 답변은 한 번 보내면 남고 다시 보낼 수 없다', async ({
  page,
  context,
  baseURL,
}) => {
  const { userId, inquiryId } = await withDb(async (sql) => {
    const [profile] = await sql<{ id: string }[]>`
      insert into profiles (id) values (gen_random_uuid()) returning id`;
    const [customer] = await sql<{ id: string }[]>`
      insert into customers (user_id, name, nickname, withdrawn_at)
      values (${profile.id}, ${NAME}, ${NAME}, now()) returning id`;
    const [inquiry] = await sql<{ id: string }[]>`
      insert into inquiries (customer_id, category, body)
      values (${customer.id}, 'other', ${LONG_BODY}) returning id`;
    return { userId: profile.id, inquiryId: inquiry.id };
  });
  const isWiderThanWindow = () =>
    page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);

  try {
    await signInAs(context, 'admin-a', baseURL!);
    await page.goto(`/admin/inquiries/${inquiryId}`);
    const main = page.getByRole('main');
    await expect(main.getByRole('link', { name: NAME })).toBeVisible();
    await expect(main.getByText('탈퇴', { exact: true })).toBeVisible();
    await expect(main.getByText('탈퇴한 계정이라 답변해도 알림이 가지 않아요')).toBeVisible();
    expect(await isWiderThanWindow()).toBe(false);

    const answer = main.getByRole('textbox', { name: '답변' });
    const send = main.getByRole('button', { name: '답변 보내기' });
    // 화면이 준비되기 전에 넣은 글은 사라질 수 있어서 버튼이 켜질 때까지 다시 넣는다
    await expect(async () => {
      await answer.fill(LONG_ANSWER);
      await expect(send).toBeEnabled({ timeout: 1000 });
    }).toPass();
    await send.click();
    const dialog = page.getByRole('dialog', { name: '답변을 보낼까요?' });
    await expect(dialog).toContainText('탈퇴한 계정이라 알림은 가지 않아요');
    await dialog.getByRole('button', { name: '보내기' }).click();

    await expect(main.getByText('답변 완료')).toBeVisible();
    await expect(answer).toHaveCount(0);
    await page.reload();
    await expect(main.getByText('답변 완료')).toBeVisible();
    await expect(send).toHaveCount(0);
    expect(await isWiderThanWindow()).toBe(false);

    const [saved] = await withDb(
      (sql) => sql<{ answer: string; alerts: number }[]>`
        select answer, (select count(*)::int from notifications where user_id = ${userId}) as alerts
        from inquiries where id = ${inquiryId}`,
    );
    expect(saved).toEqual({ answer: LONG_ANSWER, alerts: 0 });
  } finally {
    await withDb(async (sql) => {
      await sql`delete from inquiries where id = ${inquiryId}`;
      await sql`delete from notifications where user_id = ${userId}`;
      await sql`delete from customers where user_id = ${userId}`;
      await sql`delete from profiles where id = ${userId}`;
    });
  }
});
