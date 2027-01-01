import { type BrowserContext, expect, type Page, test } from '@playwright/test';

import { tutorialMemoryKey } from '@/app/owner/(console)/tutorial/tutorial-memory';

import { dateLabel, firstOpenDateKey } from './support/dates';
import { ownerShopId, signInAs, withDb } from './support/seed';

// 메뉴의 디자이너·추가 요금 옵션을 매물에 복사하기(#23 원장님 E2E 14번 흐름, S-106·S-110·S-111 ①·S-414).
// 디자이너가 없으면 메뉴 창에서 설정 > 디자이너로 먼저 보내고(DESIGNER-07, #933), 디자이너를 더한 뒤에는 목록에서 골라 저장한다.
// 옵션(하나만 고르기 묶음 포함)은 같은 묶음 줄을 붙여 저장하고(MENU-03·04, DESIGNER-13), 그 메뉴로 매물을 올리면 디자이너 이름과 옵션(id까지)을 매물에 복사한다.
// 메뉴를 고쳐도 올린 매물은 그대로다(SLOT-13·14). 서비스 종류는 이름으로 저절로 정하고 [바꾸기]로만 고른다(MENU-12).
// 매물이 없는 시드 원장님 L(샘플 헤어 정왕, scripts/seed-data.mjs)에서 본다. 시흥시 샵이라 고객 화면에 나오지 않는다.
// 메뉴 "커트"(디자이너 정하지 않음) 하나, 디자이너 없음(1인 샵), 월요일 휴무, 화~토 10:00~20:00, 일 10:00~19:00.
// 샵 L은 주간 권유·튜토리얼·부분 마감 E2E도 쓴다. E2E는 하나씩 차례로 돌고(playwright.config.ts workers 1),
// 튜토리얼은 샵 L에 매물이 하나도 없어야 체크 목록이 3/4로 보여서, 더한 메뉴와 올린 매물은 끝나면 모두 지운다
const OWNER = 'owner-l';
const OWNER_EMAIL = 'owner-l@seed.test';
// 테스트가 더하는 메뉴. 끝나면 이 이름으로 찾아 지운다
const MENU_NAME = 'E2E 볼륨 펌';
const DESIGNER = '지수 디자이너';
const DESIGNER_EDITED = '지수 실장';

type ExtraOption = { id: string; name: string; amount: number; group?: string };
type MenuRow = {
  id: string;
  serviceType: string;
  designerName: string | null;
  designerId: string | null;
  extraOptions: ExtraOption[];
};
type SlotRow = {
  status: string;
  menuName: string;
  designerName: string | null;
  extraOptions: ExtraOption[];
  listPrice: number;
  salePrice: number;
  discountRate: number;
};

// 원장님 화면의 폰 배치는 사이클 5단계에서 만들어서, 그 전까지 PC에서만 본다(#592 3차 폰 크기 실행에서 건너뛴다)
test.skip(
  ({ isMobile }) => isMobile,
  '원장님 화면의 폰 배치는 사이클 5단계에서 만들어서, 그 전까지 PC에서만 본다',
);

// 더한 메뉴와 그 메뉴로 올린 매물을 지운다(화면에는 메뉴·매물 지우기가 없다, S-106·S-206). 매물이 메뉴를 가리켜서 매물부터 지운다.
// 실패해서 다시 돌 때(GitHub 검사는 한 번 더 돈다) 같은 이름의 메뉴가 쌓이거나, 뒤의 튜토리얼 E2E에 매물·메뉴가 남지 않게 한다.
// 예약·결제가 없는 매물이라 다른 표가 가리키지 않는다
test.afterEach(async () => {
  await withDb(async (sql) => {
    const menuIds = () => sql`
      select id from menus where shop_id = (${ownerShopId(sql, OWNER_EMAIL)}) and name = ${MENU_NAME}`;
    await sql`delete from slots where menu_id in (${menuIds()})`;
    await sql`delete from menus where id in (${menuIds()})`;
    // 테스트가 더한 디자이너. 디자이너 목록을 보는 owner-designers와 섞이지 않게 지운다
    await sql`delete from designers
      where shop_id = (${ownerShopId(sql, OWNER_EMAIL)}) and name in (${DESIGNER}, ${DESIGNER_EDITED})`;
  });
});

