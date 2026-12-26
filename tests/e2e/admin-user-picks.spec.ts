import { expect, test } from './support/zz-dialog-measure';

import { signInAs, withDb } from './support/seed';

// 운영자 회원 목록(A-102·A-109 ③, NOTI-21, 12/23 nnoinn): 번호 쪽으로 모두 보고, 쪽을 넘겨도 고른 사람이 남고,
// 머리 줄 체크 칸은 이 쪽만이 아니라 모든 쪽의 사람을 고른다.
// 고른 수 계산은 src/app/admin/users/user-picks.test.ts, 목록 읽기는 queries.db.test.ts가 본다.
// 여기서는 쪽을 넘기는 동안 화면이 고른 것을 잊지 않는지 본다. 알림은 보내지 않는다.
// 손님 25명을 DB에 바로 넣고 테스트가 끝나면 지운다
const PEOPLE = 25;

// 운영자 화면은 PC만 만든다(11/26 nnoinn, #592 3차 폰 크기 실행에서 건너뛴다)
test.skip(({ isMobile }) => isMobile, '운영자 화면은 PC만 만든다');

/** 이름이 '손님01'~'손님25'이고 닉네임이 같은 손님을 넣고, 지울 때 쓸 로그인 번호를 돌려준다 */
function insertCustomers(nickname: string): Promise<string[]> {
  return withDb(async (sql) => {
    const rows = await sql<{ userId: string }[]>`
      with people as (
        insert into profiles (id) select gen_random_uuid() from generate_series(1, ${PEOPLE}) returning id
      )
      insert into customers (user_id, name, nickname)
      select id, '손님' || lpad((row_number() over ())::text, 2, '0'), ${nickname} from people
      returning user_id as "userId"`;
    return rows.map((row) => row.userId);
  });
}

test('회원 목록은 번호 쪽으로 모두 보이고, 쪽을 넘겨도 고른 사람이 남으며, 머리 줄 체크 칸은 다른 쪽의 사람까지 모두 고른다', async ({
  page,
  context,
  baseURL,
}) => {
  const nickname = `E2E회원${Date.now()}`;
  const userIds = await insertCustomers(nickname);

  try {
    await signInAs(context, 'admin-a', baseURL!);
    const people = page.getByRole('checkbox', { name: /^손님\d\d 고르기$/ });
    const everyone = page.getByRole('checkbox', { name: `고객 ${PEOPLE}명 모두 고르기` });
    const picked = page.getByRole('toolbar', { name: '고른 줄에 할 일' });
    const goTo = (number: number) =>
      page.getByRole('navigation', { name: '쪽 번호' }).getByRole('link', { name: `${number}쪽` });

    // 1. 첫 쪽에는 20명, 모두 몇 명인지는 표 위에
    await page.goto(
      `/admin/users?${new URLSearchParams({ tab: 'customers', q: nickname, sort: 'name' })}`,
    );
    await expect(page.getByText(`찾은 ${PEOPLE}명`)).toBeVisible();
    await expect(people).toHaveCount(20);

    // 2. 첫 쪽에서 한 명을 고르고 2쪽으로 가면 나머지 5명이 보이고, 고른 사람은 그대로다
    await page.getByRole('checkbox', { name: '손님01 고르기' }).check();
    await expect(picked).toContainText('1명 골랐어요');
    await goTo(2).click();
    await expect(people).toHaveCount(5);
    await expect(picked).toContainText('1명 골랐어요');
    await page.getByRole('checkbox', { name: '손님25 고르기' }).check();
    await expect(picked).toContainText('2명 골랐어요');

    // 3. 머리 줄 체크 칸을 누르면 두 쪽의 25명을 모두 고른다. 첫 쪽으로 돌아가도 모두 골라져 있다
    await everyone.click();
    await expect(picked).toContainText(`${PEOPLE}명 골랐어요`);
    await goTo(1).click();
    await expect(people).toHaveCount(20);
    await expect(everyone).toBeChecked();
    for (const check of await people.all()) await expect(check).toBeChecked();

    // 4. 한 명을 풀면 그 사람만 빠지고 머리 줄은 '모두'가 아니다
    await page.getByRole('checkbox', { name: '손님02 고르기' }).uncheck();
    await expect(picked).toContainText(`${PEOPLE - 1}명 골랐어요`);
    await expect(everyone).not.toBeChecked();
    await picked.getByRole('button', { name: '알림 보내기' }).click();
    await expect(page.getByRole('dialog')).toContainText(`고른 고객 ${PEOPLE - 1}명에게`);
  } finally {
    await withDb(async (sql) => {
      await sql`delete from customers where user_id = any(${userIds})`;
      await sql`delete from profiles where id = any(${userIds})`;
    });
  }
});
