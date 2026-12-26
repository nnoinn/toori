import { expect, test } from './support/zz-dialog-measure';

import { addTestDesigner, type DesignerValue, removeTestDesigner, withDb } from './support/seed';

// 디자이너 이름(S-110) 손님 화면. 시드에는 디자이너 이름이 없어서, 안산시 단원구 시드 매물 하나에 이름을 넣고
// (원장님이 매물을 올릴 때 메뉴에서 옮겨 적는 칸) 매물 상세와 검색 결과 카드에 적은 그대로 보이는지('디자이너'를 붙이지 않는다, 12/2),
// 디자이너 이름으로 찾아지는지 본다.
// 넣은 이름은 테스트가 끝나면 비운다
const DESIGNER = '하린';

/**
 * 단원구 시드 샵의 게시중 한 시술 매물 중 가장 늦게 시작하는 것(다른 흐름이 홀딩·결제하는 앞쪽 매물과 겹치지 않게).
 * 로그인하지 않은 손님에게 보이고(신규 고객 전용도 보인다) 아무도 홀딩하지 않은 매물이다
 */
async function lastDanwonSeedSlot(): Promise<{ id: string; shopId: string } | undefined> {
  return withDb(async (sql) => {
    const [row] = await sql<{ id: string; shopId: string }[]>`
      select s.id, s.shop_id as "shopId"
      from slots s
      join shops sh on sh.id = s.shop_id
      join owners o on o.id = sh.owner_id
      join auth.users u on u.id = o.user_id
      where u.email like '%@seed.test'
        and sh.status = 'approved'
        and sh.sigungu_code = '41273'
        and s.status in ('scheduled', 'published')
        and s.window_id is null
        and s.publish_at <= now()
        and s.start_at > now() + interval '1 hour'
        and (s.hold_customer_id is null or s.hold_expires_at <= now())
      order by s.start_at desc
      limit 1`;
    return row;
  });
}

async function setDesigner(slotId: string, value: DesignerValue) {
  await withDb(async (sql) => {
    await sql`
      update slots set designer_name = ${value.designerName}, designer_id = ${value.designerId}
      where id = ${slotId}`;
  });
}

test('디자이너 이름이 있는 매물은 상세와 검색 결과 카드의 메뉴 이름 옆에 적은 그대로 보이고, 디자이너 이름으로 찾을 수 있다', async ({
  page,
}) => {
  const slot = await lastDanwonSeedSlot();
  expect(slot, '단원구의 게시중 시드 매물').toBeDefined();
  const slotId = slot!.id;
  const designer = await addTestDesigner(slot!.shopId, DESIGNER);
  await setDesigner(slotId, designer);
  try {
    // 매물 상세: 예약 상자의 메뉴 이름 옆 한 곳에만(12/4 정찬형). 시술 정보 표에는 없다
    await page.goto(`/slots/${slotId}`);
    await expect(
      page.getByRole('heading', { level: 2 }).filter({ hasText: DESIGNER }),
    ).toBeVisible();
    await expect(page.getByRole('region', { name: '시술 정보' })).not.toContainText(DESIGNER);
    await expect(page.getByText(`디자이너 ${DESIGNER}`)).toHaveCount(0);

    // 검색(C-210): 로그인 없이 단원구를 고르고 디자이너 이름으로 찾는다
    await page.goto('/');
    await page.getByRole('link', { name: '로그인 없이 둘러보기' }).click();
    await page.getByRole('button', { name: '동네 고르기' }).click();
    await page
      .getByRole('region', { name: '지금 영업하는 동네' })
      .getByRole('button', { name: '안산시 단원구' })
      .click();
    const box = page.getByRole('searchbox', { name: '샵·메뉴·디자이너 이름으로 매물 찾기' });
    await box.fill(DESIGNER);
    await box.press('Enter');
    await expect(page).toHaveURL(/\/home\/list\?q=/);

    // 이름을 넣은 그 매물만 나오고, 카드의 메뉴 이름 옆에 디자이너 이름이 보인다
    const list = page.getByRole('region', { name: '매물 목록' });
    await expect(list.getByRole('heading', { level: 1 })).toContainText(`'${DESIGNER}' 매물`);
    const card = list.locator(`a[href="/slots/${slotId}"]`);
    await expect(card).toContainText(DESIGNER);
    await expect(card).not.toContainText(`디자이너 ${DESIGNER}`);
    await expect(list.locator('a[href^="/slots/"]')).toHaveCount(1);
  } finally {
    await setDesigner(slotId, { designerName: null, designerId: null });
    await removeTestDesigner(designer.designerId);
  }
});

type WindowMenuOption = { id: string; name: string; amount: number; group?: string };
type WindowMenuRow = DesignerValue & {
  menuId: string;
  name: string;
  options: WindowMenuOption[];
};

/**
 * 단원구 시드 샵의 지금 시작할 수 있는 시간대 하나와 그 서비스(보이는 순서 = 샵 메뉴 순서). 시드 시간대는 서비스가 2개다.
 * 서비스가 시간대 안에 들어가게 3시간 넘게 남은 것만 고른다.
 * 서비스마다 지금 디자이너·옵션도 같이 읽어 테스트가 끝나면 그 값으로 되돌린다
 */