test('메뉴에서 정한 디자이너와 추가 요금 옵션은 매물을 올릴 때 매물에 그대로 복사되고, 메뉴를 고쳐도 올린 매물은 그대로다', async ({
  page,
  context,
  baseURL,
}) => {
  const shopId = await readShopId();
  await markToursSeen(context, shopId);
  await signInAs(context, OWNER, baseURL!);

  // 1. 메뉴·가격표: 디자이너를 정하지 않은 "커트" 하나뿐이다
  await page.goto('/owner/settings/menu');
  await expect(page.getByRole('heading', { name: '메뉴 1개' })).toBeVisible();
  const unassignedNote = page.getByText(
    /^디자이너를 정하지 않은 메뉴는 같은 시간의 모든 매물과 묶여요/,
  );
  await expect(unassignedNote).toBeHidden();

  // 2. 디자이너가 없는 샵의 [메뉴 추가]에는 고르는 칸 없이 먼저 더하라는 안내만 있고(DESIGNER-07), 링크는 디자이너 화면으로 간다
  await page.getByRole('button', { name: '메뉴 추가', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: '메뉴 추가' });
  await expect(dialog.getByText('디자이너는 설정 > 디자이너에서 먼저 더해 주세요')).toBeVisible();
  await expect(dialog.getByLabel('디자이너', { exact: true })).toHaveCount(0);
  await dialog.getByRole('link', { name: '설정 > 디자이너' }).click();
  await expect(page).toHaveURL('/owner/settings/designers');
  await expect(page.getByRole('heading', { name: '디자이너', exact: true })).toBeVisible();

  // 디자이너 두 명을 더한다(더하는 화면은 owner-designers.spec.ts가 본다). 이제 메뉴 창에 고르는 칸이 있다.
  // [메뉴 추가]: 이름, 서비스 종류 바꾸기, 디자이너, 정가, 2시간, 옵션 3줄
  await addDesigners(shopId, [DESIGNER, DESIGNER_EDITED]);
  await page.goto('/owner/settings/menu');
  await page.getByRole('button', { name: '메뉴 추가', exact: true }).click();
  // 서비스 종류는 고르지 않는다. 이름을 적으면 아래에 저절로 정한 종류가 보이고 이름을 따라 바뀐다(MENU-12)
  const typeLine = dialog.getByText(/^종류: /);
  // 옆 미리보기는 이름과 정가를 적으면 나온다(MENU-14)
  const preview = dialog.getByRole('region', { name: '손님에게 이렇게 보여요' });
  await expect(preview).toContainText('이름과 정가를 적으면 여기에 보여요');
  await expect(typeLine).toHaveCount(0);
  await expect(dialog.getByRole('group', { name: '서비스 종류' })).toHaveCount(0);
  await dialog.getByLabel('서비스 이름').fill('뿌리 염색');
  await expect(typeLine).toHaveText('종류: 염색');
  await dialog.getByLabel('서비스 이름').fill(MENU_NAME);
  await expect(typeLine).toHaveText('종류: 펌');
  // [바꾸기]로 고르면 그 뒤에 이름을 고쳐도 고른 종류 그대로다. 칩은 글자를 누른다(라디오는 화면 읽기용으로 숨겨 두었다)
  await dialog.getByRole('button', { name: '서비스 종류 바꾸기' }).click();
  await dialog
    .getByRole('group', { name: '서비스 종류' })
    .getByText('클리닉', { exact: true })
    .click();
  await expect(typeLine).toHaveText('종류: 클리닉');
  await dialog.getByLabel('서비스 이름').fill('뿌리 염색');
  await expect(typeLine).toHaveText('종류: 클리닉');
  await dialog.getByLabel('서비스 이름').fill(MENU_NAME);
  const pickNew = dialog.getByLabel('디자이너', { exact: true });
  await expect(pickNew.getByRole('option')).toHaveText(['정하지 않음', DESIGNER, DESIGNER_EDITED]);
  await expect(pickNew.locator('option:checked')).toHaveText('정하지 않음');
  await pickNew.selectOption({ label: DESIGNER });
  await dialog.getByLabel('정가(원)').fill('80000');
  await expect(dialog.getByLabel('정가(원)')).toHaveValue('80,000');
  await dialog.getByLabel('소요 시간').selectOption('120');

  // 같은 묶음(기장) 줄 사이에 묶음 밖 줄을 끼워 적는다. 저장할 때 같은 묶음 줄을 붙여 두는지 본다
  await addOption(page, 1, { name: '어깨 아래', amount: '5005', group: '기장' });
  await addOption(page, 2, { name: '클리닉 추가', amount: '15000' });
  await addOption(page, 3, { name: '가슴 아래', amount: '20000' });
  // 셋째 줄 묶음은 이 메뉴에 이미 적은 묶음을 펼쳐 고른다
  await dialog.getByRole('button', { name: '옵션 3 이 메뉴의 묶음에서 고르기' }).click();
  await page.getByRole('menuitem', { name: '기장', exact: true }).click();
  await expect(dialog.getByLabel('옵션 3 묶음 이름(선택)')).toHaveValue('기장');
  await expect(dialog.getByText('3 / 10줄')).toBeVisible();
  // 저장하기 전에 적은 값이 손님 매물 상세처럼 보인다. 가격은 정가만이고, 같은 묶음 옵션은 붙는다
  await expect(preview).toContainText(`${MENU_NAME} · ${DESIGNER}`);
  await expect(preview).toContainText(
    /기장.*어깨 아래.*가슴 아래.*\+20,000원.*클리닉 추가.*\+15,000원/,
  );
  await expect(preview).toContainText('서비스 종류클리닉걸리는 시간2시간가격80,000원');
  await expect(preview).not.toContainText('%');

  // 10원 단위가 아닌 금액은 저장 전에 그 줄에서 막히고, 아무것도 저장하지 않는다
  await dialog.getByRole('button', { name: '저장', exact: true }).click();
  await expect(dialog.getByText('금액은 10원 단위로 입력해 주세요')).toBeVisible();
  await expect(dialog.getByLabel('옵션 1 금액(원)')).toHaveAttribute('aria-invalid', 'true');
  expect(await menuOf(shopId), '막혔을 때 메뉴').toBeNull();

  await dialog.getByLabel('옵션 1 금액(원)').fill('10000');
  await dialog.getByRole('button', { name: '저장', exact: true }).click();
  await expect(dialog).toBeHidden();

  // 3. 목록에 더해지고, 디자이너를 정하지 않은 커트와 섞여서 안내가 보인다(S-110 🟡)
  await expect(page.getByRole('heading', { name: '메뉴 2개' })).toBeVisible();
  const row = page.getByRole('listitem').filter({ hasText: MENU_NAME });
  await expect(row).toContainText(DESIGNER);
  await expect(row).toContainText('80,000원 · 2시간 · 옵션 3개');
  await expect(unassignedNote).toBeVisible();

  // 고른 디자이너의 이름과 id를 같이 저장하고, 옵션은 같은 묶음 줄을 붙여(어깨 아래·가슴 아래, 클리닉 추가) 새 id로 저장한다
  const menu = await menuOf(shopId);
  expect(menu, '더한 메뉴').not.toBeNull();
  expect(menu!.serviceType, '[바꾸기]로 고른 종류').toBe('clinic');
  expect(menu!.designerName).toBe(DESIGNER);
  expect(menu!.designerId, '메뉴 창에서 고른 디자이너').toBe(await designerIdOf(shopId, DESIGNER));
  expect(menu!.extraOptions).toEqual([
    { id: expect.any(String), name: '어깨 아래', amount: 10000, group: '기장' },
    { id: expect.any(String), name: '가슴 아래', amount: 20000, group: '기장' },
    { id: expect.any(String), name: '클리닉 추가', amount: 15000 },
  ]);
  for (const option of menu!.extraOptions) {
    expect(option.id, `${option.name} 옵션 id`).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/,
    );
  }

  // 4. 매물 등록: ① 메뉴 카드에 디자이너 이름 → ② 4일 뒤(게시예정) 첫 시각 → ③ 옵션이 보이고 30%로 [등록하기]
  await page.goto('/owner/slots/new');
  const menuCard = page
    .locator('[data-slot=card]')
    .filter({ hasText: '① 어떤 서비스를 올릴까요?' });
  const menuButton = menuCard.getByRole('button', { name: new RegExp(MENU_NAME) });
  await expect(menuButton).toContainText(`${DESIGNER} · 정가 80,000원 · 2시간`);
  await menuButton.click();
  await page.getByRole('button', { name: '다음', exact: true }).click();
  await page
    .getByRole('group', { name: '날짜' })
    .getByRole('button', { name: dateLabel(firstOpenDateKey(4)), exact: true })
    .click();
  await page.getByRole('region', { name: '시작 시각' }).locator('button:enabled').first().click();
  await page.getByRole('button', { name: '다음', exact: true }).click();

  await expect(page.getByText('③ 얼마나 할인할까요?')).toBeVisible();
  const options = page.getByRole('region', { name: '손님이 고를 수 있는 옵션' });
  await expect(options.getByRole('listitem')).toHaveText([
    /^기장 · 하나만 고를 수 있어요\s*어깨 아래\s*\+10,000원\s*가슴 아래\s*\+20,000원$/,
    /^클리닉 추가\s*\+15,000원$/,
  ]);
  await page
    .getByRole('radiogroup', { name: '할인율' })
    .getByRole('radio', { name: '30%' })
    .click();
  await page.getByRole('button', { name: '등록하기', exact: true }).click();
  await expect(page.getByText('매물을 올렸어요')).toBeVisible();

  // 매물에 메뉴의 디자이너 이름과 옵션(id까지)을 그대로 복사했다. 옵션은 할인하지 않는다
  const slot = await slotOf(menu!.id);
  expect(slot, '올린 매물').toEqual({
    status: 'scheduled',
    menuName: MENU_NAME,
    designerName: DESIGNER,
    extraOptions: menu!.extraOptions,
    listPrice: 80000,
    salePrice: 56000,
    discountRate: 30,
  });

  // 5. 메뉴 수정: 지금 디자이너가 골라져 있다. 다른 디자이너로 바꾸고, 어깨 아래 금액을 올리고, 클리닉 추가를 지운다
  await page.goto('/owner/settings/menu');
  await row.getByRole('button', { name: '수정', exact: true }).click();
  const editDialog = page.getByRole('dialog', { name: '메뉴 수정' });
  await expect(editDialog.getByText('고쳐도 이미 올린 매물은 그대로예요')).toBeVisible();
  await expect(editDialog.getByLabel('옵션 3 이름')).toHaveValue('클리닉 추가');
  await expect(editDialog.getByText(/^종류: /)).toHaveText('종류: 클리닉');
  const designerSelect = editDialog.getByLabel('디자이너', { exact: true });
  await expect(designerSelect.locator('option:checked')).toHaveText(DESIGNER);
  await designerSelect.selectOption({ label: DESIGNER_EDITED });
  await editDialog.getByLabel('옵션 1 금액(원)').fill('12000');
  await editDialog.getByRole('button', { name: '옵션 3 삭제' }).click();
  await editDialog.getByRole('button', { name: '저장', exact: true }).click();
  await expect(editDialog).toBeHidden();
  await expect(row).toContainText(DESIGNER_EDITED);
  await expect(row).toContainText('80,000원 · 2시간 · 옵션 2개');

  // 메뉴는 바뀌고 남긴 줄의 id는 그대로다. 이미 올린 매물은 예전 값 그대로다
  const edited = await menuOf(shopId);
  expect(edited).toEqual({
    id: menu!.id,
    serviceType: 'clinic',
    designerName: DESIGNER_EDITED,
    designerId: await designerIdOf(shopId, DESIGNER_EDITED),
    extraOptions: [{ ...menu!.extraOptions[0], amount: 12000 }, menu!.extraOptions[1]],
  });
  expect(await slotOf(menu!.id), '메뉴를 고친 뒤 올린 매물').toEqual(slot);
});

