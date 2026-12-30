import { expect, type Page, test } from '@playwright/test';

import {
  holdAs,
  holderOf,
  insertOwnSlots,
  releaseHoldsOf,
  removeOwnSlots,
  reservableSeedWindowId,
  signInAs,
  withDb,
} from './support/seed';
import { ASK_PATHS, holdNextCall, isAsk, isServerCall } from './support/server-calls';

// [예약하기]의 답을 기다리는 동안 화면을 떠날 때(C-404, HOLD-21). 예전에는 답이 올 때까지 [뒤로]와 다른 링크가 모두 멈춰 있다가,
// 답이 오면 예약 확인으로 넘어갔다. 요청을 붙잡아 두어 연결이 느린 때처럼 만들고, 떠난 뒤에 서버로 보낸다.
// 디자이너 E2E와 같은 상록구 시드 샵 K(샘플 헤어 월피)에 매물을 넣고, 끝나면 지운다
const OWNER_EMAIL = 'owner-k@seed.test';
const CUSTOMER = 'customer-b';
const SLOT = 'E2E 기다리다 떠난 매물';
const PAYING = 'E2E 결제 중이던 매물';

test.beforeEach(cleanUp);
test.afterEach(cleanUp);

test('매물 상세: 답을 기다리는 동안에도 다른 링크로 바로 나가고, 뒤늦게 온 답은 보던 화면을 바꾸지 않는다. 못 잡았으면 돌아와도 지난 안내가 없고, 잡았으면 결제 중 표시가 나온다', async ({
  page,
  context,
  baseURL,
}) => {
  await signInAs(context, CUSTOMER, baseURL!);
  const [slotId] = await insertOwnSlots(OWNER_EMAIL, [{ name: SLOT, hoursLeft: 9 }]);
  const checkoutOpens = countCheckoutOpens(page);
  await page.goto(`/slots/${slotId}`);
  const lost = await holdNextCall(page, slotId);
  await reserveButton(page).click();
  await expect(page.getByRole('button', { name: '예약하는 중…' })).toBeDisabled();
  await expect.poll(lost.caught).toBe(true);
  await toShop(page);

  // 떠난 뒤에 연결이 끊겼다. 잡혔는지 몰라서 결제 중인 매물을 다시 묻고, 돌아오면 버튼이 풀려 있고 실패 안내는 없다
  const asksAgain = page.waitForRequest((request) => isAsk(request, ASK_PATHS.hold));
  await lost.cut();
  await asksAgain;
  await page.goBack();
  await expect(reserveButton(page)).toBeEnabled();
  await expect(page.getByText('예약을 시작하지 못했어요')).toHaveCount(0);

  // 다시 눌러 또 기다리다 떠난 뒤에 자리가 잡힌다. 예약 확인으로 끌려가지 않고, 위의 결제 중 표시가 바로 나온다
  const slow = await holdNextCall(page, slotId);
  await reserveButton(page).click();
  await expect.poll(slow.caught).toBe(true);
  await toShop(page);
  await expect(holdChip(page)).toHaveCount(0);
  await slow.release();
  await expect(holdChip(page)).toBeVisible();
  await expect(shopSlots(page)).toBeVisible();
  expect(checkoutOpens()).toBe(0);
  expect(await holderOf(slotId)).toBe(CUSTOMER);

  // 돌아와서 다시 누르면 내가 잡아 둔 그대로 예약 확인으로 간다
  await page.goBack();
  await reserveButton(page).click();
  await expect(page).toHaveURL(new RegExp(`/checkout/${slotId}$`));
});

