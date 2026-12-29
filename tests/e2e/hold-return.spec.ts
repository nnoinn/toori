import { expect, type Page, type Request, test } from '@playwright/test';

import { HOLD_CHECK_SECONDS } from '@/app/(customer)/(tabs)/hold-watch';

import {
  holdAs,
  insertOwnSlots,
  ownerShopId,
  releaseHoldsOf,
  removeOwnSlots,
  signInAs,
  withDb,
} from './support/seed';
import { isServerCall } from './support/server-calls';

// 다른 손님의 결제가 끝나면(#1012): 열어 둔 매물 상세·시간대 상세가 저절로 바뀌고(SHOW-41), 시간대에서 시작한 결제를 그만둔 손님은
// 그 시간대로 돌아간다(SHOW-42). 브라우저 시계만 앞으로 돌린다(서버 시각은 그대로). 몇 초마다 묻는지는 단위 테스트(hold-watch.test.ts)가 본다.
// 디자이너 E2E와 같은 상록구 시드 샵 K(샘플 헤어 월피)에 매물 하나나 시간대 하나를 넣고, 끝나면 지운다
const OWNER_EMAIL = 'owner-k@seed.test';
const PAYER = 'customer-b';
const VIEWER = 'customer-c';
const SLOT = 'E2E 결제 중 매물';
const SERVICE = 'E2E 결제 중 시간대';
const HOUR = 60 * 60 * 1000;
/** 60분 서비스를 3시간짜리 시간대에 올리면 30분마다 다섯 번 시작할 수 있고, 첫 시각을 결제 중이면 겹치는 두 개가 빠진다 */
const ALL_STARTS = 5;
const STARTS_WHILE_PAYING = 3;

test.beforeEach(cleanUp);
test.afterEach(cleanUp);

test('매물 상세: 다른 손님이 결제를 그만두면 저절로 [예약하기]가 된다. 화면이 숨겨진 동안에는 묻지 않고, 다시 보이면 바로 확인해서 그사이 예약됐으면 예약할 수 없는 매물이 된다', async ({
  page,
}) => {
  const [slotId] = await insertOwnSlots(OWNER_EMAIL, [{ name: SLOT }]);
  await holdAs(PAYER, slotId);
  const asks = countHoldChecks(page, slotId);
  await page.clock.install();
  await page.goto(`/slots/${slotId}`);
  const paying = page.getByRole('button', { name: '다른 고객이 결제 중이에요' });
  await expect(paying).toBeDisabled();

  await releaseHoldsOf(PAYER);
  await passCheck(page, () =>
    expect(page.getByRole('button', { name: '예약하기', exact: true })).toBeEnabled({
      timeout: 2_000,
    }),
  );

  // 다시 결제 중일 때 열었다. 한 번 물을 때까지 기다려서 화면이 움직이기 시작한 것을 본다. 아직 결제 중이라 화면은 그대로다
  await holdAs(PAYER, slotId);
  await page.reload();
  const loaded = asks();
  await passCheck(page, () => expect(asks()).toBeGreaterThan(loaded));
  await expect(paying).toBeDisabled();

  await look(page, 'hidden');
  await page.waitForTimeout(500);
  const hiddenAt = asks();
  await page.clock.fastForward(4 * HOLD_CHECK_SECONDS * 1000);
  await page.waitForTimeout(500);
  expect(asks(), '화면이 숨겨진 동안 서버에 물은 횟수').toBe(hiddenAt);
  await withDb((sql) => sql`update slots set status = 'reserved' where id = ${slotId}`);

  await look(page, 'visible');
  await expect(page.getByRole('button', { name: '예약할 수 없는 매물이에요' })).toBeDisabled();
});