/** 옵션 n번째 줄을 [옵션 추가]로 더해 이름·금액·묶음 이름을 적는다 */
async function addOption(
  page: Page,
  n: number,
  { name, amount, group }: { name: string; amount: string; group?: string },
) {
  const dialog = page.getByRole('dialog', { name: '메뉴 추가' });
  await dialog.getByRole('button', { name: '옵션 추가', exact: true }).click();
  await dialog.getByLabel(`옵션 ${n} 이름`).fill(name);
  await dialog.getByLabel(`옵션 ${n} 금액(원)`).fill(amount);
  if (group) await dialog.getByLabel(`옵션 ${n} 묶음 이름(선택)`).fill(group);
}

async function readShopId(): Promise<string> {
  return withDb(async (sql) => {
    const [row] = await sql<{ id: string }[]>`${ownerShopId(sql, OWNER_EMAIL)}`;
    expect(row, '시드 원장님 L의 샵').toBeDefined();
    return row.id;
  });
}

/**
 * 원장님 화면별 말풍선(S-412)은 이 브라우저에서 이미 본 것으로 둔다. 말풍선이 늦게 뜨면 말풍선 버튼과
 * 등록 화면 버튼이 같이 잡혀 어느 쪽을 누를지 몰라 실패한다(owner-slot.spec.ts와 같다)
 */