test('시간대 상세에서도 답을 기다리는 동안 바로 나가고, 뒤늦게 자리가 잡히면 결제 중 표시만 나온다', async ({
  page,
  context,
  baseURL,
  isMobile,
}) => {
  await signInAs(context, CUSTOMER, baseURL!);
  const windowId = await reservableSeedWindowId();
  expect(windowId, '지금 예약할 수 있는 시드 시간대').toBeDefined();
  const checkoutOpens = countCheckoutOpens(page);
  await page.goto(`/windows/${windowId}`);
  await page.getByRole('group', { name: '시작 시각' }).locator('label').first().click();
  const slow = await holdNextCall(page, windowId!);
  await reserveButton(page).click();
  await expect.poll(slow.caught).toBe(true);
  // 폰은 왼쪽 위 [뒤로 가기]로 나간다. 주소로 바로 들어왔으니 링크 없이 홈으로 옮긴다
  if (isMobile) await page.getByRole('button', { name: '뒤로 가기' }).click();
  else await shopLink(page).click();
  const leftTo = isMobile ? homeShortcuts(page) : shopSlots(page);
  await expect(leftTo).toBeVisible();
  await expect(holdChip(page)).toHaveCount(0);

  await slow.release();
  await expect(holdChip(page)).toBeVisible();
  await expect(leftTo).toBeVisible();
  expect(checkoutOpens()).toBe(0);
});

// 인터넷이 느리면 나갈 화면도 늦게 떠서, 예약하기의 답이 먼저 올 수 있다. 누른 순간 떠난 것으로 본다
const SLOW_WAYS_OUT = [
  { way: '링크', leave: (page: Page) => shopLink(page).click() },
  { way: '브라우저의 [앞으로]', leave: (page: Page) => page.goForward() },
];
for (const { way, leave } of SLOW_WAYS_OUT) {
  test(`${way}로 나갈 화면이 늦게 뜨는 동안 예약하기의 답이 먼저 와도 예약 확인이 아니라 누른 곳으로 간다`, async ({
    page,
    context,
    baseURL,
  }) => {
    await signInAs(context, CUSTOMER, baseURL!);
    const [slotId] = await insertOwnSlots(OWNER_EMAIL, [{ name: SLOT, hoursLeft: 9 }]);
    const checkoutOpens = countCheckoutOpens(page);
    // 샵 프로필에 다녀와서 [앞으로]로 나갈 곳을 만들고, 새로 고쳐서 남겨 둔 화면을 버린다
    await page.goto(`/slots/${slotId}`);
    await toShop(page);
    await page.goBack();
    const showShop = await holdShopScreen(page);
    await page.reload();
    const slow = await holdNextCall(page, slotId);
    await reserveButton(page).click();
    await expect.poll(slow.caught).toBe(true);
    await leave(page);
    // 새 화면이 뜨기 전이라 상세가 아직 보인다. 누른 순간 떠난 것으로 봐서 버튼은 풀려 있다
    await expect(reserveButton(page)).toBeEnabled();

    await slow.release();
    showShop();
    await expect(shopSlots(page)).toBeVisible();
    await expect(holdChip(page)).toBeVisible();
    expect(checkoutOpens()).toBe(0);
  });
}