test('매물 상세: 풀렸는지 물은 답이 오지 않아도 [관심 매물]은 바로 저장되고, 다른 화면으로도 바로 간다', async ({
  page,
  context,
  baseURL,
}) => {
  await signInAs(context, VIEWER, baseURL!);
  const [slotId] = await insertOwnSlots(OWNER_EMAIL, [{ name: SLOT }]);
  await holdAs(PAYER, slotId);
  const checks = await holdCheckAnswers(page, slotId);
  await page.clock.install();
  await page.goto(`/slots/${slotId}`);
  await passCheck(page, () => expect(checks.asked()).toBeGreaterThan(0));

  // 서버 함수로 물으면 그 답이 올 때까지 저장하는 요청이 뒤에 줄을 선다
  await page.getByRole('button', { name: '관심 매물', exact: true }).click();
  await expect.poll(() => countInterests(slotId), '저장된 관심 매물').toBe(1);

  await page.getByRole('link', { name: '샵 프로필 보기' }).click();
  await expect(page.getByRole('region', { name: '지금 매물' })).toBeVisible();
  await checks.answer();
});

test('시간대 상세: 다른 손님이 결제를 [취소]하면 빠져 있던 시각이 저절로 다시 보이고 골라 둔 시각은 그대로다. 취소한 손님은 그 시간대로 돌아온다', async ({
  page,
  browser,
  baseURL,
}) => {
  const windowId = await insertOwnWindow();
  const payerContext = await browser.newContext();
  await signInAs(payerContext, PAYER, baseURL!);
  const payer = await payerContext.newPage();
  await startCheckout(payer, windowId);

  await page.clock.install();
  await page.goto(`/windows/${windowId}`);
  await expect(starts(page)).toHaveCount(STARTS_WHILE_PAYING);
  await pick(page, 'last');
  const picked = page.getByRole('group', { name: '시작 시각' }).getByRole('radio').last();

  // 결제하던 손님: "예약할 수 없는 매물이에요"가 아니라 고르던 시간대로 돌아가고, 그 시각을 다시 고를 수 있다
  await payer.getByRole('button', { name: '취소', exact: true }).click();
  await expect(payer).toHaveURL(new RegExp(`/windows/${windowId}$`));
  await expect(starts(payer)).toHaveCount(ALL_STARTS);

  // 시간대를 보던 다른 손님
  await passCheck(page, () => expect(starts(page)).toHaveCount(ALL_STARTS, { timeout: 2_000 }));
  await expect(picked).toBeChecked();
  await expect(page.getByRole('button', { name: '예약하기', exact: true })).toBeEnabled();
  await payerContext.close();
});

test('시간대에서 시작한 결제의 10분이 끝나면 [매물 다시 보기]와 매물 주소가 그 시간대로 가고, 그 시각이 팔렸으면 예약할 수 없는 매물이라고 알린다', async ({
  page,
  context,
  baseURL,
}) => {
  const windowId = await insertOwnWindow();
  await signInAs(context, PAYER, baseURL!);
  const slotId = await startCheckout(page, windowId);
  await withDb(
    (sql) =>
      sql`update slots set hold_expires_at = now() - interval '1 second' where id = ${slotId}`,
  );

  await page.reload();
  await page.getByRole('link', { name: '매물 다시 보기' }).click();
  await expect(page).toHaveURL(new RegExp(`/windows/${windowId}$`));
  await expect(starts(page)).toHaveCount(ALL_STARTS);

  // 매물 주소를 바로 열어도 같다(최근 본 매물, 열어 둔 탭 새로 고침)
  await page.goto(`/slots/${slotId}`);
  await expect(page).toHaveURL(new RegExp(`/windows/${windowId}$`));
  await expect(starts(page)).toHaveCount(ALL_STARTS);

  // 그사이 다른 손님이 같은 시각의 한 시술 매물을 예약했다. 끝난 칸은 서버가 아직 닫지 않아 게시중이다(WINDOW-04, 길어야 10분).
  // 같은 시간대에서 예약했으면 서버가 끝난 칸을 먼저 닫는다. 그때는 DB 테스트(slots/[slotId]/queries.db.test.ts)가 본다
  await withDb(
    (sql) => sql`
      insert into slots (shop_id, menu_id, service_type, menu_name, list_price, duration_minutes, discount_rate,
        sale_price, start_at, end_at, publish_at, status, created_by)
      select shop_id, menu_id, service_type, menu_name, list_price, duration_minutes, discount_rate,
        sale_price, start_at, end_at, publish_at, 'reserved', created_by
      from slots where id = ${slotId}`,
  );
  await page.goto(`/slots/${slotId}`);
  await expect(page.getByRole('button', { name: '예약할 수 없는 매물이에요' })).toBeDisabled();
  await expect(page).toHaveURL(new RegExp(`/slots/${slotId}$`));
});

