import { expect, type Page, test } from '@playwright/test';

import { MENU_LIMITS } from '@/app/owner/(console)/settings/menu/menu';
import { SHOP_PROFILE_LIMITS } from '@/app/owner/(console)/settings/shop/shop-profile';
import { OWNER_FIELD_LIMITS } from '@/app/owner/business-fields';
import {
  EXTRA_OPTION_AMOUNT_MAX,
  EXTRA_OPTION_GROUP_MAX,
  EXTRA_OPTION_NAME_MAX,
} from '@/server/policy';

import { insertOwnSlots, ownerShopId, removeOwnSlots, withDb } from './support/seed';

// 원장님이 적을 수 있는 가장 긴 글(띄어쓰기 없음)이 든 매물 상세·시간대 상세·샵 프로필(손 점검 18번, SHOW-36, #1012).
// 글자 칸은 그냥 두면 가장 긴 낱말만큼 넓어지고, 흰 칸은 넘친 부분을 잘라 낸다. 그래서 메뉴 이름·주소·상호의 끝이 안 보였고,
// 시간대 상세는 옵션 금액과 걸리는 시간, [팔로우]까지 밀려나 안 보였다.
// 디자이너 E2E와 같은 상록구 시드 샵 K(샘플 헤어 월피)에 매물 둘과 시간대 하나를 넣고 샵 글을 바꿔 본 뒤, 끝나면 되돌린다
const OWNER_EMAIL = 'owner-k@seed.test';
const HOUR = 60 * 60 * 1000;

const longText = (length: number) =>
  `E2E긴글${'가나다라마바사아자차카타파하'.repeat(80)}`.slice(0, length);
const MENU_NAME = longText(MENU_LIMITS.name);
const MENU_DESCRIPTION = longText(MENU_LIMITS.description);
const OPTIONS = [1, 2].map((number) => ({
  id: `5e120001-0000-4000-8000-00000000000${number}`,
  name: `${number}${longText(EXTRA_OPTION_NAME_MAX - 1)}`,
  amount: EXTRA_OPTION_AMOUNT_MAX,
  group: longText(EXTRA_OPTION_GROUP_MAX),
}));

type ShopTexts = {
  name: string;
  description: string | null;
  road_address: string;
  address_detail: string | null;
  business_name: string;
  representative_name: string;
};
const LONG_SHOP: ShopTexts = {
  name: longText(SHOP_PROFILE_LIMITS.name),
  description: longText(SHOP_PROFILE_LIMITS.description),
  road_address: longText(SHOP_PROFILE_LIMITS.roadAddress),
  address_detail: longText(SHOP_PROFILE_LIMITS.addressDetail),
  business_name: longText(OWNER_FIELD_LIMITS.businessName),
  representative_name: longText(OWNER_FIELD_LIMITS.personName),
};
/** 바꾸기 전 샵 글. 테스트가 끝나면(실패해도) 이 값으로 되돌린다 */
let shopBefore: ShopTexts | null = null;

test.afterEach(async () => {
  await removeOwnSlots([MENU_NAME]);
  await withDb(async (sql) => {
    const windows = await sql<{ id: string }[]>`
      delete from slot_window_menus where menu_name = ${MENU_NAME} returning window_id as id`;
    for (const { id } of windows) await sql`delete from slot_windows where id = ${id}`;
    if (shopBefore) {
      await sql`update shops set ${sql(shopBefore)} where id = (${ownerShopId(sql, OWNER_EMAIL)})`;
      shopBefore = null;
    }
  });
});

