import { type BrowserContext, expect, type Page, test } from '@playwright/test';

import { tutorialMemoryKey } from '@/app/owner/(console)/tutorial/tutorial-memory';

import { ownerShopId, signInAs, withDb } from './support/seed';

// 메뉴 순서 바꾸기·숨기기·다시 보이기(S-106, MENU-09·SHOW-07·SHOW-25). 원장님이 메뉴·가격표에서 손잡이로 순서를 바꾸면 바로 저장되고
// 손님 샵 프로필 메뉴판도 그 순서로 보인다(메뉴판은 서비스 종류별로 묶고 종류 안이 원장님 순서다). 숨긴 메뉴는 매물 등록에서 고를 수 없고
// 손님 샵 프로필에도 나오지 않으며, [다시 보이기]로 돌아온다.
// 매물이 없는 시드 원장님 L(샘플 헤어 정왕, scripts/seed-data.mjs)에서 본다. 시흥시 샵이라 고객 목록에는 나오지 않지만
// 샵 프로필은 주소로 열린다. 메뉴는 "커트" 하나라서, 테스트가 펌 메뉴와 앞머리 메뉴를 DB에 바로 넣고 끝나면 지운다.
// 두 창에서 같은 메뉴를 고칠 때 늦은 저장을 막는지(SLOT-19)도 여기서 본다.
// 앞머리는 커트와 같은 종류라서 순서를 바꾸면 손님 메뉴판의 커트 묶음 안 순서도 바뀐다.
// 샵 L은 튜토리얼·주간 권유·메뉴 복사·부분 마감 E2E도 쓴다. E2E는 하나씩 차례로 돌고(playwright.config.ts workers 1),
// 튜토리얼 E2E가 메뉴·매물 수를 보므로 넣은 메뉴는 지우고 커트의 순서 값은 처음대로 돌린다(매물은 올리지 않는다)
const OWNER = 'owner-l';
const OWNER_EMAIL = 'owner-l@seed.test';
const CUT = '커트';
// 테스트가 넣는 메뉴. 끝나면 이 이름으로 찾아 지운다
const PERM = 'E2E 순서 펌';
const BANGS = 'E2E 순서 앞머리';

type MenuRow = { id: string; name: string; sortOrder: number; hidden: boolean };

// 원장님 화면의 폰 배치는 사이클 5단계에서 만들어서, 그 전까지 PC에서만 본다(#592 3차 폰 크기 실행에서 건너뛴다)
test.skip(
  ({ isMobile }) => isMobile,
  '원장님 화면의 폰 배치는 사이클 5단계에서 만들어서, 그 전까지 PC에서만 본다',
);

// 시작할 때 커트의 순서 값. 끝나면 이 값으로 돌린다
let cutSortOrder: number | null = null;

// 넣은 메뉴를 지우고 커트 순서를 돌린다. 실패해서 다시 돌 때(GitHub 검사는 한 번 더 돈다) 같은 이름의 메뉴가 쌓이지 않게
// 앞에서도 한 번 지운다. 매물을 올리지 않아서 넣은 메뉴를 가리키는 표가 없다
async function cleanUp() {
  await withDb(async (sql) => {
    const shop = ownerShopId(sql, OWNER_EMAIL);
    await sql`delete from menus where shop_id = (${shop}) and name in (${PERM}, ${BANGS})`;
    if (cutSortOrder !== null) {
      await sql`
        update menus set sort_order = ${cutSortOrder}, hidden_at = null
        where shop_id = (${shop}) and name = ${CUT}`;
    }
  });
}
test.beforeEach(cleanUp);
test.afterEach(cleanUp);

