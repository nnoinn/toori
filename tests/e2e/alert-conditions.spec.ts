import { expect, test, type Page } from '@playwright/test';

import { signInAs, withDb } from './support/seed';

// 조건 알림 설정(C-604, #721, 연결 26 #750). 시드 고객 C로 내 정보 > 조건 알림 → 조건 만들기·고치기·지우기.
// 모든 칸이 '상관없음'이면 저장할 수 없고(#750 Q2), 5개를 다 만들면 더 만들 수 없다.
// 맨 아래 '밤 9시~아침 8시에도 받기'는 야간 알림 수신 동의(동의 문구 7-1)다.
// 테스트가 남긴 조건과 알림 동의 기록은 끝나면 지운다
const CUSTOMER = 'customer-c';
const NIGHT_SWITCH = '밤 9시~아침 8시에도 받기';

function cleanUp() {
  return withDb(async (sql) => {
    const email = `${CUSTOMER}@seed.test`;
    await sql`
      delete from alert_conditions
      where customer_id in (
        select c.id from customers c join auth.users u on u.id = c.user_id
        where u.email = ${email}
      )`;
    // 시드는 선택 동의 기록을 만들지 않으므로, 지우면 꺼진 상태로 돌아간다(scripts/seed.mjs)
    await sql`
      delete from terms_agreements
      where account_type = 'customer' and terms_type in ('night_alert', 'interest_alert')
        and user_id = (select id from auth.users where email = ${email})`;
  });
}

/** 할인율만 정한 조건을 할인율마다 하나씩 넣는다 */
function insertConditions(discountRates: number[]) {
  return withDb(async (sql) => {
    for (const rate of discountRates) {
      await sql`
        insert into alert_conditions (customer_id, min_discount_rate)
        select c.id, ${rate}::int from customers c join auth.users u on u.id = c.user_id
        where u.email = ${`${CUSTOMER}@seed.test`}`;
    }
  });
}

test.beforeEach(cleanUp);
test.afterEach(cleanUp);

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

  // 내 정보 > 알림의 '조건 알림' 줄을 누르면 설정 화면.
  // 화면이 막 열려 링크가 아직 동작하기 전에 누르면 클릭이 사라질 때가 있어서(GitHub 검사에서 가끔, #835)
  // 주소가 바뀔 때까지 다시 누른다(inquiry.spec.ts의 clickUntilUrl과 같다)
  await page.goto('/me');
  const row = page.getByRole('link', { name: /조건 알림/ });
  await expect(row).toContainText('조건을 정해 두면 맞는 매물을 바로 알려 드려요');
  const settingsUrl = /\/me\/alert-conditions$/;
  await expect(async () => {
    if (!settingsUrl.test(page.url())) await row.click({ timeout: 2_000 });
    await expect(page).toHaveURL(settingsUrl, { timeout: 2_000 });
  }).toPass({ timeout: 15_000 });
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
  // 가격은 최고가를 직접 적는다. 천 단위 쉼표가 저절로 들어간다
  const maxPrice = field('가격').getByRole('textbox', { name: '최고가' });
  await maxPrice.fill('30000');
  await expect(maxPrice).toHaveValue('30,000');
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

  // 새 매물 알림 동의가 없으면 이 자리에서 받는다. 뒤로 가기로 내 정보에 돌아가면 새로 고치지 않아도 방금 만든 조건 수와
  // 켜진 동의가 보인다(#1012). 예전 값(조건 없음, 꺼진 스위치)이 보이면 켠 동의를 도로 끄게 된다
  await page.getByRole('button', { name: '동의하고 알림 받기' }).click();
  await expect(
    page.getByText('관심 동네·팔로우한 샵 새 매물 알림 수신 동의 처리가 끝났어요', {
      exact: false,
    }),
  ).toBeVisible();
  await page.goBack();
  await expect(page).toHaveURL(/\/me$/);
  await expect(row).toContainText('조건 1개');
  await expect(
    page.getByRole('switch', { name: '관심 동네·팔로우한 샵 새 매물 알림 받기' }),
  ).toBeChecked();
  await page.goForward();
  await expect(page).toHaveURL(settingsUrl);
  await expect(conditionCards(page)).toHaveCount(1);
  // 떠나기 전의 안내는 남아 있지 않다
  await expect(page.getByText('조건을 저장했어요')).toHaveCount(0);

  // 고치기: 같은 자리에서 펼쳐 업종을 더한다
  await conditionCards(page).getByRole('button', { name: '고치기' }).click();
  const edit = page.getByRole('region', { name: '조건 고치기' });
  // 저장한 최고가가 칸에 그대로 보인다
  await expect(edit.getByRole('textbox', { name: '최고가' })).toHaveValue('30,000');
  // 최저가가 최고가보다 크면 저장하지 않고 칸 아래에 알려 준다(#932)
  const minPrice = edit.getByRole('textbox', { name: '최저가' });
  await minPrice.fill('40000');
  await edit.getByRole('button', { name: '저장하기' }).click();
  await expect(edit.getByRole('alert')).toHaveText('최저가가 최고가보다 커요. 다시 적어 주세요.');
  await expect(minPrice).toBeFocused();
  // 미리보기에는 틀린 범위("4만~3만 원")를 보여 주지 않고 가격만 뺀다
  await expect(edit).toContainText('이렇게 받아요 · 주말 · 저녁 · 안산시 상록구');
  await minPrice.fill('20000');
  await expect(edit.getByRole('alert')).toHaveCount(0);
  await edit.getByRole('group', { name: '업종' }).getByRole('button', { name: '미용실' }).click();
  await edit.getByRole('button', { name: '저장하기' }).click();
  await expect(page.getByText('조건을 저장했어요')).toBeVisible();
  await expect(conditionCards(page)).toContainText('2만~3만 원');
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

