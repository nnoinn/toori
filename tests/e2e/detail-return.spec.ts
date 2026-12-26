import { expect, type Locator, type Page, test } from '@playwright/test';

import { insertOwnSlots, ownerShopId, removeOwnSlots, withDb } from './support/seed';

// 매물 상세·샵 프로필을 보다가 다른 화면에 다녀올 때(손 점검 17번, SHOW-37, #1012).
// Next.js는 떠난 화면을 숨겨 두었다가 돌아오면 그대로 다시 보여 준다. 그래서 연 채 떠난 창이 또 떠 있었고,
// 탭을 누를 때마다 방문 기록이 하나씩 쌓여 [뒤로]를 눌러도 화면이 그대로인 일이 있었다.
// 디자이너 E2E와 같은 상록구 시드 샵 K(샘플 헤어 월피)에 매물·디자이너·사진 줄을 넣고, 끝나면 지운다.
// E2E의 로컬 Supabase는 Storage를 꺼 두어서 사진 자리는 사진이 없을 때의 그림으로 보인다(missing-photos.spec.ts)
const OWNER_EMAIL = 'owner-k@seed.test';
const DESIGNER = 'E2E 다녀온 디자이너';
const PHOTO_MARK = 'e2e-detail-return';
/** 지금 매물이 한 쪽(20개)을 넘게 22개. 01처럼 두 자리로 적어 한 이름이 다른 이름에 들어 있지 않게 한다 */
const SLOT_NAMES = Array.from(
  { length: 22 },
  (_, index) => `E2E 다녀온 매물 ${String(index + 1).padStart(2, '0')}`,
);

async function clear() {
  await removeOwnSlots(SLOT_NAMES);
  await withDb(async (sql) => {
    const shop = ownerShopId(sql, OWNER_EMAIL);
    await sql`delete from designers where shop_id = (${shop}) and name = ${DESIGNER}`;
    await sql`delete from shop_images where shop_id = (${shop}) and storage_path like ${`%${PHOTO_MARK}%`}`;
  });
}
test.beforeEach(clear);
test.afterEach(clear);

/** 디자이너가 맡은 매물 count개(이른 순, 두 개씩 같은 시각)와 디자이너 한 명, 샵 사진 세 장 */
async function insertDetail(count: number) {
  const slotIds = await insertOwnSlots(
    OWNER_EMAIL,
    SLOT_NAMES.slice(0, count).map((name, index) => ({
      name,
      hoursLeft: 9 + Math.floor(index / 2),
    })),
  );
  return withDb(async (sql) => {
    const [designer] = await sql<{ id: string; shopId: string }[]>`
      insert into designers (shop_id, name, sort_order)
      values ((${ownerShopId(sql, OWNER_EMAIL)}), ${DESIGNER}, 0)
      returning id, shop_id as "shopId"`;
    await sql`
      update slots set designer_name = ${DESIGNER}, designer_id = ${designer.id}
      where id in ${sql(slotIds)}`;
    const photos = [0, 1, 2].map((index) => ({
      shop_id: designer.shopId,
      kind: 'style',
      storage_path: `shops/${designer.shopId}/${PHOTO_MARK}-${index}.jpg`,
      sort_order: index,
    }));
    await sql`insert into shop_images ${sql(photos)}`;
    return { shopId: designer.shopId, designerId: designer.id, slotIds };
  });
}

const slotRows = (page: Page) =>
  page.getByRole('region', { name: '지금 매물' }).getByRole('listitem');
const viewerOf = (page: Page) => page.getByRole('dialog', { name: /사진 크게 보기$/ });
const slotTitle = (page: Page) =>
  page.getByRole('heading', { level: 2 }).filter({ hasText: SLOT_NAMES[0] });

/** 창이 뜰 때까지 다시 누른다. 화면이 막 열려 버튼이 아직 동작하기 전에 누르면 클릭이 사라질 때가 있다(guide.spec.ts와 같은 문제) */
async function openDialog(trigger: Locator, dialog: Locator) {
  await expect(async () => {
    if (!(await dialog.isVisible())) await trigger.click({ timeout: 2_000 });
    await expect(dialog).toBeVisible({ timeout: 2_000 });
  }).toPass({ timeout: 15_000 });
}

/**
 * 샵 프로필을 열고 첫 매물을 눌러 매물 상세로 간다. 화면이 동작하기 전에 링크를 누르면 주소를 새로 여는 것이라 방문 기록이 달라진다.
 * 그래서 사진 크게 보기를 한 번 열고 닫아, 화면이 동작하기 시작한 것을 본 뒤에 누른다
 */
async function shopToSlot(page: Page, shopId: string, slotId: string) {
  await page.goto(`/shops/${shopId}`);
  await openDialog(page.getByRole('button', { name: '사진 1 크게 보기' }), viewerOf(page));
  await page.keyboard.press('Escape');
  await expect(viewerOf(page)).toBeHidden();
  await slotRows(page).filter({ hasText: SLOT_NAMES[0] }).getByRole('link').click();
  await expect(page).toHaveURL(new RegExp(`/slots/${slotId}$`));
  await expect(slotTitle(page)).toBeVisible();
}