/**
 * 샵 K에 두 시간쯤 뒤부터 3시간짜리 시간대를 넣는다. 서비스는 60분짜리 하나, 디자이너 없음.
 * 이 샵의 가장 빠른 시드 매물은 시드를 넣고 7시간 뒤라 시각이 겹치지 않는다(같은 서비스·같은 시작 시각의 한 시술 매물은 하나만, S-110)
 */
async function insertOwnWindow(): Promise<string> {
  return withDb(async (sql) => {
    const [menu] = await sql<
      { id: string; shopId: string; serviceType: string; createdBy: string }[]
    >`
      select m.id, m.shop_id as "shopId", m.service_type as "serviceType", o.user_id as "createdBy"
      from menus m
      join shops sh on sh.id = m.shop_id
      join owners o on o.id = sh.owner_id
      where m.shop_id = (${ownerShopId(sql, OWNER_EMAIL)}) and m.hidden_at is null
      order by m.sort_order limit 1`;
    expect(menu, `${OWNER_EMAIL} 샵의 메뉴`).toBeDefined();
    const windowId = crypto.randomUUID();
    const startAt = new Date(Math.ceil((Date.now() + 2 * HOUR) / HOUR) * HOUR);
    await sql`
      insert into slot_windows (id, shop_id, start_at, end_at, publish_at, status, created_by)
      values (${windowId}, ${menu.shopId}, ${startAt}, ${new Date(startAt.getTime() + 3 * HOUR)},
        ${new Date(Date.now() - HOUR)}, 'published', ${menu.createdBy})`;
    await sql`
      insert into slot_window_menus (window_id, menu_id, service_type, menu_name, list_price, duration_minutes,
        discount_rate, sale_price)
      values (${windowId}, ${menu.id}, ${menu.serviceType}, ${SERVICE}, 20000, 60, 30, 14000)`;
    return windowId;
  });
}

/** 시간대 상세에서 고를 수 있는 시작 시각들 */
const starts = (page: Page) => page.getByRole('group', { name: '시작 시각' }).locator('label');

/**
 * 시작 시각 하나를 고른다. 화면이 막 열려 아직 동작하기 전에 누른 것은 사라질 때가 있어서 [예약하기]가 열릴 때까지 다시 누른다
 * (라디오가 작게 숨어 있어 글자를 누른다)
 */
async function pick(page: Page, which: 'first' | 'last') {
  await expect(async () => {
    await starts(page)[which]().click();
    await expect(page.getByRole('button', { name: '예약하기', exact: true })).toBeEnabled({
      timeout: 1_000,
    });
  }).toPass();
}

/** 시간대의 첫 시각으로 [예약하기]를 눌러 예약 확인까지 간다. 그때 만들어진 칸의 매물 id를 돌려준다 */
async function startCheckout(page: Page, windowId: string): Promise<string> {
  await page.goto(`/windows/${windowId}`);
  await expect(starts(page)).toHaveCount(ALL_STARTS);
  await pick(page, 'first');
  await page.getByRole('button', { name: '예약하기', exact: true }).click();
  await expect(page).toHaveURL(/\/checkout\/[0-9a-f-]{36}$/);
  await expect(page.getByRole('heading', { name: '예약 확인' })).toBeVisible();
  return new URL(page.url()).pathname.split('/').at(-1)!;
}

