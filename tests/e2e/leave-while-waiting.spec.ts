import { expect, type Page, test } from '@playwright/test';

import { BOOKING_EVENTS, bookingAlertKey } from '@/server/notifications/booking-alert-keys';

import { useFakePaymentWindow } from './support/portone';
import {
  holdAs,
  holderOf,
  insertOwnSlots,
  releaseHoldsOf,
  removeOwnSlots,
  type SeedAccount,
  signInAs,
  withDb,
} from './support/seed';
import { holdNextCall } from './support/server-calls';

// 저장·취소·보내기 버튼을 누르고 서버의 답을 기다리는 동안 화면을 떠날 때(HOLD-22, #1012 손-24). [예약하기]는 reserve-leave.spec.ts가 본다.
// 예전에는 답이 올 때까지 [뒤로]와 다른 링크가 모두 멈춰 있었다. 요청을 붙잡아 두어 연결이 느린 때처럼 만들고, 떠난 뒤에 서버로 보낸다.
// 디자이너 E2E와 같은 상록구 시드 샵 K(샘플 헤어 월피)에 매물을 넣고, 끝나면 넣은 것과 남긴 것을 지운다
const OWNER_EMAIL = 'owner-k@seed.test';
const CUSTOMER = 'customer-b';
/** 시드 고객 C는 팔로우한 샵이 없다(시드가 지운다) */
const FOLLOWER = 'customer-c';
/** 고객으로는 아직 가입하지 않은 로그인(원장님 계정만 있다). 가입한 고객 계정은 끝나면 지운다 */
const JOINER = 'owner-l';
const SLOT = 'E2E 누르고 떠난 매물';
const NICKNAME = '떠난 뒤에도 남는 별명';
const INQUIRY = 'E2E 보내는 중에 떠난 문의';
const JOIN_NAME = 'E2E 가입 하늘';

test.beforeEach(cleanUp);
test.afterEach(cleanUp);

test('결제를 다시 확인하는 동안 내 예약으로 가면 확정된 예약이 저절로 나오고, 그 예약을 취소하는 동안 [뒤로]로 가도 목록에서 저절로 빠진다', async ({
  page,
  context,
  baseURL,
  isMobile,
}) => {
  await signInAs(context, CUSTOMER, baseURL!);
  await useFakePaymentWindow(page, { mobile: isMobile, outcome: () => 'paid' });
  const [slotId] = await insertOwnSlots(OWNER_EMAIL, [{ name: SLOT, hoursLeft: 30 }]);
  await page.goto(`/slots/${slotId}`);
  await reserveButton(page).click();
  await expect(page).toHaveURL(new RegExp(`/checkout/${slotId}$`));
  await page
    .getByRole('checkbox', { name: /^\(필수\) 예약자 정보를 .+에 제공하는 데 동의해요$/ })
    .check();
  await page.getByRole('checkbox', { name: '(필수) 환불 규정을 확인했고 동의해요' }).check();
  // 결제는 됐는데 확인하는 요청이 끊겼다
  const lost = await holdNextCall(page, '"paymentId"');
  await page.getByRole('button', { name: /결제하기$/ }).click();
  await expect.poll(lost.caught, { timeout: 20_000 }).toBe(true);
  await lost.cut();
  await expect(page.getByRole('heading', { name: '아직 확인 중이에요' })).toBeVisible();

  // [다시 확인]의 답을 기다리는 동안 [내 예약 보기]가 바로 열린다. 답이 오면 누르지 않아도 예약이 나온다
  const recheck = await holdNextCall(page, '"paymentId"');
  await page.getByRole('button', { name: '다시 확인', exact: true }).click();
  await expect(page.getByRole('button', { name: '확인하는 중…' })).toBeDisabled();
  await expect.poll(recheck.caught).toBe(true);
  await page.getByRole('link', { name: '내 예약 보기' }).click();
  await expect(reservationList(page)).toBeVisible();
  await expect(reservationOf(page)).toHaveCount(0);
  await recheck.release();
  await expect(reservationOf(page)).toBeVisible();

  // 예약 취소의 답을 기다리는 동안 [뒤로]로 바로 나가고, 창도 같이 사라진다
  await reservationOf(page).click();
  await expect(page).toHaveURL(/\/reservations\/[^/]+$/);
  const reservationId = new URL(page.url()).pathname.split('/').pop()!;
  await cancelButton(page).click();
  const dialog = page.getByRole('dialog', { name: '예약을 취소할까요?' });
  const cancel = await holdNextCall(page, reservationId);
  await dialog.getByRole('button', { name: '예약 취소하기' }).click();
  await expect.poll(cancel.caught).toBe(true);
  await page.goBack();
  await expect(reservationList(page)).toBeVisible();
  await expect(dialog).toBeHidden();
  await expect(reservationOf(page)).toBeVisible();

  // 떠난 뒤에 취소됐다. 보고 있던 '예정' 목록에서 저절로 빠지고, 돌아가면 취소된 예약이다
  await cancel.release();
  await expect(reservationOf(page)).toHaveCount(0);
  await expect(reservationList(page)).toBeVisible();
  await page.goForward();
  await expect(page.getByRole('region', { name: '환불 내역' })).toBeVisible();
  await expect(cancelButton(page)).toHaveCount(0);
  await expect(page.getByRole('dialog')).toHaveCount(0);
});

