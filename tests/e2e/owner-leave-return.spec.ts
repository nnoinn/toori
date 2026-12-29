import { type BrowserContext, expect, type Page, test } from '@playwright/test';

import { ownerShopId, signInAs, withDb } from './support/seed';
import { fillSingleSlot, openWithTempMenu, removeTempMenu } from './support/temp-menu';

// 적던 중에 다른 화면에 갔다가 돌아오는 경우(#1034 98번, ERR-10). Next.js는 떠난 화면을 상태 그대로 다시 보여 준다(Activity).
// 적던 값은 남고, 저장을 마친 매물 등록은 처음 상태로 열리고(#534), "저장했어요" 안내는 지워진다.
// 매물이 없는 시드 원장님 L에서 보고, 넣은 메뉴·매물과 고친 샵 소개·링크는 끝나면 되돌린다
const OWNER = 'owner-l';
const OWNER_EMAIL = 'owner-l@seed.test';
const MENU = 'E2E 떠났다 돌아오기';
const ABOUT = 'E2E 돌아와도 남는 샵 소개';
const LINK = 'https://www.instagram.com/toori_e2e';

let original: { description: string | null; instagramUrl: string | null } | null = null;

test.skip(
  ({ isMobile }) => isMobile,
  '원장님 화면의 폰 배치는 사이클 5단계에서 만들어서, 그 전까지 PC에서만 본다',
);

async function cleanUp() {
  await removeTempMenu(MENU);
  if (!original) return;
  const { description, instagramUrl } = original;
  await withDb(
    (sql) => sql`
      update shops set description = ${description}, instagram_url = ${instagramUrl}
      where id = (${ownerShopId(sql, OWNER_EMAIL)})`,
  );
  original = null;
}

test.beforeEach(cleanUp);
test.afterEach(cleanUp);

test('매물을 고르다 다른 메뉴에 갔다 오면 고르던 단계와 할인율이 남고, 등록을 마치고 갔다 오면 처음 상태로 열린다', async ({
  page,
  context,
  baseURL,
}) => {
  await openWithTempMenu(context, baseURL!, { name: MENU, listPrice: 30_000 });
  await fillSingleSlot(page, MENU, 30);
  const rate = page
    .getByRole('radiogroup', { name: '할인율', exact: true })
    .getByRole('radio', { name: '30%', exact: true });
  await expect(rate).toBeChecked();

  // [뒤로]로 돌아와도, 메뉴의 [매물 등록]으로 돌아와도 고르던 것이 남는다
  await leave(page);
  await page.goBack();
  await expect(rate).toBeChecked();
  await leave(page);
  await page.getByRole('link', { name: '매물 등록', exact: true }).click();
  await expect(rate).toBeChecked();

  await page.getByRole('button', { name: '등록하기', exact: true }).click();
  await expect(page.getByText('매물을 올렸어요').filter({ visible: true })).toBeVisible();
  await leave(page);
  await page.goBack();
  await expect(page.getByText('① 어떤 서비스를 올릴까요?').filter({ visible: true })).toBeVisible();
  await expect(page.getByText('매물을 올렸어요').filter({ visible: true })).toHaveCount(0);
});

for (const { title, path, label, text } of [
  { title: '샵 정보', path: '/owner/settings/shop', label: '고객에게 보여줄 샵 소개', text: ABOUT },
  { title: '외부 링크', path: '/owner/settings/images', label: '인스타그램', text: LINK },
]) {
  test(`적다가 다른 메뉴에 갔다 오면 적던 값이 남고, 저장한 뒤 갔다 오면 "저장했어요"만 지워진다: ${title}`, async ({
    page,
    context,
    baseURL,
  }) => {
    await openSettings(context, baseURL!);
    await page.goto(path);
    const field = page.getByLabel(label);
    await field.fill(text);
    await leave(page);
    await page.goBack();
    await expect(field).toHaveValue(text);

    await page.getByRole('button', { name: '저장', exact: true }).click();
    const saved = page.getByText('저장했어요', { exact: true }).filter({ visible: true });
    await expect(saved).toBeVisible();
    await leave(page);
    await page.goBack();
    await expect(field).toHaveValue(text);
    await expect(saved).toHaveCount(0);
  });
}

/** 메뉴의 [정산]으로 떠난다. 다 옮겨 간 뒤에 돌아와야 화면이 숨었다가 다시 보인다 */
async function leave(page: Page) {
  await page.getByRole('link', { name: '정산', exact: true }).click();
  await expect(page.getByRole('heading', { name: '정산 내역', level: 1 })).toBeVisible();
}

/** 끝나고 되돌릴 값을 적어 두고 원장님 L로 들어온다 */
async function openSettings(context: BrowserContext, baseURL: string) {
  original = await withDb(async (sql) => {
    const [row] = await sql<{ description: string | null; instagramUrl: string | null }[]>`
      select description, instagram_url as "instagramUrl" from shops
      where id = (${ownerShopId(sql, OWNER_EMAIL)})`;
    return row;
  });
  await signInAs(context, OWNER, baseURL);
}
