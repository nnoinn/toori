import { expect, type Locator, type Page, test } from '@playwright/test';

import { PUSH_TOAST_MESSAGE } from '@/server/notifications/inbox-types';

import {
  holderOf,
  insertNotification,
  insertOwnSlots,
  releaseHoldsOf,
  removeNotifications,
  removeOwnSlots,
  signInAs,
  withDb,
} from './support/seed';

// 고객 계정이 없는 사람이 보던 매물의 [예약하기]에서 시작해 가입(/join)을 끝까지 마치고 이어서 예약하는 길(C-104, AUTH-33·34).
// 입력 규칙과 저장은 단위 테스트(join-request.test.ts, customer-account.test.ts)가 보고, 여기서는 화면이 끝까지 이어지는지 본다.
// 시드 디자이너 지수의 로그인으로 한다. 원장님 쪽 계정만 있고 고객 계정이 없어서, 원장님 쪽 계정으로는 예약할 수 없고
// 같은 로그인으로 고객 계정을 따로 만들면 예약할 수 있는 것(MEMBER-21)도 같이 본다. 만든 고객 계정과 넣은 매물은 앞뒤로 지운다
const ACCOUNT = 'designer-jisu';
const SLOT = 'E2E 가입하고 예약할 매물';
const NAME = 'E2E 새 손님';
const PHONE = '010-0000-0033';
const ALERT = { key: 'e2e_join_alert', title: 'E2E 가입 직후에 온 새 알림' };

test.beforeEach(cleanUp);
test.afterEach(cleanUp);

const reserveButton = (page: Page) => page.getByRole('button', { name: '예약하기', exact: true });

