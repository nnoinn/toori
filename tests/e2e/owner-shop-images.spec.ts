import { expect, type Page, test } from '@playwright/test';

import { openFileChooser } from './support/file-chooser';
import { ownerShopId, signInAs, withDb } from './support/seed';

// 매장 설정 > 사진·링크(O6, S-104·S-105, SHOW-19). 원장님이 스타일 사진에 메뉴를 연결하고, 손잡이로 순서를 바꾸고,
// 대표 사진을 지우고, 외부 링크(인스타그램·네이버 플레이스)를 저장한다.
// - E2E의 로컬 Supabase는 Storage를 꺼 두어서(supabase/config.toml) 사진을 실제로 올리지는 못한다. 그래서 테스트가
//   사진 줄(shop_images)을 DB에 바로 넣고 그다음부터를 화면에서 본다. 올리기·경로 확인은 actions.test.ts·store DB 테스트가 본다.
//   지울 때 Storage 파일 지우기가 실패해도 DB는 이미 지웠으므로 화면은 성공으로 보여 준다(actions.ts removeFiles)
// - 사진 주소가 Storage라 화면의 사진은 비어 보이지만, 칸·버튼·순서는 그대로 나온다
// 사진이 없는 시드 원장님 L(샘플 헤어 정왕, scripts/seed-data.mjs)에서 본다. 메뉴 "커트" 하나. 시흥시 샵이라 고객 화면에 나오지 않는다.
// 샵 L은 매물·튜토리얼·디자이너 E2E도 쓴다. 튜토리얼 체크 목록은 사진을 세지 않지만, 넣은 사진과 바꾼 링크는 끝나면 되돌린다
const OWNER = 'owner-l';
const OWNER_EMAIL = 'owner-l@seed.test';
const MENU = '커트';
// 테스트가 넣는 사진 경로 앞머리(샵 폴더 안). 끝나면 이것으로 찾아 지운다
const PATH_MARK = 'e2e-shop-images-';
// 올려 볼 1×1 사진
const PNG =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
const INSTAGRAM = 'https://www.instagram.com/toori_e2e';

type Links = { instagramUrl: string | null; naverPlaceUrl: string | null };
type ImageRow = { id: string; kind: string; menuId: string | null; sortOrder: number };

// 테스트 전 샵 L의 외부 링크. afterEach가 되돌린다
let originalLinks: Links | null = null;

// 원장님 화면의 폰 배치는 사이클 5단계에서 만들어서, 그 전까지 PC에서만 본다(#592 3차 폰 크기 실행에서 건너뛴다)
test.skip(
  ({ isMobile }) => isMobile,
  '원장님 화면의 폰 배치는 사이클 5단계에서 만들어서, 그 전까지 PC에서만 본다',
);

// 넣은 사진 줄을 지우고 링크를 되돌린다. 실패해서 다시 돌 때(GitHub 검사는 한 번 더 돈다) 사진이 쌓이지 않게 한다.
// shop_images는 다른 표가 가리키지 않는다
test.afterEach(async () => {
  await withDb(async (sql) => {
    const shop = () => sql`${ownerShopId(sql, OWNER_EMAIL)}`;
    await sql`delete from shop_images where shop_id = (${shop()}) and storage_path like ${`%${PATH_MARK}%`}`;
    if (originalLinks) {
      await sql`
        update shops set instagram_url = ${originalLinks.instagramUrl},
          naver_place_url = ${originalLinks.naverPlaceUrl}
        where id = (${shop()})`;
    }
  });
});

