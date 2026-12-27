import { expect, test } from '@playwright/test';

import { withDb } from './support/seed';
import {
  chooseRate,
  fillSingleSlot,
  fillWindow,
  insertCancelledSlot,
  openWithTempMenu,
  removeTempMenu,
} from './support/temp-menu';

// 매물을 올리거나 고치는 화면을 연 사이 메뉴의 정가·옵션이 바뀌면 한 번 멈춰서 지금 금액을 보여 주고,
// 한 번 더 누르면 그 금액으로 저장한다(#1034 105번·원-8, SLOT-20). 한 시술 등록·수정, 재등록, 시간대 등록을 차례로 본다.
// 시드 원장님 L에 이 테스트만 쓰는 메뉴를 넣고(support/temp-menu.ts), 화면을 연 뒤 DB에서 정가를 바꾼다
const MENU = '정가 확인 커트';
const PRICE = 30_000;
const NEW_PRICE = 32_000;
const LAST_PRICE = 35_000;
const RATE = 30;
const LENGTH = [{ id: 'length', name: '기장 추가', amount: 10_000 }];
const PRESS_AGAIN = '확인하고 한 번 더 눌러 주세요';

// 원장님 화면의 폰 배치는 사이클 5단계에서 만들어서, 그 전까지 PC에서만 본다(#592 3차 폰 크기 실행에서 건너뛴다)
test.skip(
  ({ isMobile }) => isMobile,
  '원장님 화면의 폰 배치는 사이클 5단계에서 만들어서, 그 전까지 PC에서만 본다',
);

test.beforeEach(() => removeTempMenu(MENU));
test.afterEach(() => removeTempMenu(MENU));

test('매물 등록과 수정 화면을 연 사이 메뉴의 정가·옵션이 바뀌면 한 번 멈춰서 지금 금액을 보여 주고, 한 번 더 누르면 그 금액으로 저장한다', async ({
  page,
  context,
  baseURL,
}) => {
  const menu = await openWithTempMenu(context, baseURL!, { name: MENU, listPrice: PRICE });

  // 1. 등록: ③ 할인율까지 고른 뒤 다른 곳에서 정가와 옵션이 바뀐다
  await fillSingleSlot(page, MENU, RATE);
  await expect(page.getByText(`정가 ${won(PRICE)}`).first()).toBeVisible();
  await changeMenu(menu.id, NEW_PRICE, LENGTH);

  const register = page.getByRole('button', { name: '등록하기', exact: true });
  await register.click();
  await expect(
    page.getByText(
      `그사이 ${MENU}의 정가가 ${won(PRICE)}에서 ${won(NEW_PRICE)}으로, 옵션이 바뀌었어요. ${PRESS_AGAIN}`,
    ),
  ).toBeVisible();
  await expect(page.getByText(`정가 ${won(NEW_PRICE)}`).first()).toBeVisible();
  await expect(page.getByRole('region', { name: '손님이 고를 수 있는 옵션' })).toContainText(
    '기장 추가',
  );
  expect(await slotsOf(menu.id), '아직 올라가지 않는다').toEqual([]);

  await register.click();
  await expect(page.getByText('매물을 올렸어요')).toBeVisible();
  const [created, ...others] = await slotsOf(menu.id);
  expect(others).toEqual([]);
  expect(created).toMatchObject({
    listPrice: NEW_PRICE,
    salePrice: salePriceOf(NEW_PRICE, RATE),
    options: LENGTH,
  });

  // 2. 수정: 그 매물의 수정 화면을 연 사이 정가가 또 바뀐다. 멈춘 뒤에도 고른 할인율(40%)은 그대로다
  await page.goto(`/owner/slots/${created.id}/edit`);
  await chooseRate(page, '할인율', 40);
  await changeMenu(menu.id, LAST_PRICE, LENGTH);
  const save = page.getByRole('button', { name: '저장하기', exact: true });
  await save.click();
  await expect(page.getByText(priceChanged(NEW_PRICE, LAST_PRICE))).toBeVisible();
  await expect(page.getByText(`정가 ${won(LAST_PRICE)}`).first()).toBeVisible();
  expect(await slotsOf(menu.id), '아직 고쳐지지 않는다').toEqual([created]);

  await save.click();
  await expect(page.getByText('매물을 고쳤어요')).toBeVisible();
  expect(await slotsOf(menu.id)).toEqual([
    { ...created, listPrice: LAST_PRICE, salePrice: salePriceOf(LAST_PRICE, 40) },
  ]);
});