test('원장님이 메뉴 순서를 바꾸면 손님 샵 프로필도 그 순서이고, 숨긴 메뉴는 매물 등록과 손님 화면에서 빠졌다가 [다시 보이기]로 돌아온다', async ({
  page,
  context,
  browser,
  baseURL,
}) => {
  const shopId = await readShopId();
  const cut = (await menusOf(shopId)).find((menu) => menu.name === CUT);
  expect(cut, '시드 메뉴 커트').toBeDefined();
  cutSortOrder = cut!.sortOrder;
  // 커트 뒤에 펌·앞머리(커트 종류)를 넣는다(순서: 커트·펌·앞머리)
  await withDb(async (sql) => {
    await sql`
      insert into menus (shop_id, service_type, name, list_price, duration_minutes, sort_order)
      values (${shopId}, 'perm', ${PERM}, 70000, 120, ${cutSortOrder! + 1}),
             (${shopId}, 'cut', ${BANGS}, 5000, 30, ${cutSortOrder! + 2})`;
  });
  await markToursSeen(context, shopId);
  await signInAs(context, OWNER, baseURL!);

  // 손님 샵 프로필 메뉴판은 서비스 종류별로 묶는다(SHOW-25): 커트 묶음(커트·앞머리) 다음 펌 묶음이다.
  // 원장님 순서(커트·펌·앞머리)와 달리 앞머리가 커트 묶음으로 올라간다
  const guest = await browser.newContext();
  const guestPage = await guest.newPage();
  await expect.poll(() => shopMenus(guestPage, shopId)).toEqual([CUT, BANGS, PERM]);
  await expect(guestPage.locator('#shop-menus h3')).toHaveText(['커트', '펌']);

  // 1. 메뉴·가격표: 커트·펌·앞머리 순서로 세 줄
  await page.goto('/owner/settings/menu');
  await expect(page.getByRole('heading', { name: '메뉴 3개' })).toBeVisible();
  await expect(menuRows(page)).toHaveText([new RegExp(CUT), new RegExp(PERM), new RegExp(BANGS)]);

  // 2. 순서 바꾸기: 앞머리 손잡이를 키보드로 맨 위로 옮긴다(스페이스로 잡고 → 위 화살표 → 스페이스로 놓기).
  //    잡은 직후에는 목록이 줄 자리를 재는 중이라 화살표가 먹지 않을 때가 있어서, 화면 읽기 안내가 "1번째 자리"가 될 때까지
  //    화살표를 다시 누른다(맨 위에서 더 눌러도 그대로다). 안내 문구는 sortable-list-texts.ts. 놓으면 바로 저장한다
  const live = page.locator('[id^="DndLiveRegion"]');
  const handle = page.getByRole('button', { name: `${BANGS} 순서 바꾸기` });
  await expect(handle).toBeEnabled();
  await handle.focus();
  await page.keyboard.press('Space');
  await expect(live).toContainText('3개 중 3번째');
  await expect(async () => {
    await page.keyboard.press('ArrowUp');
    await expect(live).toContainText('3개 중 1번째 자리예요', { timeout: 500 });
  }).toPass({ timeout: 10_000 });
  await page.keyboard.press('Space');
  await expect(live).toContainText('3개 중 1번째에 놓았어요');
  await expect.poll(async () => visibleOrder(await menusOf(shopId))).toEqual([BANGS, CUT, PERM]);

  // 새로 열어도 저장한 순서다
  await page.reload();
  await expect(menuRows(page)).toHaveText([new RegExp(BANGS), new RegExp(CUT), new RegExp(PERM)]);

  // 3. 손님 샵 프로필(로그인하지 않은 손님): 커트 묶음 안이 원장님이 정한 순서(앞머리·커트)로 바뀐다(SHOW-07·SHOW-25)
  await expect.poll(() => shopMenus(guestPage, shopId)).toEqual([BANGS, CUT, PERM]);

  // 4. 펌 [숨기기] → 메뉴 목록에서 빠지고 '숨긴 메뉴 1개'에 들어간다
  await menuRows(page).filter({ hasText: PERM }).getByRole('button', { name: '숨기기' }).click();
  await expect(page.getByRole('heading', { name: '메뉴 2개' })).toBeVisible();
  const hiddenSection = page.locator('section').filter({
    has: page.getByRole('heading', { name: '숨긴 메뉴 1개' }),
  });
  await expect(hiddenSection.getByRole('listitem')).toHaveText([new RegExp(PERM)]);
  await expect(menuRows(page)).toHaveText([new RegExp(BANGS), new RegExp(CUT)]);
  const permRow = (await menusOf(shopId)).find((menu) => menu.name === PERM);
  expect(permRow?.hidden, '숨긴 펌').toBe(true);

  // 매물 등록에서 고를 수 없다
  await page.goto('/owner/slots/new');
  await expect(menuChoices(page)).toHaveText([new RegExp(BANGS), new RegExp(CUT)]);
  // 손님 샵 프로필에도 나오지 않는다
  await expect.poll(() => shopMenus(guestPage, shopId)).toEqual([BANGS, CUT]);

  // 5. [다시 보이기] → 메뉴 목록의 원래 자리(맨 아래)로 돌아오고, 매물 등록·손님 샵 프로필에도 다시 나온다
  await page.goto('/owner/settings/menu');
  await hiddenSection.getByRole('button', { name: '다시 보이기' }).click();
  await expect(page.getByRole('heading', { name: '메뉴 3개' })).toBeVisible();
  await expect(page.getByRole('heading', { name: /^숨긴 메뉴/ })).toBeHidden();
  await expect(menuRows(page)).toHaveText([new RegExp(BANGS), new RegExp(CUT), new RegExp(PERM)]);
  expect(visibleOrder(await menusOf(shopId))).toEqual([BANGS, CUT, PERM]);

  await page.goto('/owner/slots/new');
  await expect(menuChoices(page)).toHaveText([
    new RegExp(BANGS),
    new RegExp(CUT),
    new RegExp(PERM),
  ]);
  await expect.poll(() => shopMenus(guestPage, shopId)).toEqual([BANGS, CUT, PERM]);
  await guest.close();
});