test('[팔로우]의 답을 기다리는 동안 바로 나가고, 뒤늦게 저장되면 옮긴 화면과 돌아온 화면에 모두 팔로우한 것으로 보인다. 기다리는 동안 돌아와도 두 번 누를 수 없다', async ({
  page,
  context,
  baseURL,
}) => {
  await signInAs(context, FOLLOWER, baseURL!);
  const [slotId] = await insertOwnSlots(OWNER_EMAIL, [{ name: SLOT, hoursLeft: 9 }]);
  await page.goto(`/slots/${slotId}`);
  const slow = await holdNextCall(page, '"favorite":true');
  await followButton(page).click();
  await expect(followButton(page)).toHaveAttribute('aria-pressed', 'true');
  await expect.poll(slow.caught).toBe(true);
  await toShop(page);
  await expect(followButton(page)).toHaveAttribute('aria-pressed', 'false');

  await page.goBack();
  await expect(shopLink(page)).toBeVisible();
  await expect(followButton(page)).toHaveAttribute('aria-pressed', 'true');
  await expect(followButton(page)).toBeDisabled();
  await page.goForward();
  await expect(shopSlots(page)).toBeVisible();

  await slow.release();
  await expect(followButton(page)).toHaveAttribute('aria-pressed', 'true');
  await page.goBack();
  await expect(shopLink(page)).toBeVisible();
  await expect(followButton(page)).toBeEnabled();
  await expect(followButton(page)).toHaveAttribute('aria-pressed', 'true');
  expect(await followedShops(), '팔로우한 샵').toBe(1);
});

test('로그인하지 않고 [팔로우]를 누른 뒤 답을 기다리다 나가면, 로그인해야 한다는 답이 와도 보던 화면에 남고 돌아오면 안내가 보인다', async ({
  page,
}) => {
  const [slotId] = await insertOwnSlots(OWNER_EMAIL, [{ name: SLOT, hoursLeft: 9 }]);
  const loginOpens = countOpens(page, '/login');
  await page.goto(`/slots/${slotId}`);
  const slow = await holdNextCall(page, '"favorite":true');
  await followButton(page).click();
  await expect.poll(slow.caught).toBe(true);
  await toShop(page);
  await slow.release();
  await page.goBack();
  await expect(page.getByRole('alert').filter({ hasText: '로그인이 필요해요' })).toBeVisible();
  await expect(followButton(page)).toHaveAttribute('aria-pressed', 'false');
  expect(loginOpens(), '로그인 화면을 부른 횟수').toBe(0);
});

test('내 정보를 저장하는 동안 나갔는데 연결이 끊겼으면, 돌아왔을 때 적은 글이 그대로 있고 저장하지 못했다고 알린다', async ({
  page,
  context,
  baseURL,
}) => {
  await signInAs(context, CUSTOMER, baseURL!);
  await page.goto('/me');
  const nickname = page.getByRole('textbox', { name: '닉네임' });
  await nickname.fill(NICKNAME);
  const slow = await holdNextCall(page, NICKNAME);
  await page.getByRole('button', { name: '저장', exact: true }).click();
  await expect(page.getByRole('button', { name: '저장하는 중…' })).toBeDisabled();
  await expect.poll(slow.caught).toBe(true);
  await page.getByRole('link', { name: '내 예약', exact: true }).click();
  await expect(reservationList(page)).toBeVisible();

  await slow.cut();
  await page.goBack();
  await expect(nickname).toHaveValue(NICKNAME);
  await expect(
    page.getByRole('alert').filter({ hasText: '저장하지 못했어요. 잠시 후 다시 시도해 주세요' }),
  ).toBeVisible();
  await expect(page.getByRole('button', { name: '저장', exact: true })).toBeEnabled();
});

