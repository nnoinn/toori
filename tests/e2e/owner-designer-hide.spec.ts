import { expect, test } from '@playwright/test';

import { holdAs, ownerShopId, releaseHoldsOf, signInAs, withDb } from './support/seed';

// 매장 설정 > 디자이너 숨기기·다시 보이게(S-414, DESIGNER-03 화면). 연결 33(#885)의 숨기기 함수를 원장님 화면에서 부른다.
// - [숨기기]를 누르면 숨기면 바뀌는 수를 먼저 보여 준다: 같이 숨기는 메뉴, 판매 전 매물 [모두 마감](기본)·[그대로 두기]
// - 손님이 결제 중인 매물은 마감하지 않고 "직접 마감해 주세요"를 보여 준다(12/19 nnoinn)
// - 숨긴 디자이너의 메뉴는 숨긴 메뉴의 [수정]에서 디자이너를 바꿔야 다시 켤 수 있다(MENU-13)
// - 숨긴 디자이너는 아래 '숨긴 디자이너'로 가고, [다시 보이게]로 돌아온다(메뉴는 숨긴 채)
// 시드 원장님 L(샘플 헤어 정왕)에 디자이너·메뉴·판매 전 매물 2개(하나는 고객 A가 결제 중)를 DB로 넣고 본다.
// 샵 L은 다른 원장님 E2E도 써서 넣은 것은 앞뒤로 지운다
const OWNER = 'owner-l';
const OWNER_EMAIL = 'owner-l@seed.test';
const DESIGNER = 'E2E 숨김 수아';
const MENU = 'E2E 숨김 커트';
const HOUR_MS = 60 * 60 * 1000;

test.skip(
  ({ isMobile }) => isMobile,
  '원장님 화면의 폰 배치는 사이클 5단계에서 만들어서, 그 전까지 PC에서만 본다',
);

async function cleanUp() {
  await releaseHoldsOf('customer-a');
  await withDb(async (sql) => {
    const shop = () => sql`${ownerShopId(sql, OWNER_EMAIL)}`;
    await sql`delete from slots where shop_id = (${shop()}) and menu_name = ${MENU}`;
    await sql`delete from menus where shop_id = (${shop()}) and name = ${MENU}`;
    await sql`delete from designers where shop_id = (${shop()}) and name = ${DESIGNER}`;
  });
}

test.beforeEach(cleanUp);
test.afterEach(cleanUp);

