import { expect, type Page, test } from '@playwright/test';

import { withDb } from './support/seed';
import { insertCancelledSlot, openWithTempMenu, removeTempMenu } from './support/temp-menu';

// 재등록 화면을 연 사이 올릴 수 없게 된 때(#1034 109번, SLOT-29). 새 매물은 올라가지 않고, 버튼 대신 까닭과 [대시보드로]가 보인다.
// 두 사람이 정말 동시에 누르는 것은 relist-concurrency.db.test.ts가 본다. 여기서는 같은 계정의 창 두 개로 화면을 본다.
// 시드 원장님 L에 이 테스트만 쓰는 메뉴와 취소된 매물을 넣고 끝나면 지운다(support/temp-menu.ts)
const MENU = '늦은 재등록 커트';
const RATE = 30;
const MINUTE_MS = 60 * 1000;

// 원장님 화면의 폰 배치는 사이클 5단계에서 만들어서, 그 전까지 PC에서만 본다(#592 3차 폰 크기 실행에서 건너뛴다)
test.skip(
  ({ isMobile }) => isMobile,
  '원장님 화면의 폰 배치는 사이클 5단계에서 만들어서, 그 전까지 PC에서만 본다',
);

test.beforeEach(() => removeTempMenu(MENU));
test.afterEach(() => removeTempMenu(MENU));

test('재등록 화면을 두 사람이 같이 열면 새 매물은 하나만 올라가고, 늦게 누른 쪽은 버튼 대신 까닭과 [대시보드로]를 본다', async ({
  page,
  context,
  baseURL,
}) => {
  const menu = await openWithTempMenu(context, baseURL!, { name: MENU, listPrice: 30_000 });
  const original = await insertCancelledSlot(menu, RATE);
  const other = await context.newPage();
  for (const tab of [page, other]) await openRelist(tab, original);

  await yes(page).click();
  await expect(page).toHaveURL(/\/owner$/);
  await yes(other).click();
  await expectCannotRelist(other, '이미 다시 올렸어요');
  expect(await relistedCount(original), '새 매물은 하나만 있다').toBe(1);

  await other.getByRole('link', { name: '대시보드로', exact: true }).click();
  await expect(other).toHaveURL(/\/owner$/);
});

test('재등록 화면을 연 사이 같은 시간에 새 매물을 올렸거나 시작 20분 안이 되면 올라가지 않고, 버튼 대신 까닭이 보인다', async ({
  page,
  context,
  baseURL,
}) => {
  const menu = await openWithTempMenu(context, baseURL!, { name: MENU, listPrice: 30_000 });
  const original = await insertCancelledSlot(menu, RATE);

  // 1. 같은 시간에 새 매물: 다른 시각으로 새로 올릴 수 있게 [매물 등록하기]도 있다
  await openRelist(page, original);
  const taken = await postSameTime(original);
  await yes(page).click();
  await expectCannotRelist(page, /다른 시각을 골라 주세요$/);
  await expect(page.getByRole('link', { name: '매물 등록하기', exact: true })).toBeVisible();
  await withDb((sql) => sql`delete from slots where id = ${taken}`);

  // 2. 시작 20분 안
  await openRelist(page, original);
  await startIn(original, 10);
  await yes(page).click();
  await expectCannotRelist(page, '시작 20분 전까지 올릴 수 있어요');
  expect(await relistedCount(original), '새 매물은 올라가지 않는다').toBe(0);
});

async function openRelist(page: Page, slotId: string) {
  await page.goto(`/owner/slots/${slotId}/relist`);
  await expect(yes(page)).toBeEnabled();
}

function yes(page: Page) {
  return page.getByRole('button', { name: '예, 다시 올리기', exact: true });
}

/** 까닭과 [대시보드로]만 있고 [예, 다시 올리기]는 없다 */
async function expectCannotRelist(page: Page, reason: string | RegExp) {
  await expect(page.getByText('재등록할 수 없어요', { exact: true })).toBeVisible();
  await expect(page.getByText(reason)).toBeVisible();
  await expect(page.getByRole('link', { name: '대시보드로', exact: true })).toBeVisible();
  await expect(yes(page)).toHaveCount(0);
}

/** 그 매물과 같은 서비스·시간의 게시예정 매물을 올린다 */
async function postSameTime(slotId: string): Promise<string> {
  const [row] = await withDb(
    (sql) => sql<{ id: string }[]>`
      insert into slots (shop_id, menu_id, service_type, menu_name, list_price, duration_minutes,
        discount_rate, sale_price, new_customer_only, start_at, end_at, publish_at, status, created_by)
      select shop_id, menu_id, service_type, menu_name, list_price, duration_minutes,
        discount_rate, sale_price, new_customer_only, start_at, end_at, publish_at, 'scheduled', created_by
      from slots where id = ${slotId}
      returning id`,
  );
  return row.id;
}

/** 취소된 매물의 시작을 지금부터 몇 분 뒤로 옮긴다(화면을 오래 열어 둔 것과 같다) */
async function startIn(slotId: string, minutes: number) {
  const startAt = new Date(Date.now() + minutes * MINUTE_MS);
  await withDb(
    (sql) => sql`
      update slots set start_at = ${startAt}, end_at = ${new Date(startAt.getTime() + 60 * MINUTE_MS)},
        publish_at = ${new Date(startAt.getTime() - 48 * 60 * MINUTE_MS)}
      where id = ${slotId}`,
  );
}

/** 그 매물로 재등록한 새 매물 수 */
async function relistedCount(slotId: string): Promise<number> {
  const [row] = await withDb(
    (sql) => sql<{ count: number }[]>`
      select count(*)::int as count from slots where relisted_from_slot_id = ${slotId}`,
  );
  return row.count;
}