test('문의를 보내는 동안 나가면 뒤늦게 보내져도 문의 상세로 끌려가지 않고, 쓰기 창으로 돌아오면 보낸 문의로 가는 링크가 있다', async ({
  page,
  context,
  baseURL,
}) => {
  await signInAs(context, CUSTOMER, baseURL!);
  await page.goto('/me');
  await page.getByRole('link', { name: '문의하기', exact: true }).click();
  await expect(page).toHaveURL(/\/me\/inquiries\/new$/);
  await page
    .getByRole('group', { name: '어떤 문의인가요?' })
    .getByText('이용 방법', { exact: true })
    .click();
  await page.getByRole('textbox', { name: '내용' }).fill(INQUIRY);
  const slow = await holdNextCall(page, INQUIRY);
  await page.getByRole('button', { name: '보내기', exact: true }).click();
  await expect(page.getByRole('button', { name: '보내는 중…' })).toBeDisabled();
  await expect.poll(slow.caught).toBe(true);
  await page.getByRole('button', { name: '뒤로 가기' }).click();
  const myInfo = page.getByRole('heading', { name: '내 정보', level: 1 });
  await expect(myInfo).toBeVisible();

  await slow.release();
  await expect.poll(sentInquiries).toBe(1);
  await page.goForward();
  await expect(page.getByRole('button', { name: '보냈어요' })).toBeDisabled();
  await page.getByRole('link', { name: '보낸 문의 보기' }).click();
  await expect(page.getByRole('article').getByText(INQUIRY)).toBeVisible();
  // 쓰기 창은 바꿔 갔으므로 뒤로 가면 내 정보다
  await page.goBack();
  await expect(myInfo).toBeVisible();
  expect(await sentInquiries(), '보낸 문의').toBe(1);
});

test('가입하는 동안 나가면 뒤늦게 가입돼도 보던 홈에 남고, 나가지 않으면 보려던 내 정보로 간다', async ({
  page,
  context,
  baseURL,
}) => {
  await signInAs(context, JOINER, baseURL!, { mode: 'customer' });
  await page.goto('/home');
  // 화면이 동작하기 전에 누르면 브라우저가 문서를 통째로 다시 열고, 그러면 [뒤로 가기]가 붙잡아 둔 요청을 끊는다
  await page.waitForLoadState('networkidle');
  await page.getByRole('link', { name: '내 정보', exact: true }).click();
  await fillJoin(page);
  const slow = await holdNextCall(page, JOIN_NAME);
  await page.getByRole('button', { name: '시작하기' }).click();
  await expect(page.getByRole('button', { name: '가입하는 중…' })).toBeDisabled();
  await expect.poll(slow.caught).toBe(true);
  await page.getByRole('button', { name: '뒤로 가기' }).click();
  await expect(page.getByRole('navigation', { name: '바로가기' })).toBeVisible();

  // 떠난 뒤에 가입됐다. 보던 홈에 그대로 있고, 처음 들어온 고객이라 첫 로그인 안내(C-107)가 뜬다
  await slow.release();
  const guide = page.getByRole('dialog').getByText('1 / 4');
  await expect(guide).toBeVisible();
  await expect(page).toHaveURL(/\/home$/);

  // 나가지 않고 기다리면 보려던 화면으로 간다
  await removeJoined();
  await page.goto('/me');
  await fillJoin(page);
  await page.getByRole('button', { name: '시작하기' }).click();
  await expect(guide).toBeVisible();
  await expect(page).toHaveURL(/\/me$/);
  await expect(nameInput(page)).toHaveValue(JOIN_NAME);
});

