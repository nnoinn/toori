import { type BrowserContext, expect, type Page } from '@playwright/test';

import { tutorialMemoryKey } from '@/app/owner/(console)/tutorial/tutorial-memory';

import { dateLabel, firstOpenDateKey } from './dates';
import { ownerShopId, signInAs, withDb } from './seed';

// 매물이 없는 시드 원장님 L(샘플 헤어 정왕, scripts/seed-data.mjs)에 테스트만 쓰는 메뉴를 넣고 매물 등록 화면을 채운다(SLOT-20·21).
// 튜토리얼 E2E는 샵 L에 메뉴가 커트 하나뿐이고 매물이 없어야 해서, 넣은 것은 끝나면 removeTempMenu로 모두 지운다
const OWNER = 'owner-l';
const OWNER_EMAIL = 'owner-l@seed.test';

export type TempMenu = { id: string; shopId: string; name: string; listPrice: number };

/** 샵 L에 60분짜리 메뉴를 넣고 원장님 L로 들어온다. 화면별 말풍선(S-412)은 [다음]이 겹치지 않게 이미 본 것으로 둔다 */
export async function openWithTempMenu(
  context: BrowserContext,
  baseURL: string,
  { name, listPrice }: Pick<TempMenu, 'name' | 'listPrice'>,
): Promise<TempMenu> {
  const menu = await withDb(async (sql) => {
    const [row] = await sql<{ id: string; shopId: string }[]>`
      insert into menus (shop_id, service_type, name, list_price, duration_minutes, sort_order)
      values ((${ownerShopId(sql, OWNER_EMAIL)}), 'cut', ${name}, ${listPrice}, 60, 90)
      returning id, shop_id as "shopId"`;
    return { ...row, name, listPrice };
  });
  await context.addInitScript(
    ({ key, value }) => {
      try {
        localStorage.setItem(key, value);
      } catch {
        // 저장소를 못 쓰면 말풍선이 뜬 채로 둔다
      }
    },
    {
      key: tutorialMemoryKey(menu.shopId),
      value: JSON.stringify({ checklistHidden: false, seenTours: ['slot_single', 'slot_window'] }),
    },
  );
  await signInAs(context, OWNER, baseURL);
  return menu;
}

/** 그 메뉴와 그 메뉴로 올린 매물·시간대, DB가 남긴 정가 변경 기록을 지운다. 시간대에는 이 메뉴만 담는다 */
export async function removeTempMenu(name: string) {
  await withDb(async (sql) => {
    const menuIds = () => sql`
      select id from menus where shop_id = (${ownerShopId(sql, OWNER_EMAIL)}) and name = ${name}`;
    // 재등록한 매물이 원래 매물을 가리켜서 먼저 지운다
    await sql`delete from slots where menu_id in (${menuIds()}) and relisted_from_slot_id is not null`;
    await sql`delete from slots where menu_id in (${menuIds()})`;
    const windows = await sql<{ id: string }[]>`
      delete from slot_window_menus where menu_id in (${menuIds()}) returning window_id as id`;
    const windowIds = windows.map((window) => window.id);
    if (windowIds.length > 0) await sql`delete from slot_windows where id in ${sql(windowIds)}`;
    await sql`delete from menu_price_changes where menu_id in (${menuIds()})`;
    await sql`delete from menus where id in (${menuIds()})`;
  });
}

const next = (page: Page) => page.getByRole('button', { name: '다음', exact: true }).click();

/** 할인율을 고른다. group은 '할인율'(한 시술) 또는 '전체 할인율'(시간대) */
export const chooseRate = (page: Page, group: string, rate: number) =>
  page
    .getByRole('radiogroup', { name: group, exact: true })
    .getByRole('radio', { name: `${rate}%`, exact: true })
    .click();

/** 한 시술 매물: 그 메뉴, 4일 뒤부터 첫 영업일 11:00, 할인율까지 골라 [등록하기]만 남긴다 */
export async function fillSingleSlot(page: Page, menuName: string, rate: number) {
  await page.goto('/owner/slots/new');
  await page
    .locator('[data-slot=card]')
    .filter({ hasText: '① 어떤 서비스를 올릴까요?' })
    .getByRole('button', { name: new RegExp(menuName) })
    .click();
  await next(page);
  await chooseDate(page);
  await page
    .getByRole('region', { name: '시작 시각' })
    .getByRole('button', { name: '11:00', exact: true })
    .click();
  await next(page);
  await chooseRate(page, '할인율', rate);
}

/** 시간대 매물: 4일 뒤부터 첫 영업일 11:00~13:00, 그 메뉴 하나, 할인율까지 골라 ④ 확인을 연다 */
export async function fillWindow(page: Page, menuName: string, rate: number) {
  await page.goto('/owner/slots/new');
  await page.getByRole('tab', { name: /^시간대 매물/ }).click();
  await chooseDate(page);
  const timetable = page.getByRole('group', { name: '시간표' });
  await timetable.getByRole('button', { name: '11:00~11:30', exact: true }).focus();
  await page.keyboard.press('Space');
  await timetable.getByRole('button', { name: '12:30~13:00', exact: true }).focus();
  await page.keyboard.press('Shift+Space');
  await expect(page.getByText('고른 시간:')).toContainText('11:00~13:00');
  await next(page);
  await page
    .locator('[data-slot=card]')
    .filter({ hasText: '② 어떤 서비스를 올릴까요?' })
    .getByRole('button', { name: new RegExp(menuName) })
    .click();
  await next(page);
  await chooseRate(page, '전체 할인율', rate);
  await next(page);
}

const chooseDate = (page: Page) =>
  page
    .getByRole('group', { name: '날짜' })
    .getByRole('button', { name: dateLabel(firstOpenDateKey(4)), exact: true })
    .click();

/** 4일 뒤부터 첫 영업일 11시의 취소된 매물. 재등록 화면은 메뉴의 지금 값으로 가격을 보여 준다 */
export async function insertCancelledSlot(menu: TempMenu, rate: number): Promise<string> {
  const startAt = new Date(`${firstOpenDateKey(4)}T11:00:00+09:00`);
  const hoursFromStart = (hours: number) => new Date(startAt.getTime() + hours * 60 * 60 * 1000);
  const id = crypto.randomUUID();
  await withDb(async (sql) => {
    const [owner] = await sql<{ userId: string }[]>`
      select o.user_id as "userId" from shops s
      join owners o on o.id = s.owner_id
      where s.id = ${menu.shopId}`;
    await sql`
      insert into slots ${sql({
        id,
        shop_id: menu.shopId,
        menu_id: menu.id,
        service_type: 'cut',
        menu_name: menu.name,
        list_price: menu.listPrice,
        duration_minutes: 60,
        discount_rate: rate,
        // 할인가: 정가 × (1 − 할인율)을 그대로(원 미만 버림, S-203)
        sale_price: Math.floor((menu.listPrice * (100 - rate)) / 100),
        new_customer_only: false,
        start_at: startAt,
        end_at: hoursFromStart(1),
        publish_at: hoursFromStart(-48),
        status: 'cancelled',
        created_by: owner.userId,
      })}`;
  });
  return id;
}