test('조건을 고르다가 다른 화면에 갔다 와도 고르던 것이 그대로 있다', async ({
  page,
  context,
  baseURL,
}) => {
  await signInAs(context, CUSTOMER, baseURL!);
  await page.goto('/me/alert-conditions');
  await page.getByRole('button', { name: '조건 더하기' }).click();
  const editor = page.getByRole('region', { name: '새 조건' });
  await editor.getByRole('button', { name: '미용실' }).click();
  await expect(editor).toContainText('이렇게 받아요 · 미용실');

  // 메뉴로 내 정보에 갔다가 '조건 알림' 줄로 돌아온다
  await page
    .getByRole('navigation', { name: '고객 메뉴' })
    .getByRole('link', { name: '내 정보' })
    .click();
  await expect(page).toHaveURL(/\/me$/);
  await page.getByRole('link', { name: /조건 알림/ }).click();
  await expect(page).toHaveURL(/\/me\/alert-conditions$/);
  await expect(editor).toContainText('이렇게 받아요 · 미용실');
});

test('다른 기기에서 이미 지운 조건을 고쳐 저장하면 이미 지웠다고 알리고 목록에서 뺀다', async ({
  page,
  context,
  baseURL,
}) => {
  await insertConditions([30]);
  await signInAs(context, CUSTOMER, baseURL!);
  await page.goto('/me/alert-conditions');
  await conditionCards(page).getByRole('button', { name: '고치기' }).click();
  const edit = page.getByRole('region', { name: '조건 고치기' });
  await edit.getByRole('button', { name: '미용실' }).click();

  // 다른 기기에서 지운다
  await cleanUp();
  await edit.getByRole('button', { name: '저장하기' }).click();
  await expect(page.getByRole('region', { name: '내 조건' }).getByRole('alert')).toHaveText(
    '다른 탭이나 기기에서 이미 지운 조건이에요',
  );
  await expect(edit).toHaveCount(0);
  await expect(page.getByText('아직 만든 조건이 없어요')).toBeVisible();
});

test('조건을 5개 만들었으면 더 만들 수 없다', async ({ page, context, baseURL }) => {
  await insertConditions([10, 20, 30, 40, 50]);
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

test('밤에도 받기를 켜고 끄면 야간 알림 수신 동의·거부가 저장되고 처리 결과가 보인다', async ({
  page,
  context,
  baseURL,
}) => {
  await signInAs(context, CUSTOMER, baseURL!);
  await page.goto('/me/alert-conditions');

  // 처음에는 꺼져 있고, 동의 문구(7-1)는 [보기]를 눌러야 펼쳐진다
  const night = page.getByRole('switch', { name: NIGHT_SWITCH });
  await expect(night).not.toBeChecked();
  const consentText = page.getByText('받는 정보: 내가 만든 조건 알림에 맞는 새 할인 매물 소식', {
    exact: false,
  });
  await expect(consentText).toBeHidden();
  await page.getByRole('button', { name: '(선택) 야간 알림 수신 동의 보기' }).click();
  await expect(consentText).toBeVisible();

  // 켜면 동의 처리 결과(6-1)가 보이고 새로 열어도 켜져 있다
  await night.click();
  await expect(page.getByText('야간 알림 수신 동의 처리가 끝났어요')).toBeVisible();
  await expect(night).toBeChecked();
  await page.reload();
  await expect(page.getByRole('switch', { name: NIGHT_SWITCH })).toBeChecked();

  // 끄면 거부 처리 결과가 보이고, 동의 기록에 철회 시각이 남는다
  await page.getByRole('switch', { name: NIGHT_SWITCH }).click();
  await expect(page.getByText('야간 알림 수신 거부 처리가 끝났어요')).toBeVisible();
  await expect(page.getByRole('switch', { name: NIGHT_SWITCH })).not.toBeChecked();
  const rows = await withDb(
    (sql) => sql<{ withdrawn: boolean }[]>`
      select withdrawn_at is not null as withdrawn from terms_agreements
      where account_type = 'customer' and terms_type = 'night_alert'
        and user_id = (select id from auth.users where email = ${`${CUSTOMER}@seed.test`})`,
  );
  expect(rows).toEqual([{ withdrawn: true }]);
  await page.reload();
  await expect(page.getByRole('switch', { name: NIGHT_SWITCH })).not.toBeChecked();
});