async function openDanwonSeedWindow(): Promise<
  { id: string; shopId: string; menus: WindowMenuRow[] } | undefined
> {
  return withDb(async (sql) => {
    const [window] = await sql<{ id: string; shopId: string }[]>`
      select w.id, w.shop_id as "shopId" from slot_windows w join shops s on s.id = w.shop_id
      where s.status = 'approved' and s.sigungu_code = '41273' and w.status = 'published'
        and w.publish_at <= now() and w.end_at > now() + interval '3 hours' and not w.new_customer_only
      order by w.start_at limit 1`;
    if (!window) return undefined;
    const menus = await sql<WindowMenuRow[]>`
      select swm.menu_id as "menuId", swm.menu_name as name,
        swm.designer_name as "designerName", swm.designer_id as "designerId",
        swm.extra_options as options
      from slot_window_menus swm join menus m on m.id = swm.menu_id
      where swm.window_id = ${window.id}
      order by m.sort_order, swm.menu_name`;
    return { ...window, menus };
  });
}

/** 시간대 서비스 한 줄의 디자이너와 추가 요금 옵션을 바꾼다 */
async function setWindowMenu(
  windowId: string,
  menuId: string,
  values: DesignerValue & { options: WindowMenuOption[] },
) {
  await withDb(async (sql) => {
    await sql`
      update slot_window_menus
      set designer_name = ${values.designerName}, designer_id = ${values.designerId},
        extra_options = ${sql.json(values.options)}
      where window_id = ${windowId} and menu_id = ${menuId}`;
  });
}

test('시간대 상세는 서비스를 디자이너별로 묶고 고른 서비스에만 추가 요금 옵션을 보이며, 디자이너 이름으로 찾은 시간대 카드에 그 이름이 보인다', async ({
  page,
}) => {
  const window = await openDanwonSeedWindow();
  expect(window?.menus.length, '서비스가 2개 넘는 단원구 시드 시간대').toBeGreaterThanOrEqual(2);
  const [first, second] = window!.menus;
  const seoaDesigner = await addTestDesigner(window!.shopId, '서아');
  const doyunDesigner = await addTestDesigner(window!.shopId, '도윤');
  // 첫 서비스는 디자이너 서아, 둘째는 도윤. 둘 다 추가 요금 옵션이 하나씩 있다
  await setWindowMenu(window!.id, first.menuId, {
    ...seoaDesigner,
    options: [{ id: '5e110002-0000-4000-8000-000000000001', name: '어깨 아래 기장', amount: 5000 }],
  });
  await setWindowMenu(window!.id, second.menuId, {
    ...doyunDesigner,
    options: [{ id: '5e110002-0000-4000-8000-000000000002', name: '손상모 케어', amount: 10000 }],
  });
  try {
    await page.goto(`/windows/${window!.id}`);
    // 묶음 제목은 적은 이름 그대로('디자이너'를 붙이지 않는다, 12/2)
    const seoa = page.getByRole('group', { name: '서아', exact: true });
    const doyun = page.getByRole('group', { name: '도윤', exact: true });
    await expect(seoa).toContainText(first.name);
    await expect(doyun).toContainText(second.name);
    // 처음에는 보이는 순서의 첫 서비스(서아)가 골라져 있어서 그 칸에만 옵션 상자가 있고, 도윤 서비스는 "추가 요금 있음"만
    await expect(seoa.getByRole('region', { name: '추가 요금 옵션' })).toContainText(
      /어깨 아래 기장\s*\+5,000원/,
    );
    await expect(doyun.getByRole('region', { name: '추가 요금 옵션' })).toHaveCount(0);
    await expect(doyun).toContainText('추가 요금 있음');

    // 검색(C-210): 단원구를 고르고 디자이너 이름으로 찾으면 그 시간대 카드가 서아 서비스로만 보인다
    await page.goto('/');
    await page.getByRole('link', { name: '로그인 없이 둘러보기' }).click();
    await page.getByRole('button', { name: '동네 고르기' }).click();
    await page
      .getByRole('region', { name: '지금 영업하는 동네' })
      .getByRole('button', { name: '안산시 단원구' })
      .click();
    const box = page.getByRole('searchbox', { name: '샵·메뉴·디자이너 이름으로 매물 찾기' });
    await box.fill('서아');
    await box.press('Enter');
    const list = page.getByRole('region', { name: '매물 목록' });
    const card = list.locator(`a[href="/windows/${window!.id}"]`);
    await expect(card).toContainText(first.name);
    await expect(card).toContainText('서아');
    await expect(card).not.toContainText('디자이너 서아');
  } finally {
    for (const menu of [first, second]) {
      await setWindowMenu(window!.id, menu.menuId, {
        designerName: menu.designerName,
        designerId: menu.designerId,
        options: menu.options,
      });
    }
    await removeTestDesigner(seoaDesigner.designerId);
    await removeTestDesigner(doyunDesigner.designerId);
  }
});
