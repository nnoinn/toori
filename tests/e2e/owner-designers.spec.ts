import { expect, test } from '@playwright/test';

import { ownerShopId, signInAs, withDb } from './support/seed';

// 매장 설정 > 디자이너(S-414, DESIGNER-01·02). 원장님이 디자이너를 더하고(이름·직급·소개) 고치고 순서를 바꾼다.
// - 사진을 고르면 동의 확인(동의 문구 9-3)을 해야 저장된다. E2E의 로컬 Supabase는 Storage를 꺼 두어서(supabase/config.toml)
//   실제로 올리지는 않고, 동의 없이 [저장]하면 막히는 것까지 본다. 올리기·경로 확인은 actions.test.ts가 본다
// - 보이는 디자이너끼리 이름이 겹치면 막는다
// - 이름을 바꾸면 그 디자이너의 메뉴에 적힌 이름도 같이 바뀐다(DESIGNER-04)
// 디자이너가 없는 시드 원장님 L(샘플 헤어 정왕)에서 본다. 메뉴 "커트"(디자이너 이름 없음) 하나.
// 샵 L은 메뉴 복사·튜토리얼 E2E도 써서, 더한 디자이너와 바꾼 메뉴 디자이너 이름은 끝나면 되돌린다
const OWNER = 'owner-l';
const OWNER_EMAIL = 'owner-l@seed.test';
// 테스트가 더하는 디자이너 이름 앞머리. 끝나면 이것으로 찾아 지운다
const PREFIX = 'E2E ';
const MINJI = 'E2E 민지';
const MINJI_RENAMED = 'E2E 민지 원장';
const SUJIN = 'E2E 수진';
const SUJIN_RENAMED = 'E2E 수진 디자이너';
// 1×1 PNG. 고르면 브라우저가 줄여 미리 보여 준다
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64',
);

type DesignerRow = {
  name: string;
  title: string | null;
  intro: string | null;
  photoPath: string | null;
  sortOrder: number;
};

// 원장님 화면의 폰 배치는 사이클 5단계에서 만들어서, 그 전까지 PC에서만 본다(#592 3차 폰 크기 실행에서 건너뛴다)
test.skip(
  ({ isMobile }) => isMobile,
  '원장님 화면의 폰 배치는 사이클 5단계에서 만들어서, 그 전까지 PC에서만 본다',
);

// 더한 디자이너를 지우고(화면에는 지우기가 없다) 메뉴 "커트"의 디자이너 이름을 비운다.
// 실패해서 다시 돌 때(GitHub 검사는 한 번 더 돈다) 같은 이름이 남아 겹치지 않게 한다. 다른 표가 가리키지 않는 디자이너다
test.afterEach(async () => {
  await withDb(async (sql) => {
    const shop = () => sql`${ownerShopId(sql, OWNER_EMAIL)}`;
    await sql`
      update menus set designer_name = null, designer_id = null
      where shop_id = (${shop()}) and name = '커트'`;
    await sql`delete from designers where shop_id = (${shop()}) and name like ${`${PREFIX}%`}`;
  });
});