// SLOT-19. 정가를 바꿔 저장하면 정가 변경 기록이 남아 넣은 메뉴를 지울 수 없어서, 저장되는 쪽은 소요 시간과 설명만 바꾼다
test('두 창에서 같은 메뉴를 고치면 늦게 저장한 쪽은 저장되지 않고, [새로 보기]를 누르면 먼저 바꾼 값으로 다시 고칠 수 있다', async ({
  page,
  context,
  baseURL,
}) => {
  const shopId = await readShopId();
  await withDb(
    (sql) => sql`
      insert into menus (shop_id, service_type, name, list_price, duration_minutes, sort_order)
      values (${shopId}, 'perm', ${PERM}, 70000, 120, 90)`,
  );
  const savedPerm = () =>
    withDb(async (sql) => {
      const [row] = await sql<{ price: number; minutes: number; description: string | null }[]>`
        select list_price as price, duration_minutes as minutes, description
        from menus where shop_id = ${shopId} and name = ${PERM}`;
      return row;
    });
  await markToursSeen(context, shopId);
  await signInAs(context, OWNER, baseURL!);
  const other = await context.newPage();
  const openPerm = async (target: Page) => {
    const row = menuRows(target).filter({ hasText: PERM });
    await row.getByRole('button', { name: '수정', exact: true }).click();
    await expect(dialogOf(target)).toBeVisible();
  };
  const dialogOf = (target: Page) => target.getByRole('dialog', { name: '메뉴 수정' });
  const save = (target: Page) =>
    dialogOf(target).getByRole('button', { name: '저장', exact: true }).click();

  // 두 창에서 같은 메뉴의 수정 창을 모두 연 뒤에 차례로 저장한다
  for (const target of [page, other]) {
    await target.goto('/owner/settings/menu');
    await openPerm(target);
  }

  // 1. 한쪽은 소요 시간을 3시간으로 바꿔 저장한다
  await dialogOf(page).getByLabel('소요 시간').selectOption('180');
  await save(page);
  await expect(dialogOf(page)).toBeHidden();
  expect(await savedPerm()).toEqual({ price: 70000, minutes: 180, description: null });

  // 2. 다른 쪽이 정가만 바꿔 저장하면 막히고, 먼저 바꾼 소요 시간과 정가는 그대로다
  await dialogOf(other).getByLabel('정가(원)').fill('90000');
  await save(other);
  await expect(
    dialogOf(other).getByText('그사이 다른 사람이 바꿨어요. 새로 보고 다시 해 주세요'),
  ).toBeVisible();
  expect(await savedPerm(), '늦은 쪽은 저장되지 않는다').toEqual({
    price: 70000,
    minutes: 180,
    description: null,
  });

  // 3. [새로 보기]를 누르면 창이 닫히고 목록이 지금 값으로 바뀐다. 다시 열어 고치면 저장된다
  await dialogOf(other).getByRole('button', { name: '새로 보기', exact: true }).click();
  await expect(dialogOf(other)).toBeHidden();
  await expect(menuRows(other).filter({ hasText: PERM })).toContainText('3시간');
  await openPerm(other);
  await expect(dialogOf(other).getByLabel('소요 시간')).toHaveValue('180');
  await expect(dialogOf(other).getByLabel('정가(원)')).toHaveValue('70,000');
  await dialogOf(other).getByLabel('상세 설명 (선택)').fill('영양 포함');
  await save(other);
  await expect(dialogOf(other)).toBeHidden();
  expect(await savedPerm()).toEqual({ price: 70000, minutes: 180, description: '영양 포함' });
});