test('재등록 화면을 연 사이 메뉴의 정가가 바뀌면 한 번 멈춰서 지금 금액을 보여 주고, 한 번 더 누르면 그 금액으로 올라간다', async ({
  page,
  context,
  baseURL,
}) => {
  const menu = await openWithTempMenu(context, baseURL!, { name: MENU, listPrice: PRICE });
  const original = await insertCancelledSlot(menu, RATE);

  await page.goto(`/owner/slots/${original}/relist`);
  await expect(page.getByText('예약이 취소됐어요. 같은 매물을 다시 올릴까요?')).toBeVisible();
  await expect(page.getByText(won(salePriceOf(PRICE, RATE))).first()).toBeVisible();
  await changeMenu(menu.id, NEW_PRICE, []);

  const relist = page.getByRole('button', { name: '예, 다시 올리기', exact: true });
  await relist.click();
  await expect(page.getByText(priceChanged(PRICE, NEW_PRICE))).toBeVisible();
  await expect(page.getByText(won(salePriceOf(NEW_PRICE, RATE))).first()).toBeVisible();
  expect(await slotsOf(menu.id), '원래 매물뿐이다').toHaveLength(1);

  await relist.click();
  await expect(page).toHaveURL(/\/owner$/);
  const relisted = (await slotsOf(menu.id)).filter((slot) => slot.id !== original);
  expect(relisted).toEqual([
    expect.objectContaining({ listPrice: NEW_PRICE, salePrice: salePriceOf(NEW_PRICE, RATE) }),
  ]);
});

test('시간대 매물 등록 화면을 연 사이 고른 서비스의 정가가 바뀌면 한 번 멈춰서 지금 금액을 보여 주고, 한 번 더 누르면 그 금액으로 올라간다', async ({
  page,
  context,
  baseURL,
}) => {
  const menu = await openWithTempMenu(context, baseURL!, { name: MENU, listPrice: PRICE });

  await fillWindow(page, MENU, RATE);
  // 확인 칸 안에서만 금액을 본다. 샵 L의 원래 메뉴 커트의 정가도 21,000원이라, 숨은 ② 서비스 목록의 글자와 헷갈린다
  const confirm = page.locator('[data-slot=card]').filter({ hasText: '④ 이대로 올릴까요?' });
  await expect(confirm.getByText(won(salePriceOf(PRICE, RATE))).first()).toBeVisible();
  await changeMenu(menu.id, NEW_PRICE, []);

  const register = page.getByRole('button', { name: '등록하기', exact: true });
  await register.click();
  await expect(page.getByText(priceChanged(PRICE, NEW_PRICE))).toBeVisible();
  await expect(confirm.getByText(won(salePriceOf(NEW_PRICE, RATE))).first()).toBeVisible();
  expect(await windowPricesOf(menu.id), '아직 올라가지 않는다').toEqual([]);

  await register.click();
  await expect(page.getByText('시간대 1개를 올렸어요')).toBeVisible();
  expect(await windowPricesOf(menu.id)).toEqual([
    { listPrice: NEW_PRICE, salePrice: salePriceOf(NEW_PRICE, RATE) },
  ]);
});

/** 화면의 금액 모양. 예: 17,500원 */
const won = (amount: number) => `${amount.toLocaleString('ko-KR')}원`;

/** 할인가: 정가 × (1 − 할인율)을 그대로(원 미만 버림, S-203) */
const salePriceOf = (listPrice: number, rate: number) =>
  Math.floor((listPrice * (100 - rate)) / 100);

const priceChanged = (from: number, to: number) =>
  `그사이 ${MENU}의 정가가 ${won(from)}에서 ${won(to)}으로 바뀌었어요. ${PRESS_AGAIN}`;

/** 다른 곳에서 메뉴를 고친 것처럼 DB의 정가와 옵션을 바꾼다 */
async function changeMenu(menuId: string, listPrice: number, options: typeof LENGTH) {
  await withDb(
    (sql) => sql`
      update menus set list_price = ${listPrice}, extra_options = ${sql.json(options)}
      where id = ${menuId}`,
  );
}

/** 그 메뉴로 올린 한 시술 매물(올린 순서) */
async function slotsOf(menuId: string) {
  const rows = await withDb(
    (sql) => sql<{ id: string; listPrice: number; salePrice: number; options: unknown }[]>`
      select id, list_price as "listPrice", sale_price as "salePrice", extra_options as options
      from slots where menu_id = ${menuId} order by created_at`,
  );
  return [...rows];
}

/** 그 메뉴가 든 시간대의 정가와 할인가 */
async function windowPricesOf(menuId: string) {
  const rows = await withDb(
    (sql) => sql<{ listPrice: number; salePrice: number }[]>`
      select list_price as "listPrice", sale_price as "salePrice"
      from slot_window_menus where menu_id = ${menuId}`,
  );
  return [...rows];
}