test('원장님이 디자이너를 더하고 고치고 순서를 바꾸며, 사진은 동의를 확인해야 하고 이름을 바꾸면 메뉴의 이름도 바뀐다', async ({
  page,
  context,
  baseURL,
}) => {
  const shopId = await readShopId();
  await signInAs(context, OWNER, baseURL!);

  // 1. 매장 설정 → 디자이너: 아직 없다
  await page.goto('/owner/settings');
  await page.getByRole('link', { name: /^디자이너/ }).click();
  await expect(page).toHaveURL(/\/owner\/settings\/designers$/);
  await expect(page.getByRole('heading', { name: '디자이너 0명' })).toBeVisible();
  await expect(page.getByText('아직 등록한 디자이너가 없어요')).toBeVisible();

  // 2. [디자이너 추가]: 이름(앞뒤 공백)·직급·소개를 적고 사진을 고른다. 동의 없이 [저장]하면 막힌다
  await page.getByRole('button', { name: '디자이너 추가' }).first().click();
  let dialog = page.getByRole('dialog', { name: '디자이너 추가' });
  await dialog.getByLabel('이름', { exact: true }).fill(`  ${MINJI} `);
  await dialog.getByLabel('직급 (선택)').fill('실장');
  await dialog.getByLabel('소개 (선택)').fill('펌·염색 10년');
  await dialog
    .getByLabel('디자이너 사진 고르기')
    .setInputFiles({ name: 'minji.png', mimeType: 'image/png', buffer: PNG });
  await expect(dialog.getByRole('img', { name: '새로 고른 사진' })).toBeVisible();
  const consent = dialog.getByRole('checkbox', {
    name: /디자이너 본인에게 사진을 올려도 된다는 동의를 받았어요/,
  });
  await expect(consent).not.toBeChecked();
  await dialog.getByRole('button', { name: '저장' }).click();
  await expect(dialog.getByRole('alert')).toHaveText(
    '디자이너 본인에게 동의를 받았는지 확인해 주세요',
  );
  await expect(dialog).toBeVisible();
  expect(await designersOf(shopId)).toEqual([]);

  // 사진을 빼면 동의 칸도 사라지고, 사진 없이 저장된다
  await dialog.getByRole('button', { name: '사진 빼기' }).click();
  await expect(consent).toBeHidden();
  await dialog.getByRole('button', { name: '저장' }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByRole('heading', { name: '디자이너 1명' })).toBeVisible();
  await expect(page.getByText(`${MINJI} · 실장`)).toBeVisible();
  await expect(page.getByText('펌·염색 10년')).toBeVisible();
  expect(await designersOf(shopId)).toEqual([
    { name: MINJI, title: '실장', intro: '펌·염색 10년', photoPath: null, sortOrder: 0 },
  ]);

  // 3. 두 번째 디자이너는 목록 맨 뒤에 붙는다. 같은 이름은 막힌다
  await page.getByRole('button', { name: '디자이너 추가' }).click();
  dialog = page.getByRole('dialog', { name: '디자이너 추가' });
  await dialog.getByLabel('이름', { exact: true }).fill(MINJI);
  await dialog.getByRole('button', { name: '저장' }).click();
  await expect(
    dialog.getByText('이미 있는 디자이너 이름이에요. 다른 이름을 적어 주세요'),
  ).toBeVisible();
  await dialog.getByLabel('이름', { exact: true }).fill(SUJIN);
  await dialog.getByRole('button', { name: '저장' }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByRole('heading', { name: '디자이너 2명' })).toBeVisible();
  expect((await designersOf(shopId)).map((row) => [row.name, row.sortOrder])).toEqual([
    [MINJI, 0],
    [SUJIN, 1],
  ]);

  // 4. 순서 바꾸기: 수진의 손잡이를 키보드로 한 칸 위로 옮긴다(스페이스로 잡고 → 위 화살표 → 스페이스로 놓기).
  // 잡은 직후에는 목록이 줄 자리를 재는 중이라 화살표가 먹지 않을 때가 있어서, 화면 읽기 안내가 "1번째 자리"가 될 때까지
  // 화살표를 다시 누른다(맨 위에서 더 눌러도 그대로다). 안내 문구는 공통 UI sortable-list-texts.ts
  // 저장하는 동안에는 손잡이가 잠겨 있어서(잠긴 손잡이는 스페이스가 먹지 않는다) 풀린 뒤에 잡는다.
  const live = page.locator('[id^="DndLiveRegion"]');
  const handle = page.getByRole('button', { name: `${SUJIN} 순서 바꾸기` });
  await expect(handle).toBeEnabled();
  await handle.focus();
  await page.keyboard.press('Space');
  await expect(live).toContainText(`${SUJIN}, 2개 중 2번째`);
  await expect(async () => {
    await page.keyboard.press('ArrowUp');
    await expect(live).toContainText(`${SUJIN}, 2개 중 1번째 자리예요`, { timeout: 500 });
  }).toPass({ timeout: 10_000 });
  await page.keyboard.press('Space');
  await expect(live).toContainText(`${SUJIN}, 2개 중 1번째에 놓았어요`);
  await expect
    .poll(async () => (await designersOf(shopId)).map((row) => [row.name, row.sortOrder]))
    .toEqual([
      [SUJIN, 0],
      [MINJI, 1],
    ]);

  // 5. 아무 메뉴도 쓰지 않는 이름을 바꾼다
  await rowOf(page, MINJI).getByRole('button', { name: '수정' }).click();
  dialog = page.getByRole('dialog', { name: '디자이너 수정' });
  await dialog.getByLabel('이름', { exact: true }).fill(MINJI_RENAMED);
  await dialog.getByRole('button', { name: '저장' }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByText(`${MINJI_RENAMED} · 실장`)).toBeVisible();

  // 6. 메뉴가 쓰는 이름을 바꾸면 메뉴에 적힌 이름도 같이 바뀐다
  await withDb(
    (sql) =>
      sql`
        update menus m set designer_name = d.name, designer_id = d.id
        from designers d
        where m.shop_id = ${shopId} and m.name = '커트' and d.shop_id = m.shop_id and d.name = ${SUJIN}`,
  );
  await page.reload();
  await rowOf(page, SUJIN).getByRole('button', { name: '수정' }).click();
  dialog = page.getByRole('dialog', { name: '디자이너 수정' });
  await dialog.getByLabel('이름', { exact: true }).fill(SUJIN_RENAMED);
  await dialog.getByLabel('직급 (선택)').fill('디자이너');
  await dialog.getByRole('button', { name: '저장' }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByText(`${SUJIN_RENAMED} · 디자이너`)).toBeVisible();
  const menuDesigner = await withDb(
    (sql) => sql<{ name: string | null }[]>`
      select designer_name as name from menus where shop_id = ${shopId} and name = '커트'`,
  );
  expect(menuDesigner).toEqual([{ name: SUJIN_RENAMED }]);
  expect(await designersOf(shopId)).toEqual([
    { name: SUJIN_RENAMED, title: '디자이너', intro: null, photoPath: null, sortOrder: 0 },
    { name: MINJI_RENAMED, title: '실장', intro: '펌·염색 10년', photoPath: null, sortOrder: 1 },
  ]);
});

/** 디자이너 목록의 한 줄(손잡이·이름·[수정]이 든 줄) */
function rowOf(page: import('@playwright/test').Page, name: string) {
  return page
    .getByRole('listitem')
    .filter({ has: page.getByRole('button', { name: `${name} 순서 바꾸기` }) });
}

async function readShopId(): Promise<string> {
  return withDb(async (sql) => {
    const [row] = await sql<{ id: string }[]>`${ownerShopId(sql, OWNER_EMAIL)}`;
    expect(row, '시드 원장님 L의 샵').toBeDefined();
    return row.id;
  });
}

/** 샵 L에서 테스트가 더한 디자이너. 정한 순서대로 */
async function designersOf(shopId: string): Promise<DesignerRow[]> {
  return withDb(
    (sql) => sql<DesignerRow[]>`
      select name, title, intro, photo_path as "photoPath", sort_order as "sortOrder"
      from designers
      where shop_id = ${shopId} and name like ${`${PREFIX}%`}
      order by sort_order, created_at`,
  );
}