test('다른 매물을 결제 중일 때 [취소 후 예약하기]의 답을 기다리다 떠나면 창도 바로 사라지고 새 매물은 잡지 않는다. 돌아오면 창이 닫혀 있고 다시 예약할 수 있다', async ({
  page,
  context,
  baseURL,
}) => {
  await signInAs(context, CUSTOMER, baseURL!);
  const [paying, slotId] = await insertOwnSlots(OWNER_EMAIL, [
    { name: PAYING, hoursLeft: 14 },
    { name: SLOT, hoursLeft: 9 },
  ]);
  await holdAs(CUSTOMER, paying);
  // 샵 프로필에 한 번 다녀와서 [앞으로]로 나갈 곳을 만들어 둔다(창이 뜨면 화면의 링크는 누를 수 없다).
  // 폰은 결제 중 알약이 나타나면서 본문이 56px 내려가서, 그 순간에 누르면 빗나간다. 나타난 뒤에 누른다
  await page.goto(`/slots/${slotId}`);
  await expect(holdChip(page)).toBeVisible();
  await toShop(page);
  await page.goBack();
  await reserveButton(page).click();
  const dialog = page.getByRole('dialog', { name: '결제 중인 매물이 있어요' });
  await expect(dialog).toBeVisible();
  const slow = await holdNextCall(page, paying);
  await dialog.getByRole('button', { name: '취소 후 예약하기', exact: true }).click();
  await expect.poll(slow.caught).toBe(true);

  await page.goForward();
  await expect(shopSlots(page)).toBeVisible();
  await expect(dialog).toBeHidden();
  await expect(holdChip(page)).toBeVisible();

  // 떠난 뒤에 결제 중이던 매물이 풀린다. 표시가 사라지고, 새 매물은 잡지 않는다
  await slow.release();
  await expect(holdChip(page)).toHaveCount(0);
  expect(await holderOf(paying)).toBeNull();
  expect(await holderOf(slotId)).toBeNull();
  await expect(shopSlots(page)).toBeVisible();

  await page.goBack();
  await expect(reserveButton(page)).toBeEnabled();
  await expect(dialog).toBeHidden();
  await reserveButton(page).click();
  await expect(page).toHaveURL(new RegExp(`/checkout/${slotId}$`));
});

/** PC는 오른쪽 상자, 폰은 아래 고정 바에 있다. 보이는 쪽 하나만 찾힌다 */
const reserveButton = (page: Page) => page.getByRole('button', { name: '예약하기', exact: true });
/** 결제 중 칩(PC 위쪽 메뉴)·알약(폰 위 가운데). 같은 이름이다(#564) */
const holdChip = (page: Page) => page.getByRole('button', { name: /^결제 중인 매물: / });
/** 상세에서 샵 프로필로 가는 링크 */
const shopLink = (page: Page) => page.getByRole('link', { name: '샵 프로필 보기' });
/** 샵 프로필에만 있는 칸 */
const shopSlots = (page: Page) => page.getByRole('region', { name: '지금 매물' });
/** 홈에만 있는 칸 */
const homeShortcuts = (page: Page) => page.getByRole('navigation', { name: '바로가기' });

/** 상세의 [샵 프로필 보기] 링크로 나간다. 답을 기다리는 중이어도 샵 프로필이 바로 보여야 한다 */
async function toShop(page: Page) {
  await shopLink(page).click();
  await expect(shopSlots(page)).toBeVisible();
}

/** 샵 프로필 화면이 늦게 오게 붙잡아 둔다. 돌려준 것을 부르면 보낸다. [앞으로]는 주소가 먼저 바뀌어서, 그 주소로 가는 서버 함수는 그냥 보낸다 */
async function holdShopScreen(page: Page) {
  let show: () => void = () => {};
  const ready = new Promise<void>((resolve) => {
    show = resolve;
  });
  await page.route(
    (url) => url.pathname.startsWith('/shops/'),
    async (route) => {
      if (!isServerCall(route.request())) await ready;
      await route.fallback();
    },
  );
  return () => show();
}

/** 예약 확인 화면을 부른 횟수. 그 화면이 늦게 떠도 부르는 요청은 바로 나가서, 끌려가는 것을 놓치지 않는다 */
function countCheckoutOpens(page: Page) {
  let opens = 0;
  page.on('request', (request) => {
    if (new URL(request.url()).pathname.startsWith('/checkout/')) opens += 1;
  });
  return () => opens;
}

/** 실패해서 다시 돌 때 남은 것이 겹치지 않게 앞뒤로 부른다 */
async function cleanUp() {
  await releaseHoldsOf(CUSTOMER);
  // [예약하기]로 잡은 매물은 홀딩 기록(X-305)이 가리켜서 기록을 먼저 지운다
  await withDb(
    (sql) => sql`
      delete from slot_hold_logs
      where slot_id in (select id from slots where menu_name in ${sql([SLOT, PAYING])})`,
  );
  await removeOwnSlots([SLOT, PAYING]);
}