test('원장님이 스타일 사진에 메뉴를 연결하고 순서를 바꾸고, 대표 사진을 지우고, 외부 링크는 인스타그램·네이버 주소만 저장한다', async ({
  page,
  context,
  baseURL,
}) => {
  const { shopId, menuId } = await readShop();
  originalLinks = await linksOf(shopId);
  // 대표 사진 1장과 스타일 사진 2장(A가 1번째, B가 2번째)
  const ids = await insertImages(shopId);
  await signInAs(context, OWNER, baseURL!);

  // 1. 매장 설정 → 사진·링크: 대표 사진이 있으니 [바꾸기]·[지우기], 스타일 사진은 2/10
  await page.goto('/owner/settings');
  await page.getByRole('link', { name: /^사진·링크/ }).click();
  await expect(page).toHaveURL(/\/owner\/settings\/images$/);
  const mainCard = page
    .locator('[data-slot=card]')
    .filter({ hasText: '매물 목록 카드와 상세 화면 첫 장에 나와요' });
  await expect(mainCard.getByRole('button', { name: '바꾸기' })).toBeVisible();
  await expect(page.getByText('스타일 사진 2/10')).toBeVisible();
  await expect(page.getByRole('combobox', { name: '1번째 사진 메뉴' })).toHaveValue('');

  // 1-1. 연결이 끊긴 채 사진을 올리거나 메뉴를 연결하면 안내하고, 버튼은 다시 누를 수 있다(ERR-05)
  const chooser = await openFileChooser(page, mainCard.getByRole('button', { name: '바꾸기' }));
  await context.setOffline(true);
  await chooser.setFiles({
    name: 'e2e.png',
    mimeType: 'image/png',
    buffer: Buffer.from(PNG, 'base64'),
  });
  await expect(
    page.getByText('결과를 받지 못했어요. 올라간 사진을 확인하고 다시 올려 주세요'),
  ).toBeVisible();
  await expect(mainCard.getByRole('button', { name: '바꾸기' })).toBeEnabled();
  await page.getByRole('combobox', { name: '2번째 사진 메뉴' }).selectOption({ label: MENU });
  await expect(
    page.getByText('결과를 받지 못했어요. 연결을 확인하고 다시 눌러 주세요'),
  ).toBeVisible();

  // 1-2. 전후 사진을 이어 붙인 것처럼 세로로 긴 사진은 폭이 800px보다 좁아지지 않게 줄인다(SHOW-60).
  //      연결이 끊겨 있어 올라가지는 않고, 올리기 전에 줄인 크기만 본다
  const resized = await resizedSizeOf(page, 1080, 4050);
  expect(resized).toBe('800x3000');
  await context.setOffline(false);
  expect((await imagesOf(shopId)).map((row) => row.menuId)).toEqual([null, null, null]);

  // 2. 2번째 사진(B)에 메뉴 "커트"를 연결하면 바로 저장된다
  await page.getByRole('combobox', { name: '2번째 사진 메뉴' }).selectOption({ label: MENU });
  await expect
    .poll(async () => (await imagesOf(shopId)).find((row) => row.id === ids.styleB)?.menuId)
    .toBe(menuId);

  // 3. 순서 바꾸기: 2번째 사진의 손잡이를 키보드로 한 칸 앞으로 옮긴다(스페이스로 잡고 → 왼쪽 화살표 → 스페이스로 놓기).
  //    사진은 여러 칸 모양이라 왼쪽·오른쪽으로 옮긴다. 잡은 직후에는 목록이 칸 자리를 재는 중이라 화살표가 먹지 않을 때가 있어서,
  //    화면 읽기 안내가 "1번째 자리"가 될 때까지 화살표를 다시 누른다(맨 앞에서 더 눌러도 그대로다). 안내 문구는 sortable-list-texts.ts
  //    메뉴 연결을 저장하는 동안(화면을 새로 받을 때까지) 손잡이가 잠겨 있어서, 풀린 뒤에 잡는다(잠긴 손잡이는 스페이스가 먹지 않는다).
  const live = page.locator('[id^="DndLiveRegion"]');
  const handle = page.getByRole('button', { name: '2번째 사진 순서 바꾸기' });
  await expect(handle).toBeEnabled();
  await handle.focus();
  await page.keyboard.press('Space');
  await expect(live).toContainText('2개 중 2번째');
  await expect(async () => {
    await page.keyboard.press('ArrowLeft');
    await expect(live).toContainText('2개 중 1번째 자리예요', { timeout: 500 });
  }).toPass({ timeout: 10_000 });
  await page.keyboard.press('Space');
  await expect(live).toContainText('2개 중 1번째에 놓았어요');
  await expect
    .poll(async () => styleOrder(await imagesOf(shopId)))
    .toEqual([ids.styleB, ids.styleA]);
  // 메뉴를 연결한 B가 이제 1번째다
  await expect(page.getByRole('combobox', { name: '1번째 사진 메뉴' })).toHaveValue(menuId);
  await expect(page.getByRole('combobox', { name: '2번째 사진 메뉴' })).toHaveValue('');

  // 4. 대표 사진 [지우기] → 확인 창 [지우기] → 대표 사진이 빠지고 [올리기]만 남는다. 스타일 사진은 그대로다
  await mainCard.getByRole('button', { name: '지우기' }).click();
  const dialog = page.getByRole('dialog', { name: '사진을 지울까요?' });
  await dialog.getByRole('button', { name: '지우기' }).click();
  await expect(dialog).toBeHidden();
  await expect(mainCard.getByRole('button', { name: '올리기' })).toBeVisible();
  await expect(mainCard.getByRole('button', { name: '지우기' })).toHaveCount(0);
  const left = await imagesOf(shopId);
  expect(
    left.find((row) => row.kind === 'main'),
    '지운 대표 사진',
  ).toBeUndefined();
  expect(styleOrder(left)).toEqual([ids.styleB, ids.styleA]);

  // 5. 외부 링크: 인스타그램 칸에 다른 주소를 넣으면 막고 저장하지 않는다
  const instagram = page.getByLabel('인스타그램', { exact: true });
  await instagram.fill('https://example.com/toori');
  await page.getByRole('button', { name: '저장', exact: true }).click();
  await expect(
    page.getByText('인스타그램 주소만 넣을 수 있어요(https://instagram.com/...)'),
  ).toBeVisible();
  expect(await linksOf(shopId), '막힌 주소는 저장하지 않는다').toEqual(originalLinks);

  // 6. 인스타그램 주소를 넣고 네이버 플레이스는 비우면, 인스타그램만 저장되고 네이버 플레이스는 지워진다
  await instagram.fill(INSTAGRAM);
  await page.getByLabel('네이버 플레이스', { exact: true }).fill('');
  await context.setOffline(true);
  await page.getByRole('button', { name: '저장', exact: true }).click();
  await expect(
    page.getByText('결과를 받지 못했어요. 연결을 확인하고 다시 눌러 주세요'),
  ).toBeVisible();
  await expect(instagram).toHaveValue(INSTAGRAM);
  await context.setOffline(false);
  await page.getByRole('button', { name: '저장', exact: true }).click();
  await expect(page.getByRole('status').filter({ hasText: '저장했어요' })).toBeVisible();
  expect(await linksOf(shopId)).toEqual({ instagramUrl: INSTAGRAM, naverPlaceUrl: null });
});

