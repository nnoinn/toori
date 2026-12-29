import { expect, type Page, test } from '@playwright/test';

import { CHOSEN_START_PASSED_MESSAGE } from '@/app/owner/(console)/slots/start-passed';
import {
  CHOSEN_ALL_PASSED_MESSAGE,
  CHOSEN_CELLS_PASSED_MESSAGE,
} from '@/app/owner/(console)/slots/window/window-cells';

import { firstOpenDateKey } from './support/dates';
import { fillSingleSlot, fillWindow, openWithTempMenu, removeTempMenu } from './support/temp-menu';

// 매물 등록 화면을 열어 둔 사이 시간이 지나면, 이미 지난 시각을 고를 수 없고 고른 값도 다시 고르게 한다(SLOT-27, #1034 101번).
// 브라우저 시계만 앞으로 돌린다(서버 시각은 그대로). 딱 20분 같은 경계는 단위 테스트(start-passed.test.ts, window-cells.test.ts)가 본다
const MENU = 'E2E 시계 커트';
const PRICE = 30_000;
const RATE = 30;
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

// 원장님 화면의 폰 배치는 사이클 5단계에서 만들어서, 그 전까지 PC에서만 본다
test.skip(
  ({ isMobile }) => isMobile,
  '원장님 화면의 폰 배치는 사이클 5단계에서 만들어서, 그 전까지 PC에서만 본다',
);

test.beforeEach(() => removeTempMenu(MENU));
test.afterEach(() => removeTempMenu(MENU));

test('한 시술 매물을 ③까지 고른 채 시작 20분 전이 지나면, 안내와 함께 ②에서 시각만 다시 고르고 할인율은 남는다', async ({
  page,
  context,
  baseURL,
}) => {
  await page.clock.install();
  await openWithTempMenu(context, baseURL!, { name: MENU, listPrice: PRICE });
  await fillSingleSlot(page, MENU, RATE);
  await expect(page.getByText('부터 고객에게 보여요')).toBeVisible();

  // 시작 48시간 안으로 들어오면 게시예정이 아니라 바로 보인다고 알린다
  await goToLeft(page, 47 * HOUR);
  await expect(page.getByText('등록하면 바로 고객에게 보여요')).toBeVisible();
  await goToLeft(page, 22 * MINUTE);
  await expect(page.getByRole('button', { name: '등록하기', exact: true })).toBeEnabled();
  await expect(page.getByText(CHOSEN_START_PASSED_MESSAGE)).toHaveCount(0);

  await goToLeft(page, 18 * MINUTE);
  await expect(page.getByText(CHOSEN_START_PASSED_MESSAGE)).toBeVisible();
  const starts = page.getByRole('region', { name: '시작 시각' });
  await expect(starts.getByRole('button', { name: '11:30', exact: true })).toBeVisible();
  await expect(starts.getByRole('button', { name: '11:00', exact: true })).toHaveCount(0);
  await expect(next(page)).toBeDisabled();

  // 시각만 다시 고르면 고른 할인율로 이어서 올린다
  await starts.getByRole('button', { name: '12:00', exact: true }).click();
  await expect(page.getByText(CHOSEN_START_PASSED_MESSAGE)).toHaveCount(0);
  await next(page).click();
  await expect(
    page
      .getByRole('radiogroup', { name: '할인율', exact: true })
      .getByRole('radio', { name: `${RATE}%`, exact: true }),
  ).toBeChecked();
  await page.getByRole('button', { name: '등록하기', exact: true }).click();
  await expect(page.getByText('매물을 올렸어요')).toBeVisible();
});

test('시간대 매물을 ④까지 고른 채 앞 시간이 지나면, 안내와 함께 ①에서 남은 시간만 고른 것으로 보여 준다', async ({
  page,
  context,
  baseURL,
}) => {
  await page.clock.install();
  await openWithTempMenu(context, baseURL!, { name: MENU, listPrice: PRICE });
  await fillWindow(page, MENU, RATE);
  const confirm = page.locator('[data-slot=card]').filter({ hasText: '④ 이대로 올릴까요?' });
  await goToLeft(page, 22 * MINUTE);
  await expect(confirm).toBeVisible();

  await goToLeft(page, 18 * MINUTE);
  await expect(page.getByText(CHOSEN_CELLS_PASSED_MESSAGE)).toBeVisible();
  await expect(page.getByText('고른 시간:')).toContainText('11:30~13:00');
  const timetable = page.getByRole('group', { name: '시간표' });
  await expect(timetable.getByRole('button', { name: /^11:00~11:30/ })).toBeDisabled();

  // 고른 시간이 모두 지나면 다시 고를 때까지 다음으로 갈 수 없다
  await goToLeft(page, -2 * HOUR);
  await expect(page.getByText(CHOSEN_ALL_PASSED_MESSAGE)).toBeVisible();
  await expect(next(page)).toBeDisabled();
});

const next = (page: Page) => page.getByRole('button', { name: '다음', exact: true });

/** 고른 시각(4일 뒤부터 첫 영업일 11:00)까지 left(ms) 남은 때로 브라우저 시계를 돌린다 */
async function goToLeft(page: Page, left: number) {
  const startAt = Date.parse(`${firstOpenDateKey(4)}T11:00:00+09:00`);
  const now = await page.evaluate(() => Date.now());
  await page.clock.fastForward(startAt - left - now);
}