test('적을 수 있는 가장 긴 이름·주소·설명이 들어도 매물 상세·시간대 상세·샵 프로필에서 칸 밖으로 나가 잘리는 글이 없다', async ({
  page,
}) => {
  // 매물 둘(서로의 '이 샵의 다른 매물'과 샵 프로필 '지금 매물' 줄까지 본다)과 시간대 하나
  const [slotId] = await insertOwnSlots(OWNER_EMAIL, [{ name: MENU_NAME }, { name: MENU_NAME }]);
  const { shopId, windowId } = await fillLongTexts();

  await page.goto(`/slots/${slotId}`);
  await expect(page.getByRole('region', { name: '시술 정보' })).toContainText(MENU_NAME);
  await expect(page.getByRole('region', { name: '이 샵의 다른 매물' })).toContainText(MENU_NAME);
  expect.soft(await cutCards(page), '매물 상세').toEqual([]);

  await page.goto(`/windows/${windowId}`);
  // 고른 서비스 칸의 옵션 금액까지 보이는 채로 본다
  const picker = page.getByRole('region', { name: '서비스와 시작 시각 고르기' });
  await expect(picker).toContainText(OPTIONS[1].name);
  expect.soft(await cutCards(page), '시간대 상세').toEqual([]);

  await page.goto(`/shops/${shopId}`);
  await expect(page.getByRole('region', { name: '지금 매물' })).toContainText(MENU_NAME);
  expect.soft(await cutCards(page), '샵 프로필').toEqual([]);
});

/**
 * 접힌 칸(환불 규정·판매자 정보)을 모두 펴고, 보이는 흰 칸 중 안의 글이 칸보다 넓은 것을 찾는다.
 * 흰 칸이 넘친 부분을 잘라 내서, 화면이 옆으로 밀리는지로는 알 수 없다
 */
async function cutCards(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    for (const details of document.querySelectorAll('details')) details.open = true;
    return [...document.querySelectorAll('[data-slot="card"]')]
      .filter((card) => card.getClientRects().length > 0 && card.scrollWidth > card.clientWidth + 1)
      .map((card) => {
        const name =
          card.getAttribute('aria-label') ??
          card.querySelector('h2, summary')?.textContent ??
          '이름 없는 칸';
        return `${name}: 글 ${card.scrollWidth}px > 칸 ${card.clientWidth}px`;
      });
  });
}

/** 넣어 둔 매물의 설명·옵션과 샵 글을 가장 길게 채우고, 같은 글이 든 시간대를 하나 넣는다 */
async function fillLongTexts(): Promise<{ shopId: string; windowId: string }> {
  return withDb(async (sql) => {
    const [shop] = await sql<(ShopTexts & { id: string; owner_user_id: string })[]>`
      select sh.id, o.user_id as owner_user_id, sh.name, sh.description, sh.road_address,
        sh.address_detail, sh.business_name, sh.representative_name
      from shops sh join owners o on o.id = sh.owner_id
      where sh.id = (${ownerShopId(sql, OWNER_EMAIL)})`;
    const { id: shopId, owner_user_id: createdBy, ...texts } = shop;
    shopBefore = texts;
    await sql`update shops set ${sql(LONG_SHOP)} where id = ${shopId}`;
    await sql`
      update slots set menu_description = ${MENU_DESCRIPTION}, extra_options = ${sql.json(OPTIONS)}
      where menu_name = ${MENU_NAME}`;

    const [menu] = await sql<{ id: string; service_type: string }[]>`
      select id, service_type from menus
      where shop_id = ${shopId} and hidden_at is null order by sort_order limit 1`;
    const windowId = crypto.randomUUID();
    const startAt = new Date(Math.ceil((Date.now() + 5 * HOUR) / HOUR) * HOUR);
    await sql`
      insert into slot_windows (id, shop_id, start_at, end_at, publish_at, status, created_by)
      values (${windowId}, ${shopId}, ${startAt}, ${new Date(startAt.getTime() + 3 * HOUR)},
        ${new Date(Date.now() - HOUR)}, 'published', ${createdBy})`;
    await sql`
      insert into slot_window_menus (window_id, menu_id, service_type, menu_name, menu_description,
        list_price, duration_minutes, discount_rate, sale_price, extra_options)
      values (${windowId}, ${menu.id}, ${menu.service_type}, ${MENU_NAME}, ${MENU_DESCRIPTION},
        9000000, 60, 10, 8100000, ${sql.json(OPTIONS)})`;
    return { shopId, windowId };
  });
}