/**
 * 브라우저 시계를 묻는 간격만큼 돌리고 바뀌었는지 본다. 화면이 막 열려 아직 동작하기 전에 돌린 시간은 세지 않으므로,
 * 바뀔 때까지 다시 돌린다
 */
async function passCheck(page: Page, changed: () => Promise<void> | void) {
  await expect(async () => {
    await page.clock.fastForward(HOLD_CHECK_SECONDS * 1000);
    await changed();
  }).toPass({ timeout: 20_000 });
}

/**
 * 화면이 이 매물이 풀렸는지 묻는 요청인지. 주소로 묻는다(askServer, SHOW-56).
 * 서버 함수(checkSlotHold)로 되돌려도 붙잡을 수 있게 그 모양(받는 값이 매물 번호 하나)도 본다
 */
function isHoldCheck(request: Request, slotId: string): boolean {
  const url = new URL(request.url());
  if (url.pathname === '/api/holds/slot') return url.searchParams.get('slotId') === slotId;
  return isServerCall(request) && request.postData() === JSON.stringify([slotId]);
}

/** 화면이 이 매물이 풀렸는지 물은 수를 세기 시작한다. 지금까지 센 수를 돌려주는 함수를 준다 */
function countHoldChecks(page: Page, slotId: string): () => number {
  let checks = 0;
  page.on('request', (request) => {
    if (isHoldCheck(request, slotId)) checks += 1;
  });
  return () => checks;
}

/** 이 매물이 풀렸는지 물은 답을 붙잡아 둔다(느린 인터넷). asked는 지금까지 물은 수이고, answer를 부르면 답이 온다 */
async function holdCheckAnswers(page: Page, slotId: string) {
  let asked = 0;
  let answer: () => void = () => {};
  const answered = new Promise<void>((resolve) => {
    answer = resolve;
  });
  await page.route('**/*', async (route) => {
    if (isHoldCheck(route.request(), slotId)) {
      asked += 1;
      await answered;
    }
    await route.fallback();
  });
  return {
    asked: () => asked,
    answer: async () => {
      answer();
      await page.unrouteAll({ behavior: 'wait' });
    },
  };
}

/** 이 매물을 관심 매물로 둔 손님 수 */
async function countInterests(slotId: string): Promise<number> {
  const rows = await withDb((sql) => sql`select 1 from slot_interests where slot_id = ${slotId}`);
  return rows.length;
}

/** 이 탭이 가려지거나 다시 보이는 것처럼 바꾼다(로봇 브라우저는 탭을 바꿔도 늘 보인다고 답한다) */
async function look(page: Page, state: DocumentVisibilityState) {
  await page.evaluate((value) => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => value });
    document.dispatchEvent(new Event('visibilitychange'));
  }, state);
}

/** 테스트가 넣은 매물·시간대와 그 안의 칸을 지운다. 실패해서 다시 돌 때 남은 것이 겹치지 않게 앞뒤로 부른다 */
async function cleanUp() {
  await releaseHoldsOf(PAYER);
  // [예약하기]로 만든 칸은 홀딩 기록(X-305)이 가리켜서 기록을 먼저 지운다
  await withDb(
    (sql) => sql`
      delete from slot_hold_logs where slot_id in (select id from slots where menu_name = ${SERVICE})`,
  );
  // 관심 매물로 둔 매물도 관심 기록이 가리킨다
  await withDb(
    (sql) => sql`
      delete from slot_interests where slot_id in (select id from slots where menu_name = ${SLOT})`,
  );
  await removeOwnSlots([SLOT, SERVICE]);
  await withDb(async (sql) => {
    const windows = await sql<{ id: string }[]>`
      delete from slot_window_menus where menu_name = ${SERVICE} returning window_id as id`;
    for (const { id } of windows) await sql`delete from slot_windows where id = ${id}`;
  });
}