test('결제 중 표시의 [그만두기] 창에서 답을 기다리는 동안에도 [뒤로]가 바로 먹고, 답이 오면 창과 표시가 사라진다', async ({
  page,
  context,
  baseURL,
}) => {
  await signInAs(context, CUSTOMER, baseURL!);
  const [slotId] = await insertOwnSlots(OWNER_EMAIL, [{ name: SLOT, hoursLeft: 9 }]);
  await holdAs(CUSTOMER, slotId);
  await page.goto('/me');
  // PC는 칩이 나타날 때 위쪽 메뉴가 왼쪽으로 밀린다. 그 순간에 누르면 누름이 빈 곳에 떨어져서(점검표 손-54) 칩부터 기다린다
  await expect(holdChip(page)).toBeVisible();
  await page.getByRole('link', { name: '내 예약', exact: true }).click();
  await expect(reservationList(page)).toBeVisible();
  await holdChip(page).click();
  await page.getByRole('button', { name: '그만두기', exact: true }).click();
  const confirm = page.getByRole('dialog', { name: '결제를 그만둘까요?' });
  const slow = await holdNextCall(page, slotId);
  await confirm.getByRole('button', { name: '그만두기', exact: true }).click();
  await expect.poll(slow.caught).toBe(true);
  await page.goBack();
  await expect(nameInput(page)).toBeVisible();
  await expect(confirm).toBeVisible();

  await slow.release();
  await expect(confirm).toBeHidden();
  await expect(holdChip(page)).toHaveCount(0);
  await expect(page.getByRole('textbox', { name: '닉네임' })).toBeVisible();
  expect(await holderOf(slotId)).toBeNull();
});

test('예약 확인의 [취소]를 누르고 답을 기다리는 동안 [뒤로 가기]로 바로 나가고, 풀리면 매물 상세에서 다시 예약할 수 있다', async ({
  page,
  context,
  baseURL,
}) => {
  await signInAs(context, CUSTOMER, baseURL!);
  const [slotId] = await insertOwnSlots(OWNER_EMAIL, [{ name: SLOT, hoursLeft: 9 }]);
  await page.goto(`/slots/${slotId}`);
  await reserveButton(page).click();
  await expect(page).toHaveURL(new RegExp(`/checkout/${slotId}$`));
  const slow = await holdNextCall(page, slotId);
  await page.getByRole('button', { name: '취소', exact: true }).click();
  await expect(page.getByRole('button', { name: '취소하는 중…' })).toBeDisabled();
  await expect.poll(slow.caught).toBe(true);
  await page.getByRole('button', { name: '뒤로 가기' }).click();
  await expect(shopLink(page)).toBeVisible();
  await expect(holdChip(page)).toBeVisible();

  // 떠난 뒤에 풀렸다. 결제 중 표시가 사라지고, 매물 상세에 그대로 있다
  await slow.release();
  await expect(holdChip(page)).toHaveCount(0);
  await expect(reserveButton(page)).toBeEnabled();
  expect(await holderOf(slotId)).toBeNull();
  await reserveButton(page).click();
  await expect(page).toHaveURL(new RegExp(`/checkout/${slotId}$`));
  await expect(page.getByRole('button', { name: '취소', exact: true })).toBeEnabled();
});

/** PC는 오른쪽 상자, 폰은 아래 고정 바에 있다. 보이는 쪽 하나만 찾힌다 */
const reserveButton = (page: Page) => page.getByRole('button', { name: '예약하기', exact: true });
/** 글자는 늘 [팔로우]이고, 상태는 눌림 표시(aria-pressed)로 알린다 */
const followButton = (page: Page) => page.getByRole('button', { name: '팔로우', exact: true });
/** 예약 상세 아래의 [예약 취소] */
const cancelButton = (page: Page) => page.getByRole('button', { name: '예약 취소', exact: true });
/** 결제 중 칩(PC 위쪽 메뉴)·알약(폰 위 가운데). 같은 이름이다(#564) */
const holdChip = (page: Page) => page.getByRole('button', { name: /^결제 중인 매물: / });
/** 매물 상세에서 샵 프로필로 가는 링크 */
const shopLink = (page: Page) => page.getByRole('link', { name: '샵 프로필 보기' });
/** 샵 프로필에만 있는 칸 */
const shopSlots = (page: Page) => page.getByRole('region', { name: '지금 매물' });
/** 내 예약 목록에만 있는 칸(예정·이용 완료·취소) */
const reservationList = (page: Page) => page.getByRole('navigation', { name: '예약 구분' });
/** 내 예약 목록에서 이 테스트의 예약 */
const reservationOf = (page: Page) =>
  page.getByRole('main').getByRole('link').filter({ hasText: SLOT });