/** 메뉴·가격표의 보이는 메뉴 줄(손잡이가 있는 줄) */
function menuRows(page: Page) {
  return page.getByRole('listitem').filter({ has: page.locator('[data-slot=sortable-handle]') });
}

/** 매물 등록 ① 카드의 메뉴 고르기 버튼 */
function menuChoices(page: Page) {
  return page
    .locator('[data-slot=card]')
    .filter({ hasText: '① 어떤 서비스를 올릴까요?' })
    .getByRole('button')
    .filter({ hasText: /정가/ });
}

/** 손님 샵 프로필 메뉴판의 메뉴 이름(종류별로 묶여 보이는 순서대로, shop-menu-board.tsx) */
async function shopMenus(page: Page, shopId: string): Promise<string[]> {
  await page.goto(`/shops/${shopId}`);
  const names = page.locator('#shop-menus [data-slot=menu-board-name]');
  await expect(names.first()).toBeVisible();
  const texts = await names.allInnerTexts();
  return texts.map((text) => text.trim());
}

/** 숨기지 않은 메뉴 이름을 순서대로 */
function visibleOrder(menus: MenuRow[]): string[] {
  return menus.filter((menu) => !menu.hidden).map((menu) => menu.name);
}

/** 샵 L의 메뉴(순서대로) */
async function menusOf(shopId: string): Promise<MenuRow[]> {
  return withDb(
    (sql) => sql<MenuRow[]>`
      select id, name, sort_order as "sortOrder", hidden_at is not null as hidden
      from menus
      where shop_id = ${shopId}
      order by sort_order, created_at`,
  );
}

/** 시드 원장님 L의 샵 id */
async function readShopId(): Promise<string> {
  return withDb(async (sql) => {
    const [row] = await sql<{ id: string }[]>`${ownerShopId(sql, OWNER_EMAIL)}`;
    expect(row, '시드 원장님 L의 샵').toBeDefined();
    return row.id;
  });
}

/**
 * 원장님 화면별 말풍선(S-412)은 이 브라우저에서 이미 본 것으로 둔다. 말풍선이 늦게 뜨면 말풍선 버튼과
 * 등록 화면 버튼이 같이 잡혀 실패한다(owner-menu-copy.spec.ts와 같다)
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
