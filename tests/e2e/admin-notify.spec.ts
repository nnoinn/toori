import { expect, test } from '@playwright/test';

import { signInAs, withDb } from './support/seed';
import { loseNextReply } from './support/server-calls';

// 운영자 알림 보내기(A-109, NOTI-19·20, #1075 ⑥): 지역은 이름으로 찾아 고르고, [보내기]를 누르면 받을 사람 수를 보고
// 한 번 더 확인한 뒤에만 보낸다. 받을 사람 고르기와 보내는 규칙은 src/server/target-notify의 테스트가 본다.
// 다른 테스트의 손님에게 가지 않게, 아무도 쓰지 않는 동네의 손님을 넣고 끝나면 지운다. 두 테스트가 같이 돌아도 되게 동네를 나눈다
const JEONGSEON = '51770';
const YEONGWOL = '51750';
const PYEONGCHANG = '51760';

// 운영자 화면은 PC만 만든다(11/26 nnoinn, #592 3차 폰 크기 실행에서 건너뛴다)
test.skip(({ isMobile }) => isMobile, '운영자 화면은 PC만 만든다');

/** 관심 동네가 code인 손님 한 명을 넣고 로그인 번호를 돌려준다 */
async function insertCustomer(code: string): Promise<string> {
  const [row] = await withDb(
    (sql) => sql<{ userId: string }[]>`
      with person as (insert into profiles (id) values (gen_random_uuid()) returning id),
      customer as (
        insert into customers (user_id, name, nickname)
        select id, '알림손님', '알림손님' from person returning id, user_id
      )
      insert into interest_areas (customer_id, sigungu_code)
      select id, ${code} from customer
      returning (select user_id from customer) as "userId"`,
  );
  return row.userId;
}

async function removeCustomers(userIds: string[]) {
  await withDb(async (sql) => {
    await sql`delete from notifications where user_id = any(${userIds})`;
    await sql`
      delete from interest_areas where customer_id in (
        select id from customers where user_id = any(${userIds})
      )`;
    await sql`delete from customers where user_id = any(${userIds})`;
    await sql`delete from profiles where id = any(${userIds})`;
  });
}

/** 그 손님들이 그 제목의 알림을 몇 개씩 받았는지. 손님을 넣은 순서대로 */
async function receivedBy(userIds: string[], title: string): Promise<number[]> {
  const rows = await withDb(
    (sql) => sql<{ userId: string; count: number }[]>`
      select user_id as "userId", count(*)::int as count from notifications
      where user_id = any(${userIds}) and payload->>'title' = ${title} group by user_id`,
  );
  return userIds.map((id) => rows.find((row) => row.userId === id)?.count ?? 0);
}