test('원장님이 디자이너를 숨기면 메뉴와 판매 전 매물이 같이 정리되고, 결제 중인 매물은 안내하며, 다시 보이게 할 수 있다', async ({
  page,
  context,
  baseURL,
}) => {
  // 디자이너 한 명, 그 디자이너의 메뉴, 30·32시간 뒤 게시중 매물 2개(하나는 고객 A가 결제 중)
  const heldSlotId = await withDb(async (sql) => {
    const [shop] = await sql<{ id: string; ownerUserId: string }[]>`
      select s.id, o.user_id as "ownerUserId" from shops s join owners o on o.id = s.owner_id
      where s.id = (${ownerShopId(sql, OWNER_EMAIL)})`;
    const [designer] = await sql<{ id: string }[]>`
      insert into designers (shop_id, name, sort_order) values (${shop.id}, ${DESIGNER}, 99)
      returning id`;
    const [menu] = await sql<
      { id: string; serviceType: string; listPrice: number; durationMinutes: number }[]
    >`
      insert into menus (shop_id, service_type, name, designer_name, designer_id, list_price, duration_minutes, sort_order)
      select shop_id, service_type, ${MENU}, ${DESIGNER}, ${designer.id}, list_price, duration_minutes, 99
      from menus where shop_id = ${shop.id} and name = '커트'
      returning id, service_type as "serviceType", list_price as "listPrice", duration_minutes as "durationMinutes"`;
    const now = Date.now();
    const rows = [30, 32].map((hours) => {
      const startAt = new Date(Math.ceil((now + hours * HOUR_MS) / HOUR_MS) * HOUR_MS);
      return {
        id: crypto.randomUUID(),
        shop_id: shop.id,
        menu_id: menu.id,
        service_type: menu.serviceType,
        menu_name: MENU,
        designer_name: DESIGNER,
        designer_id: designer.id,
        list_price: menu.listPrice,
        duration_minutes: menu.durationMinutes,
        discount_rate: 30,
        sale_price: Math.floor((menu.listPrice * 70) / 100),
        new_customer_only: false,
        start_at: startAt,
        end_at: new Date(startAt.getTime() + menu.durationMinutes * 60 * 1000),
        publish_at: new Date(now - HOUR_MS),
        status: 'published',
        created_by: shop.ownerUserId,
      };
    });
    await sql`insert into slots ${sql(rows)}`;
    return rows[1].id;
  });
  await holdAs('customer-a', heldSlotId);
  await signInAs(context, OWNER, baseURL!);

  // 1. 매장 설정 → 디자이너 → [숨기기]: 숨기면 바뀌는 수
  await page.goto('/owner/settings/designers');
  await page.getByRole('button', { name: `${DESIGNER} 숨기기` }).click();
  const dialog = page.getByRole('dialog', { name: `${DESIGNER} 숨기기` });
  await expect(dialog).toContainText('이 디자이너의 메뉴 1개도 같이 숨겨요');
  await expect(dialog.getByRole('group', { name: '판매 전 매물' })).toBeVisible();
  await expect(dialog.getByRole('radio', { name: /모두 마감/ })).toBeChecked();
  await expect(dialog.getByRole('radio', { name: /모두 마감/ })).toHaveAccessibleName(
    /매물 1개를 마감해요/,
  );
  await expect(dialog).toContainText(
    '손님이 결제 중인 매물 1개는 결제가 끝나지 않으면 직접 마감해 주세요',
  );

  // 2. [모두 마감]으로 숨기기 → 숨긴 디자이너로 가고 안내가 남는다
  await dialog.getByRole('button', { name: '숨기기', exact: true }).click();
  await expect(dialog).toBeHidden();
  await expect(
    page.getByRole('status').filter({ hasText: `${DESIGNER} 디자이너를 숨겼어요` }),
  ).toContainText('결제 중인 매물 1개');
  await expect(page.getByRole('heading', { name: '숨긴 디자이너 1명' })).toBeVisible();
  await expect(page.getByRole('button', { name: `${DESIGNER} 숨기기` })).toHaveCount(0);

  // DB: 메뉴는 숨김, 결제 중이 아닌 매물은 '디자이너 숨김'으로 마감, 결제 중인 매물은 그대로
  const after = await withDb(
    (sql) => sql<{ menuHidden: boolean; closed: string[]; open: number }[]>`
      select
        (select hidden_at is not null from menus where name = ${MENU}) as "menuHidden",
        array(select close_reason from slots where menu_name = ${MENU} and status = 'closed') as closed,
        (select count(*)::int from slots where menu_name = ${MENU} and status = 'published') as open`,
  );
  expect(after[0]).toEqual({ menuHidden: true, closed: ['designer_hidden'], open: 1 });

  // 3. 메뉴·가격표의 숨긴 메뉴: 숨긴 디자이너의 메뉴는 바로 켤 수 없고, [수정]에서 디자이너를 바꾼 뒤 켤 수 있다(MENU-13)
  await page.goto('/owner/settings/menu');
  const hiddenMenu = page
    .locator('section')
    .filter({ has: page.getByRole('heading', { name: /^숨긴 메뉴/ }) })
    .getByRole('listitem')
    .filter({ hasText: MENU });
  // 목록이 길 때처럼 낮은 창에서 아래쪽 줄을 눌러도, 목록 위에 나오는 막힌 이유가 보인다(DESIGNER-19).
  // 이 샵은 메뉴가 적어서, 창이 240보다 높으면 화면을 옮기지 않아도 이유가 보여 확인이 되지 않는다
  const size = page.viewportSize()!;
  await page.setViewportSize({ width: size.width, height: 180 });
  await hiddenMenu.getByRole('button', { name: '다시 보이기' }).click();
  await expect(page.getByText(/^숨긴 디자이너의 메뉴예요/)).toBeInViewport({ ratio: 1 });
  await page.setViewportSize(size);
  await hiddenMenu.getByRole('button', { name: '수정', exact: true }).click();
  const menuDialog = page.getByRole('dialog', { name: '메뉴 수정' });
  await menuDialog.getByLabel('디자이너', { exact: true }).selectOption({ label: '정하지 않음' });
  await menuDialog.getByRole('button', { name: '저장', exact: true }).click();
  await expect(menuDialog).toBeHidden();
  // 고쳐도 숨긴 채 그대로다
  await expect(hiddenMenu).toBeVisible();
  await hiddenMenu.getByRole('button', { name: '다시 보이기' }).click();
  await expect(hiddenMenu).toHaveCount(0);
  await expect(page.getByRole('listitem').filter({ hasText: MENU })).toBeVisible();

  // 4. [다시 보이게] → 보이는 목록으로 돌아오고, 메뉴는 메뉴 화면에서 켜라고 안내한다
  await page.goto('/owner/settings/designers');
  await page.setViewportSize({ width: size.width, height: 300 });
  await page.getByRole('button', { name: `${DESIGNER} 다시 보이게` }).click();
  const shown = page
    .getByRole('status')
    .filter({ hasText: `${DESIGNER} 디자이너를 다시 보이게 했어요` });
  await expect(shown).toContainText('메뉴는 메뉴 화면에서 하나씩 켜 주세요');
  await expect(shown).toBeInViewport({ ratio: 1 });
  await page.setViewportSize(size);
  await expect(page.getByRole('button', { name: `${DESIGNER} 숨기기` })).toBeVisible();
  await expect(page.getByRole('heading', { name: /숨긴 디자이너/ })).toHaveCount(0);
});