test('매물 상세에서 탭을 여러 번 누르고 샵 프로필에 다녀와도, [뒤로] 한 번에 앞 화면이 하나씩 보인다', async ({
  page,
}) => {
  const { shopId, slotIds } = await insertDetail(1);
  await shopToSlot(page, shopId, slotIds[0]);

  const tabs = page.getByRole('navigation', { name: '매물 정보' });
  for (const name of ['위치', '샵 정보']) {
    const tab = tabs.getByRole('link', { name, exact: true });
    await tab.click();
    await expect(tab).toHaveAttribute('aria-current', 'true');
  }
  await expect(page).toHaveURL(new RegExp(`/slots/${slotIds[0]}#shop-info$`));
  await page.getByRole('link', { name: '샵 프로필 보기' }).click();
  await expect(page).toHaveURL(new RegExp(`/shops/${shopId}$`));
  await expect(slotRows(page).first()).toBeVisible();

  // 예전에는 주소만 매물 상세로 바뀌고 화면은 샵 프로필 그대로였다
  await page.goBack();
  await expect(slotTitle(page)).toBeVisible();
  // 탭을 두 번 눌렀어도 한 번 더 누르면 처음의 샵 프로필이다
  await page.goBack();
  await expect(page).toHaveURL(new RegExp(`/shops/${shopId}$`));
  await expect(slotRows(page).first()).toBeVisible();
});

test('사진 크게 보기나 디자이너 창을 연 채 뒤로 갔다가 다시 와도 창이 닫혀 있다', async ({
  page,
}) => {
  const { shopId, slotIds } = await insertDetail(1);
  await shopToSlot(page, shopId, slotIds[0]);

  for (const [button, dialog] of [
    [page.getByRole('button', { name: '사진 1 크게 보기' }), viewerOf(page)],
    [
      slotTitle(page).getByRole('button', { name: DESIGNER }),
      page.getByRole('dialog', { name: DESIGNER }),
    ],
  ]) {
    await openDialog(button, dialog);
    await page.goBack();
    await expect(slotRows(page).first()).toBeVisible();
    await page.goForward();
    await expect(slotTitle(page)).toBeVisible();
    await expect(dialog).toBeHidden();
  }
});

test('사진 크게 보기에서 화살표를 빠르게 두 번 누르면 두 장 넘어간다', async ({ page }) => {
  const { shopId } = await insertDetail(1);
  await page.goto(`/shops/${shopId}`);
  const viewer = viewerOf(page);
  await openDialog(page.getByRole('button', { name: '사진 1 크게 보기' }), viewer);
  await expect(viewer).toContainText('1 / 3');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  await expect(viewer).toContainText('3 / 3');
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('ArrowLeft');
  await expect(viewer).toContainText('1 / 3');
});

test('샵 프로필 지금 매물이 20개를 넘으면 [더 보기]로 끝까지 보고, 매물에 다녀와도 펼친 그대로다', async ({
  page,
}) => {
  const { shopId } = await insertDetail(SLOT_NAMES.length);
  await page.goto(`/shops/${shopId}`);
  await expect(slotRows(page)).toHaveCount(20);
  const more = page.getByRole('button', { name: '더 보기', exact: true });
  const last = slotRows(page).filter({ hasText: SLOT_NAMES.at(-1) });
  await expect(async () => {
    if (await more.isVisible()) await more.click({ timeout: 1_000 });
    await expect(last).toBeVisible({ timeout: 3_000 });
  }).toPass({ timeout: 15_000 });
  await expect(more).toHaveCount(0);
  for (const name of SLOT_NAMES) {
    await expect(slotRows(page).filter({ hasText: name })).toHaveCount(1);
  }

  await last.getByRole('link').click();
  await expect(
    page.getByRole('heading', { level: 2 }).filter({ hasText: SLOT_NAMES.at(-1) }),
  ).toBeVisible();
  await page.goBack();
  await expect(last).toBeVisible();
});

test('디자이너를 고른 샵 프로필에서 로그인하러 가면, 돌아올 주소에 그 디자이너가 남는다', async ({
  page,
}) => {
  const { shopId, designerId } = await insertDetail(1);
  const chosen = `/shops/${shopId}?designer=${designerId}`;
  await page.goto(chosen);
  const follow = page.getByRole('button', { name: '팔로우', exact: true });
  await expect(async () => {
    if (await follow.isVisible()) await follow.click({ timeout: 1_000 });
    expect(new URL(page.url()).pathname).toBe('/login');
  }).toPass({ timeout: 15_000 });
  expect(new URL(page.url()).searchParams.get('next')).toBe(chosen);
});
