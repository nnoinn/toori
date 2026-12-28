import { expect, type Page, test } from '@playwright/test';

import { CHOSEN_MENU_GONE_MESSAGE } from '@/app/owner/(console)/slots/menu-gone';

import { withDb } from './support/seed';
import {
  chooseRate,
  fillSingleSlot,
  fillWindow,
  openWithTempMenu,
  removeTempMenu,
} from './support/temp-menu';

// 매물을 올리거나 고치던 중 고른 메뉴를 숨기면, 빈 화면 대신 안내와 함께 메뉴를 고르는 단계가 열린다(#1034 원-6, SLOT-23).
// 시드 원장님 L에 이 테스트만 쓰는 메뉴를 넣고(support/temp-menu.ts) 그 메뉴를 숨긴다. 샵 L의 원래 메뉴는 커트 하나다
const MENU = '숨길 커트';
const PRICE = 30_000;
const RATE = 30;

// 원장님 화면의 폰 배치는 사이클 5단계에서 만들어서, 그 전까지 PC에서만 본다(#592 3차 폰 크기 실행에서 건너뛴다)
test.skip(
  ({ isMobile }) => isMobile,
  '원장님 화면의 폰 배치는 사이클 5단계에서 만들어서, 그 전까지 PC에서만 본다',
);

test.beforeEach(() => removeTempMenu(MENU));
test.afterEach(() => removeTempMenu(MENU));

test('한 시술 매물을 ③까지 고른 채 메뉴 설정에서 그 메뉴를 숨기고 돌아오면, 안내와 함께 ①이 열리고 할인율은 남는다', async ({
  page,
  context,
  baseURL,
}) => {
  await openWithTempMenu(context, baseURL!, { name: MENU, listPrice: PRICE });
  await fillSingleSlot(page, MENU, RATE);

  await hideInSettings(page);
  await expect(page.getByText(CHOSEN_MENU_GONE_MESSAGE)).toBeVisible();
  const services = card(page, '① 어떤 서비스를 올릴까요?');
  await expect(services).toBeVisible();
  await expect(services.getByRole('button', { name: new RegExp(MENU) })).toHaveCount(0);
  await expect(next(page)).toBeDisabled();

  // 다른 메뉴를 고르면 안내가 사라지고, 고른 날짜와 할인율은 남아 있다. 시각은 다시 고른다
  await services.getByRole('button', { name: /커트/ }).click();
  await expect(page.getByText(CHOSEN_MENU_GONE_MESSAGE)).toHaveCount(0);
  await next(page).click();
  await expect(next(page)).toBeDisabled();
  await page
    .getByRole('region', { name: '시작 시각' })
    .getByRole('button', { name: '11:00', exact: true })
    .click();
  await next(page).click();
  await expect(
    page
      .getByRole('radiogroup', { name: '할인율', exact: true })
      .getByRole('radio', { name: `${RATE}%`, exact: true }),
  ).toBeChecked();
});

test('매물 수정 화면을 연 사이 다른 사람이 그 메뉴를 숨기면, [저장하기]를 누를 때 저장하지 않고 안내와 함께 ①이 열린다', async ({
  page,
  context,
  baseURL,
}) => {
  const menu = await openWithTempMenu(context, baseURL!, { name: MENU, listPrice: PRICE });
  await fillSingleSlot(page, MENU, RATE);
  await page.getByRole('button', { name: '등록하기', exact: true }).click();
  await expect(page.getByText('매물을 올렸어요')).toBeVisible();
  const [created] = await slotsOf(menu.id);
  expect(created).toMatchObject({ discountRate: RATE });

  await page.goto(`/owner/slots/${created.id}/edit`);
  await chooseRate(page, '할인율', 40);
  await withDb((sql) => sql`update menus set hidden_at = now() where id = ${menu.id}`);
  await page.getByRole('button', { name: '저장하기', exact: true }).click();

  await expect(page.getByText(CHOSEN_MENU_GONE_MESSAGE)).toBeVisible();
  const services = card(page, '① 어떤 서비스를 올릴까요?');
  await expect(services.getByRole('button', { name: /커트/ })).toHaveCount(1);
  await expect(services.getByRole('button', { name: new RegExp(MENU) })).toHaveCount(0);
  expect(await slotsOf(menu.id), '매물은 그대로다').toEqual([created]);
});

test('시간대 매물을 ④까지 고른 채 고른 서비스를 모두 숨기고 돌아오면, 안내와 함께 ②가 열리고 고른 시간은 남는다', async ({
  page,
  context,
  baseURL,
}) => {
  await openWithTempMenu(context, baseURL!, { name: MENU, listPrice: PRICE });
  await fillWindow(page, MENU, RATE);
  await expect(card(page, '④ 이대로 올릴까요?')).toBeVisible();

  await hideInSettings(page);
  await expect(page.getByText(CHOSEN_MENU_GONE_MESSAGE)).toBeVisible();
  const services = card(page, '② 어떤 서비스를 올릴까요?');
  await expect(services).toBeVisible();
  await expect(services.getByRole('button', { name: new RegExp(MENU) })).toHaveCount(0);
  await expect(next(page)).toBeDisabled();

  await services.getByRole('button', { name: /커트/ }).click();
  await expect(page.getByText(CHOSEN_MENU_GONE_MESSAGE)).toHaveCount(0);
  await expect(next(page)).toBeEnabled();
  await page.getByRole('button', { name: '이전', exact: true }).click();
  await expect(page.getByText('고른 시간:')).toContainText('11:00~13:00');
});

const next = (page: Page) => page.getByRole('button', { name: '다음', exact: true });

const card = (page: Page, title: string) =>
  page.locator('[data-slot=card]').filter({ hasText: title });

/** 메뉴로 메뉴·가격표에 가서 그 메뉴를 [숨기기] 하고, 뒤로 두 번 눌러 고르던 화면으로 돌아온다 */
async function hideInSettings(page: Page) {
  await page.getByRole('link', { name: '매장 설정', exact: true }).click();
  await page
    .getByRole('main')
    .getByRole('link', { name: /^메뉴·가격표/ })
    .click();
  await page
    .getByRole('listitem')
    .filter({ hasText: MENU })
    .getByRole('button', { name: '숨기기', exact: true })
    .click();
  await expect(page.getByRole('heading', { name: '숨긴 메뉴 1개' })).toBeVisible();
  await page.goBack();
  await page.goBack();
}

/** 그 메뉴로 올린 한 시술 매물 */
async function slotsOf(menuId: string) {
  const rows = await withDb(
    (sql) => sql<{ id: string; discountRate: number; updatedAt: Date }[]>`
      select id, discount_rate as "discountRate", updated_at as "updatedAt"
      from slots where menu_id = ${menuId} order by created_at`,
  );
  return [...rows];
}
