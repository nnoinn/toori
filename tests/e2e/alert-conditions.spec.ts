import { expect, test, type Page } from '@playwright/test';

import { signInAs, withDb } from './support/seed';

// 조건 알림 설정(C-604, #721, 연결 26 #750). 시드 고객 C로 내 정보 > 조건 알림 → 조건 만들기·고치기·지우기.
// 모든 칸이 '상관없음'이면 저장할 수 없고(#750 Q2), 5개를 다 만들면 더 만들 수 없다.
// 테스트가 남긴 조건은 끝나면 지운다
const CUSTOMER = 'customer-c';

function deleteConditions() {
  return withDb(async (sql) => {
    await sql`
      delete from alert_conditions
      where customer_id in (
        select c.id from customers c join auth.users u on u.id = c.user_id
        where u.email = ${`${CUSTOMER}@seed.test`}
      )`;
  });
}

test.beforeEach(deleteConditions);
test.afterEach(deleteConditions);

/** 내 조건 목록의 조건 카드([고치기]가 있는 줄. 카드 안 꼬리표 줄은 빼고) */
function conditionCards(page: Page) {
  return page
    .getByRole('region', { name: '내 조건' })
    .getByRole('listitem')
    .filter({ has: page.getByRole('button', { name: '고치기' }) });
}

test('조건을 만들고 고치고 지운다. 모두 상관없음이면 저장할 수 없다', async ({
  page,
  context,
  baseURL,
}) => {
  await signInAs(context, CUSTOMER, baseURL!);

  // 내 정보 > 알림의 '조건 알림' 줄을 누르면 설정 화면
  await page.goto('/me');
  const row = page.getByRole('link', { name: /조건 알림/ });
  await expect(row).toContainText('조건을 정해 두면 맞는 매물을 바로 알려 드려요');
  await row.click();
  await expect(page).toHaveURL(/\/me\/alert-conditions$/);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('조건 알림');
  await expect(page.getByText('아직 만든 조건이 없어요')).toBeVisible();

  // 새 조건은 모두 '상관없음'에서 시작해서 저장할 수 없다
  await page.getByRole('button', { name: '조건 더하기' }).click();
  const editor = page.getByRole('region', { name: '새 조건' });
  const save = editor.getByRole('button', { name: '저장하기' });
  await expect(save).toBeDisabled();
  await expect(editor.getByText('조건을 하나 이상 골라 주세요.', { exact: false })).toBeVisible();

  // 토·일 저녁, 3만 원 이하, 안산시 상록구
  const field = (name: string) => editor.getByRole('group', { name });
  await field('요일').getByRole('button', { name: '토', exact: true }).click();
  await field('요일').getByRole('button', { name: '일', exact: true }).click();
  await field('시간대').getByRole('button', { name: '저녁' }).click();
  await field('가격').getByRole('button', { name: '3만 원 이하' }).click();
  await field('동네').getByRole('button', { name: '안산시 상록구' }).click();
  await expect(editor).toContainText('이렇게 받아요 · 주말 · 저녁 · 3만 원 이하 · 안산시 상록구');
  await save.click();
  await expect(page.getByText('조건을 저장했어요')).toBeVisible();
  await expect(conditionCards(page)).toHaveCount(1);
  await expect(conditionCards(page).getByRole('listitem')).toHaveText([
    '주말',
    '저녁',
    '3만 원 이하',
    '안산시 상록구',
  ]);
  await expect(page.getByRole('region', { name: '내 조건' })).toContainText('1/5');

  // 서버에는 요일이 0 일 ~ 6 토로 저장된다
  const [saved] = await withDb(
    (sql) => sql<{ weekdays: number[]; time_ranges: string[]; max_sale_price: number }[]>`
      select weekdays, time_ranges, max_sale_price from alert_conditions ac
      join customers c on c.id = ac.customer_id join auth.users u on u.id = c.user_id
      where u.email = ${`${CUSTOMER}@seed.test`}`,
  );
  expect(saved.weekdays).toEqual([0, 6]);
  expect(saved.time_ranges).toEqual(['evening']);
  expect(saved.max_sale_price).toBe(30000);

  // 고치기: 같은 자리에서 펼쳐 업종을 더한다
  await conditionCards(page).getByRole('button', { name: '고치기' }).click();
  const edit = page.getByRole('region', { name: '조건 고치기' });
  await edit.getByRole('group', { name: '업종' }).getByRole('button', { name: '미용실' }).click();
  await edit.getByRole('button', { name: '저장하기' }).click();
  await expect(page.getByText('조건을 저장했어요')).toBeVisible();
  await expect(conditionCards(page)).toContainText('미용실');

  // 새로 열어도 그대로고, 내 정보 줄에 개수가 보인다
  await page.reload();
  await expect(conditionCards(page)).toContainText('미용실');
  await page.goto('/me');
  await expect(page.getByRole('link', { name: /조건 알림/ })).toContainText('조건 1개');

  // 지우기는 다시 묻지 않고 바로 지운다
  await page.goto('/me/alert-conditions');
  await conditionCards(page).getByRole('button', { name: '지우기' }).click();
  await expect(page.getByText('조건을 지웠어요')).toBeVisible();
  await expect(page.getByText('아직 만든 조건이 없어요')).toBeVisible();
});

test('조건을 5개 만들었으면 더 만들 수 없다', async ({ page, context, baseURL }) => {
  await withDb(async (sql) => {
    await sql`
      insert into alert_conditions (customer_id, min_discount_rate)
      select c.id, rate
      from customers c join auth.users u on u.id = c.user_id,
        unnest(array[10, 20, 30, 40, 50]) as rate
      where u.email = ${`${CUSTOMER}@seed.test`}`;
  });
  await signInAs(context, CUSTOMER, baseURL!);

  await page.goto('/me/alert-conditions');
  await expect(conditionCards(page)).toHaveCount(5);
  await expect(page.getByRole('region', { name: '내 조건' })).toContainText('5/5');
  await expect(page.getByRole('button', { name: '조건 더하기' })).toBeDisabled();
  await expect(
    page.getByText('조건 알림은 5개까지 만들 수 있어요. 새로 만들려면 하나를 지워 주세요.'),
  ).toBeVisible();

  // 하나를 지우면 다시 만들 수 있다
  await conditionCards(page).first().getByRole('button', { name: '지우기' }).click();
  await expect(page.getByText('조건을 지웠어요')).toBeVisible();
  await expect(page.getByRole('button', { name: '조건 더하기' })).toBeEnabled();
});
