import { expect, type Page, test } from '@playwright/test';

import { withDb } from './support/seed';
import { loseNextReply } from './support/server-calls';
import {
  fillSingleSlot,
  fillWindow,
  insertCancelledSlot,
  openWithTempMenu,
  removeTempMenu,
} from './support/temp-menu';

// 매물이 올라갔는데 답을 받기 전에 연결이 끊긴 때(#1034 원-7, SLOT-21). 고른 값을 그대로 두고 다시 누르라고 안내하고,
// 다시 누르면 매물은 하나만 있고 이미 올라갔다고 알려 준다. 시드 원장님 L에 이 테스트만 쓰는 메뉴를 넣는다(support/temp-menu.ts)
const MENU = '연결 확인 커트';
const RATE = 30;
const RESULT_UNKNOWN = '결과를 받지 못했어요. 연결을 확인하고 다시 눌러 주세요';

// 원장님 화면의 폰 배치는 사이클 5단계에서 만들어서, 그 전까지 PC에서만 본다(#592 3차 폰 크기 실행에서 건너뛴다)
test.skip(
  ({ isMobile }) => isMobile,
  '원장님 화면의 폰 배치는 사이클 5단계에서 만들어서, 그 전까지 PC에서만 본다',
);

test.beforeEach(() => removeTempMenu(MENU));
test.afterEach(() => removeTempMenu(MENU));

test('매물이 올라갔는데 답을 받지 못해 [등록하기]를 다시 누르면 매물은 하나만 있고, 이미 올라간 매물이라고 알리며 대시보드로 갈 수 있다', async ({
  page,
  context,
  baseURL,
}) => {
  const menu = await openWithTempMenu(context, baseURL!, { name: MENU, listPrice: 30_000 });
  await fillSingleSlot(page, MENU, RATE);

  await pressAndLoseReply(page, '등록하기', 'discountRate');
  await expect.poll(() => countOf('slots', menu.id), { message: '올라간 매물' }).toBe(1);

  await pressAgain(page);
  expect(await countOf('slots', menu.id), '하나만 있다').toBe(1);
});

test('시간대가 올라갔는데 답을 받지 못해 [등록하기]를 다시 누르면 시간대는 하나만 있고, 이미 올라간 매물이라고 알리며 대시보드로 갈 수 있다', async ({
  page,
  context,
  baseURL,
}) => {
  const menu = await openWithTempMenu(context, baseURL!, { name: MENU, listPrice: 30_000 });
  await fillWindow(page, MENU, RATE);

  await pressAndLoseReply(page, '등록하기', 'ranges');
  await expect
    .poll(() => countOf('slot_window_menus', menu.id), { message: '올라간 시간대' })
    .toBe(1);

  await pressAgain(page);
  expect(await countOf('slot_window_menus', menu.id), '하나만 있다').toBe(1);
});

test('재등록했는데 답을 받지 못해 [예, 다시 올리기]를 다시 누르면 새 매물은 하나만 있고 이미 다시 올렸다고 알린다', async ({
  page,
  context,
  baseURL,
}) => {
  const menu = await openWithTempMenu(context, baseURL!, { name: MENU, listPrice: 30_000 });
  const original = await insertCancelledSlot(menu, RATE);
  await page.goto(`/owner/slots/${original}/relist`);

  await pressAndLoseReply(page, '예, 다시 올리기', original);
  // 원래 매물과 새 매물
  await expect.poll(() => countOf('slots', menu.id), { message: '새 매물' }).toBe(2);

  await page.getByRole('button', { name: '예, 다시 올리기', exact: true }).click();
  await expect(page.getByText('이미 다시 올렸어요')).toBeVisible();
  expect(await countOf('slots', menu.id), '새 매물은 하나만 있다').toBe(2);
});

/** 버튼을 누르고 그 답을 버린다. 화면은 그대로이고 다시 누르라고 안내한다 */
async function pressAndLoseReply(page: Page, button: string, contains: string) {
  const reply = await loseNextReply(page, contains);
  await page.getByRole('button', { name: button, exact: true }).click();
  await expect(page.getByText(RESULT_UNKNOWN)).toBeVisible();
  expect(reply.lost(), '버린 답').toBe(1);
  await expect(page.getByRole('button', { name: button, exact: true })).toBeEnabled();
}

/** [등록하기]를 다시 누르면 이미 올라갔다고 알리고, [대시보드로]로 나간다 */
async function pressAgain(page: Page) {
  await page.getByRole('button', { name: '등록하기', exact: true }).click();
  await expect(page.getByText('이미 올라간 매물이에요')).toBeVisible();
  await expect(page.getByText(RESULT_UNKNOWN)).toBeHidden();
  await page.getByRole('link', { name: '대시보드로', exact: true }).click();
  await expect(page).toHaveURL(/\/owner$/);
}

/** 그 메뉴가 든 줄 수. 시간대는 하나에 이 메뉴 한 줄이다 */
async function countOf(table: 'slots' | 'slot_window_menus', menuId: string): Promise<number> {
  return withDb(async (sql) => {
    const [row] = await sql<{ count: number }[]>`
      select count(*)::int as count from ${sql(table)} where menu_id = ${menuId}`;
    return row.count;
  });
}