async function markToursSeen(context: BrowserContext, shopId: string) {
  await context.addInitScript(
    ({ key, value }) => {
      try {
        localStorage.setItem(key, value);
      } catch {
        // 저장소를 못 쓰면 말풍선이 뜬 채로 둔다
      }
    },
    {
      key: tutorialMemoryKey(shopId),
      value: JSON.stringify({ checklistHidden: false, seenTours: ['slot_single', 'slot_window'] }),
    },
  );
}

/** 샵 L에서 테스트가 더한 메뉴(없으면 null) */
async function menuOf(shopId: string): Promise<MenuRow | null> {
  return withDb(async (sql) => {
    const rows = await sql<MenuRow[]>`
      select id, service_type as "serviceType", designer_name as "designerName",
        designer_id as "designerId", extra_options as "extraOptions"
      from menus
      where shop_id = ${shopId} and name = ${MENU_NAME}`;
    expect(rows.length, '테스트가 더한 메뉴 수').toBeLessThanOrEqual(1);
    return rows[0] ?? null;
  });
}

/** 샵 L의 디자이너 목록에 이름만 있는 디자이너를 준 순서대로 더한다 */
async function addDesigners(shopId: string, names: string[]) {
  await withDb(async (sql) => {
    for (const [sortOrder, name] of names.entries()) {
      await sql`insert into designers (shop_id, name, sort_order) values (${shopId}, ${name}, ${sortOrder})`;
    }
  });
}

/** 샵 L에서 그 이름의 보이는 디자이너 id(하나여야 한다) */
async function designerIdOf(shopId: string, name: string): Promise<string> {
  return withDb(async (sql) => {
    const rows = await sql<{ id: string }[]>`
      select id from designers where shop_id = ${shopId} and name = ${name} and hidden_at is null`;
    expect(rows.length, `디자이너 ${name}`).toBe(1);
    return rows[0].id;
  });
}

/** 그 메뉴로 올린 매물(하나여야 한다) */
async function slotOf(menuId: string): Promise<SlotRow | null> {
  return withDb(async (sql) => {
    const rows = await sql<SlotRow[]>`
      select status, menu_name as "menuName", designer_name as "designerName",
        extra_options as "extraOptions", list_price as "listPrice", sale_price as "salePrice",
        discount_rate as "discountRate"
      from slots
      where menu_id = ${menuId}`;
    expect(rows.length, '그 메뉴로 올린 매물 수').toBeLessThanOrEqual(1);
    return rows[0] ?? null;
  });
}