test('운영자가 지역을 찾아 골라 [보내기]를 누르면 받을 사람 수를 묻고, 그사이 수가 바뀌면 보내지 않고 다시 묻는다', async ({
  page,
  context,
  baseURL,
}) => {
  const title = `지역 알림 ${Date.now()}`;
  const userIds = [await insertCustomer(JEONGSEON), await insertCustomer(YEONGWOL)];

  try {
    await signInAs(context, 'admin-a', baseURL!);
    await page.goto('/admin/notify');
    const main = page.getByRole('main');
    const dialog = page.getByRole('dialog');
    const send = main.getByRole('button', { name: '보내기', exact: true });
    const search = main.getByRole('textbox', { name: '지역 검색' });
    const found = main.getByRole('list', { name: '찾은 지역' });
    const chosen = main.getByRole('list', { name: '고른 지역' }).getByRole('listitem');

    // 1. 칸을 누르면 모든 지역이 나오고, 적으면 맞는 지역만 남는다. 여러 곳을 고르고 하나씩 뺄 수 있다
    await search.click();
    await expect(found.getByRole('button', { name: '정선군' })).toBeVisible();
    await expect(found.getByRole('button', { name: '영월군' })).toBeVisible();
    await search.fill('없는동네');
    await expect(main.getByText('맞는 지역이 없어요', { exact: false })).toBeVisible();
    await search.fill('정선');
    await found.getByRole('button', { name: '정선군' }).click();
    await search.fill('강원 영월');
    await found.getByRole('button', { name: '영월군' }).click();
    await expect(chosen).toHaveText([/^정선군/, /^영월군/]);
    await search.press('Escape');
    await expect(found).toBeHidden();
    await expect(search).toHaveValue('');
    await main.getByRole('button', { name: '영월군 빼기' }).click();
    await expect(chosen).toHaveText([/^정선군/]);

    // 2. 내용을 적지 않고 누르면 창 대신 까닭이 나온다
    await send.click();
    await expect(main.getByRole('alert')).toHaveText('제목을 적어 주세요');
    await expect(dialog).toBeHidden();

    // 3. 다 적고 누르면 받을 사람 수를 보고 한 번 더 묻는다. 닫으면 보내지 않는다
    await main.getByLabel('제목').fill(title);
    await expect(main.getByRole('alert')).toBeHidden();
    await main.getByLabel('본문').fill('정선군 손님에게만 보내요');
    await send.click();
    await expect(dialog.getByRole('heading', { name: '1명에게 알림을 보낼까요?' })).toBeVisible();
    await expect(dialog).toContainText('고객, 정선군');
    await dialog.getByRole('button', { name: '닫기' }).first().click();
    await expect(dialog).toBeHidden();
    expect(await receivedBy(userIds, title)).toEqual([0, 0]);

    // 4. 창을 연 사이에 받을 사람이 늘면 보내지 않고 새 수로 다시 묻는다
    await send.click();
    await expect(dialog.getByRole('heading', { name: '1명에게 알림을 보낼까요?' })).toBeVisible();
    userIds.push(await insertCustomer(JEONGSEON));
    await dialog.getByRole('button', { name: '보내기', exact: true }).click();
    await expect(dialog.getByRole('heading', { name: '2명에게 알림을 보낼까요?' })).toBeVisible();
    await expect(dialog.getByRole('alert')).toContainText('아직 보내지 않았어요. 지금은 2명');
    expect(await receivedBy(userIds, title)).toEqual([0, 0, 0]);

    // 5. 다시 [보내기]를 눌러야 간다. 고른 지역의 손님만 한 번씩 받는다
    await dialog.getByRole('button', { name: '보내기', exact: true }).click();
    await expect(dialog).toBeHidden();
    await expect(main.getByText('2명에게 보냈어요', { exact: false })).toBeVisible();
    expect(await receivedBy(userIds, title)).toEqual([1, 0, 1]);
  } finally {
    await removeCustomers(userIds);
  }
});

test('보냈는데 답만 끊기면 창을 그대로 두고 안내하고, 다시 눌러도 두 번 보내지 않는다', async ({
  page,
  context,
  baseURL,
}) => {
  const title = `끊긴 알림 ${Date.now()}`;
  const userIds = [await insertCustomer(PYEONGCHANG)];

  try {
    await signInAs(context, 'admin-a', baseURL!);
    await page.goto('/admin/notify');
    const main = page.getByRole('main');
    const dialog = page.getByRole('dialog');
    await main.getByRole('textbox', { name: '지역 검색' }).fill('평창');
    await main.getByRole('list', { name: '찾은 지역' }).getByRole('button').click();
    await main.getByLabel('제목').fill(title);
    await main.getByLabel('본문').fill('답이 끊겨도 한 번만 가요');
    await main.getByRole('button', { name: '보내기', exact: true }).click();
    await expect(dialog.getByRole('heading', { name: '1명에게 알림을 보낼까요?' })).toBeVisible();

    await loseNextReply(page, 'sendId');
    await dialog.getByRole('button', { name: '보내기', exact: true }).click();
    await expect(dialog.getByRole('alert')).toContainText('결과를 받지 못했어요');
    await expect.poll(() => receivedBy(userIds, title)).toEqual([1]);

    await dialog.getByRole('button', { name: '보내기', exact: true }).click();
    await expect(main.getByRole('alert')).toContainText('이미 보낸 알림이에요');
    expect(await receivedBy(userIds, title)).toEqual([1]);
  } finally {
    await removeCustomers(userIds);
  }
});