/** 샵 L id와 메뉴 "커트" id */
async function readShop(): Promise<{ shopId: string; menuId: string }> {
  return withDb(async (sql) => {
    const [shop] = await sql<{ id: string }[]>`${ownerShopId(sql, OWNER_EMAIL)}`;
    expect(shop, '시드 원장님 L의 샵').toBeDefined();
    const [menu] = await sql<{ id: string }[]>`
      select id from menus where shop_id = ${shop.id} and name = ${MENU} and hidden_at is null`;
    expect(menu, `샵 L의 시드 메뉴 ${MENU}`).toBeDefined();
    return { shopId: shop.id, menuId: menu.id };
  });
}

/**
 * 대표 사진 1장과 스타일 사진 2장을 넣는다. 샵 L에 다른 사진이 있으면 화면의 장수·자리가 달라지므로 먼저 없는지 본다.
 * 경로는 화면이 올릴 때 쓰는 모양(샵 id 폴더 안)에 테스트 표시를 붙인다
 */
async function insertImages(
  shopId: string,
): Promise<{ main: string; styleA: string; styleB: string }> {
  return withDb(async (sql) => {
    const [{ count }] = await sql<{ count: number }[]>`
      select count(*)::int as count from shop_images where shop_id = ${shopId}`;
    expect(count, '샵 L의 사진(테스트 전에는 없다)').toBe(0);
    const path = (name: string) => `${shopId}/${PATH_MARK}${name}.jpg`;
    const rows = await sql<{ id: string; storagePath: string }[]>`
      insert into shop_images (shop_id, kind, storage_path, sort_order) values
        (${shopId}, 'main', ${path('main')}, 0),
        (${shopId}, 'style', ${path('style-a')}, 0),
        (${shopId}, 'style', ${path('style-b')}, 1)
      returning id, storage_path as "storagePath"`;
    const idOf = (name: string) => rows.find((row) => row.storagePath === path(name))!.id;
    return { main: idOf('main'), styleA: idOf('style-a'), styleB: idOf('style-b') };
  });
}

async function imagesOf(shopId: string): Promise<ImageRow[]> {
  return withDb(
    (sql) => sql<ImageRow[]>`
      select id, kind, menu_id as "menuId", sort_order as "sortOrder"
      from shop_images
      where shop_id = ${shopId} and storage_path like ${`%${PATH_MARK}%`}
      order by kind, sort_order`,
  );
}

/** 스타일 사진 id를 정한 순서대로 */
function styleOrder(rows: ImageRow[]): string[] {
  return rows.filter((row) => row.kind === 'style').map((row) => row.id);
}

async function linksOf(shopId: string): Promise<Links> {
  return withDb(async (sql) => {
    const [row] = await sql<Links[]>`
      select instagram_url as "instagramUrl", naver_place_url as "naverPlaceUrl"
      from shops where id = ${shopId}`;
    return row;
  });
}

/** 그 크기의 사진을 스타일 사진으로 골랐을 때 화면이 올리려고 줄인 크기. 예: '800x3000' */
async function resizedSizeOf(page: Page, width: number, height: number): Promise<string> {
  const png = await page.evaluate(
    ([w, h]) => {
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      canvas.getContext('2d')!.fillRect(0, 0, w, h);
      const url = canvas.toDataURL('image/png');
      // 이 뒤로 화면이 사진을 다시 그린 크기를 적어 둔다
      const toBlob = HTMLCanvasElement.prototype.toBlob;
      HTMLCanvasElement.prototype.toBlob = function (...args) {
        document.body.dataset.resized = `${this.width}x${this.height}`;
        return toBlob.apply(this, args);
      };
      return url.split(',')[1];
    },
    [width, height] as const,
  );
  await page
    .locator('input[type=file][multiple]')
    .setInputFiles({ name: 'tall.png', mimeType: 'image/png', buffer: Buffer.from(png, 'base64') });
  const size = () => page.evaluate(() => document.body.dataset.resized ?? '');
  await expect.poll(size).not.toBe('');
  return size();
}