/**
 * 내 정보의 이름 칸. 창이 떠 있는 동안 뒤 화면은 화면 읽기 프로그램에서 가려져서 이름표가 아니라 칸으로 찾는다.
 * 떠난 가입 화면의 이름 칸도 숨은 채 남아 있어서(Activity) 보이는 것만 고른다
 */
const nameInput = (page: Page) => page.locator('input[autocomplete="name"]:visible');

/** 매물 상세의 [샵 프로필 보기]로 나간다. 답을 기다리는 중이어도 샵 프로필이 바로 보여야 한다 */
async function toShop(page: Page) {
  await shopLink(page).click();
  await expect(shopSlots(page)).toBeVisible();
}

/** 가입 화면(약관 동의)에서 이름·번호를 적고 필수 항목에 모두 동의한다 */
async function fillJoin(page: Page) {
  await expect(page).toHaveURL(/\/join\?next=%2Fme$/);
  await page.getByRole('textbox', { name: '[필수] 이름' }).fill(JOIN_NAME);
  await page.getByRole('textbox', { name: '[필수] 휴대폰 번호' }).fill('01000000000');
  for (const consent of await page.getByRole('checkbox', { name: /^\[필수\] / }).all()) {
    await consent.check();
  }
}

/** 그 주소의 화면을 부른 횟수. 화면이 늦게 떠도 부르는 요청은 바로 나가서, 끌려가는 것을 놓치지 않는다 */
function countOpens(page: Page, path: string) {
  let opens = 0;
  page.on('request', (request) => {
    if (new URL(request.url()).pathname === path) opens += 1;
  });
  return () => opens;
}

/** 그 시드 고객의 고객 id를 고르는 SQL */
const customerIdOf = (
  sql: Parameters<Parameters<typeof withDb>[0]>[0],
  account: SeedAccount,
) => sql`
  select c.id from customers c join auth.users u on u.id = c.user_id
  where u.email = ${`${account}@seed.test`}`;

function followedShops(): Promise<number> {
  return withDb(async (sql) => {
    const rows = await sql`
      select 1 from favorites where customer_id in (${customerIdOf(sql, FOLLOWER)})`;
    return rows.length;
  });
}

function sentInquiries(): Promise<number> {
  return withDb(async (sql) => {
    const rows = await sql`select 1 from inquiries where body = ${INQUIRY}`;
    return rows.length;
  });
}

/** 가입한 고객 계정과 그 동의를 지워 가입 전으로 되돌린다 */
async function removeJoined() {
  await withDb(async (sql) => {
    const user = () => sql`select id from auth.users where email = ${`${JOINER}@seed.test`}`;
    await sql`
      delete from terms_agreements where user_id in (${user()}) and account_type = 'customer'`;
    await sql`delete from customers where user_id in (${user()}) and name = ${JOIN_NAME}`;
  });
}

/**
 * 넣은 매물과 이 테스트가 남긴 것을 지운다. 매물을 가리키는 것을 예약(과 그 알림), 주문, 홀딩 기록 차례로 지워야 매물을 지울 수 있다.
 * 실패해서 다시 돌 때 남은 것이 겹치지 않게 앞뒤로 부른다
 */
async function cleanUp() {
  await releaseHoldsOf(CUSTOMER);
  await withDb(async (sql) => {
    const slots = () => sql`select id from slots where menu_name = ${SLOT}`;
    await sql`delete from refunds where reservation_id in (
      select id from reservations where slot_id in (${slots()}))`;
    const reservations = await sql<{ id: string }[]>`
      delete from reservations where slot_id in (${slots()}) returning id`;
    const keys = reservations.flatMap(({ id }) =>
      ([BOOKING_EVENTS.confirmed, BOOKING_EVENTS.cancelled] as const).flatMap((event) =>
        (['customer', 'owner'] as const).map((to) => bookingAlertKey(event, to, id)),
      ),
    );
    if (keys.length > 0) await sql`delete from notifications where dedupe_key in ${sql(keys)}`;
    await sql`
      update coupons set used_order_id = null, used_at = null
      where used_order_id in (select id from orders where slot_id in (${slots()}))`;
    await sql`delete from orders where slot_id in (${slots()})`;
    await sql`delete from slot_hold_logs where slot_id in (${slots()})`;
    await sql`delete from favorites where customer_id in (${customerIdOf(sql, FOLLOWER)})`;
    await sql`delete from inquiries where body = ${INQUIRY}`;
  });
  await removeOwnSlots([SLOT]);
  await removeJoined();
}