test('보던 매물의 [예약하기]에서 고객으로 가입하면 그 매물로 돌아와 이어서 예약하고, 가입 직후 안내는 [예약하기]와 [결제하기]를 덮지 않는다', async ({
  page,
  context,
  baseURL,
  isMobile,
}) => {
  await signInAs(context, ACCOUNT, baseURL!, { mode: 'owner' });
  const [slotId] = await insertOwnSlots('owner-g@seed.test', [{ name: SLOT }]);
  await page.goto(`/slots/${slotId}`);

  // 원장님 쪽 계정으로는 예약할 수 없어서 로그인 화면으로 가고, 고객 계정이 없으니 [고객으로 계속하기]는 가입 화면을 연다.
  // 화면이 막 열려 아직 동작하기 전에 누르면 클릭이 사라질 때가 있어서 열릴 때까지 다시 누른다
  const continueAsCustomer = page.getByRole('button', { name: '고객으로 계속하기' });
  await expect(async () => {
    if (await reserveButton(page).isVisible()) await reserveButton(page).click({ timeout: 1000 });
    await expect(continueAsCustomer).toBeVisible({ timeout: 3000 });
  }).toPass();
  expect(await holderOf(slotId)).toBeNull();
  await continueAsCustomer.click();
  await expect(page).toHaveURL(new RegExp(`/join\\?next=%2Fslots%2F${slotId}$`));

  // 이름과 번호를 적어도 동의하기 전에는 시작할 수 없다. 전체 동의는 선택 동의 둘까지 고른다
  const start = page.getByRole('button', { name: '시작하기' });
  await page.getByRole('textbox', { name: '이름' }).fill(NAME);
  await page.getByRole('textbox', { name: '휴대폰 번호' }).fill(PHONE);
  await expect(start).toBeDisabled();
  await page.getByRole('checkbox', { name: '전체 동의 (선택 항목 포함)' }).check();
  await start.click();

  // 보던 매물로 돌아오고, 처음 온 손님이라 첫 안내 창(C-107)이 먼저 열린다
  await expect(page).toHaveURL(new RegExp(`/slots/${slotId}$`));
  const guide = page.getByRole('dialog');
  await expect(guide.getByText('1 / 4')).toBeVisible();
  await guide.getByRole('button', { name: '닫기' }).click();
  await expect(guide).toBeHidden();

  // 고른 선택 동의 둘의 처리 결과 안내는 닫을 때까지 남는다. 닫지 않고도 [예약하기]가 눌린다
  const notice = page.getByRole('status').filter({ hasText: '수신 동의 처리가 끝났어요' });
  await expect(notice).toContainText('관심 동네·팔로우한 샵 새 매물 알림');
  await expect(notice).toContainText('이벤트·혜택 소식');
  await reserveButton(page).click();
  await expect(page).toHaveURL(new RegExp(`/checkout/${slotId}$`));
  expect(await holderOf(slotId)).toBe(ACCOUNT);

  // 가입할 때 적은 이름과 번호가 예약 확인에 그대로 나온다
  await expect(page.getByRole('region', { name: '예약자 이름' })).toContainText(NAME);
  await expect(page.getByRole('textbox', { name: '휴대폰 번호' })).toHaveValue(PHONE);

  // 맨 아래 [결제하기]도 안내에 덮이지 않는다. 결제하지는 않고(trial) 누를 수 있는지만 본다
  await page
    .getByRole('checkbox', { name: /^\(필수\) 예약자 정보를 .+에 제공하는 데 동의해요$/ })
    .check();
  await page.getByRole('checkbox', { name: '(필수) 환불 규정을 확인했고 동의해요' }).check();
  await page.getByRole('button', { name: /원 결제하기$/ }).click({ trial: true });
  await expect(notice).toBeHidden();

  // 닫지 않은 안내는 보던 매물로 돌아오면 다시 보인다. PC는 위쪽 메뉴 바로 아래 가운데에 뜬다
  await page.goBack();
  await expect(notice).toBeVisible();
  const usual = await placeOf(notice);
  if (!isMobile) {
    expect(usual.top).toBeGreaterThanOrEqual((await placeOf(page.locator('header'))).bottom);
    expect(Math.abs(usual.center - page.viewportSize()!.width / 2)).toBeLessThan(10);
  }

  // 새 알림 안내(화면 위 가운데 5초, NOTI-06)가 같이 떠도 겹치지 않는다. 새 알림 안내가 사라지면 제자리로 돌아온다
  await insertNotification(ACCOUNT, { ...ALERT, accountType: 'customer' });
  await askForNewNotifications(page);
  const alert = page.getByRole('status').filter({ hasText: ALERT.title });
  await expect(alert).toBeVisible();
  const [moved, shown] = await Promise.all([placeOf(notice), placeOf(alert.getByRole('link'))]);
  expect(moved.top).toBeGreaterThanOrEqual(shown.bottom);
  await expect(alert).toBeHidden();
  expect(await placeOf(notice)).toEqual(usual);

  // X를 누르면 사라진다
  await notice.getByRole('button', { name: '안내 닫기' }).click();
  await expect(notice).toBeHidden();
});

async function placeOf(target: Locator) {
  const { x, y, width, height } = (await target.boundingBox())!;
  return { top: y, bottom: y + height, center: x + width / 2 };
}

/** 서비스 워커가 이 계정의 푸시를 받았다고 알린 것처럼 해서, 1분을 기다리지 않고 화면이 새 알림을 묻게 한다 */
async function askForNewNotifications(page: Page) {
  const message = { type: PUSH_TOAST_MESSAGE, account: 'customer' };
  await page.evaluate((data) => {
    navigator.serviceWorker.dispatchEvent(new MessageEvent('message', { data }));
  }, message);
}

/** 실패해서 다시 돌 때 남은 것이 겹치지 않게 앞뒤로 부른다. 지수는 시드에서 고객 계정이 없어서 있는 것은 모두 이 테스트가 만든 것이다 */
async function cleanUp() {
  await releaseHoldsOf(ACCOUNT);
  await removeNotifications(ALERT.key);
  await withDb(async (sql) => {
    // [예약하기]로 잡은 매물은 홀딩 기록(X-305)이 가리켜서 기록을 먼저 지운다
    await sql`
      delete from slot_hold_logs
      where slot_id in (select id from slots where menu_name = ${SLOT})`;
    const user = () => sql`select id from auth.users where email = ${`${ACCOUNT}@seed.test`}`;
    await sql`
      delete from terms_agreements where user_id = (${user()}) and account_type = 'customer'`;
    await sql`delete from customers where user_id = (${user()})`;
  });
  await removeOwnSlots([SLOT]);
}
