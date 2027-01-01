import { type BrowserContext, expect, type Page, test } from '@playwright/test';

import { CHOSEN_OUTSIDE_HOURS_MESSAGE } from '@/app/owner/(console)/slots/window/window-cells';
import { tutorialMemoryKey } from '@/app/owner/(console)/tutorial/tutorial-memory';

import { bookingRows, insertBookings } from '../../scripts/dev-db.mjs';
import { dateLabel, firstOpenDateKey } from './support/dates';
import { ownerShopId, signInAs, withDb } from './support/seed';

// 영업시간을 줄일 때 영업시간 밖이 되는 매물 확인 창(#23 원장님 E2E 16번 흐름, S-103, 11/16 정민석 hours-change).
// 매장 설정 > 샵 정보에서 한 요일의 닫는 시각을 당기고 [저장]하면, 바뀐 영업시간 밖이 되는 판매 전 매물은 마감할지 묻고
// 예약된 매물은 그대로 둔다고 알린다. [아니요]면 아무것도 저장하지 않고, [네]면 그 매물만 '기타'로 마감하고 영업시간을 저장한다.
// 저장한 영업시간은 매물 등록의 시작 시각 목록에 바로 쓰인다(SLOT-04).
// 매물이 없는 시드 원장님 L(샘플 헤어 정왕, scripts/seed-data.mjs)에 테스트가 매물과 예약을 직접 넣고, 끝나면 지운다.
// 시흥시 샵이라 고객 화면에 나오지 않는다. 메뉴 "커트" 60분, 월요일 휴무, 화~토 10:00~20:00, 일 10:00~19:00.
// 샵 L은 다른 원장님 E2E도 같이 써서(workers: 1로 차례로 돈다) 끝나면 영업시간을 원래대로 돌린다.
const OWNER = 'owner-l';
const OWNER_EMAIL = 'owner-l@seed.test';
const CUSTOMER_EMAIL = 'customer-b@seed.test';
const MENU = '커트';
// 이 테스트가 넣은 주문 표시(scripts/dev-db.mjs bookingRows의 paymentPrefix). 끝나면 이것으로 찾아 지운다
const PAYMENT_PREFIX = 'e2e_owner_shop_hours_';
const RATE = 30;
/** 줄인 뒤 닫는 시각. 60분 커트는 16:00 시작이 마지막이다 */
const NEW_CLOSE = '17:00';
const LAST_START = '16:00';
const MINUTE_MS = 60 * 1000;
const HOUR_MS = 60 * MINUTE_MS;
const KST_OFFSET_MS = 9 * HOUR_MS;
// 매물은 시작 48시간 전부터 게시한다(S-204)
const PUBLISH_BEFORE_MS = 48 * HOUR_MS;
const WEEKDAYS = ['일', '월', '화', '수', '목', '금', '토'] as const;

// 넣을 매물(그날 한국 시각, 커트 60분). 닫는 시각을 17:00으로 당기면 inside는 안, closing은 밖이라 마감, reserved는 밖이지만 예약이라 남는다
const SLOTS = {
  inside: { at: '11:00', reserved: false },
  closing: { at: '18:00', reserved: false },
  reserved: { at: '19:00', reserved: true },
} as const;
type SlotKey = keyof typeof SLOTS;

type HoursRow = { weekday: number; open?: string; close?: string; closed?: boolean };
type Shop = {
  id: string;
  ownerUserId: string;
  businessHours: HoursRow[];
  menu: {
    id: string;
    serviceType: string;
    name: string;
    listPrice: number;
    durationMinutes: number;
  };
};
type SlotRow = { status: string; closeReason: string | null };

// 원장님 화면의 폰 배치는 사이클 5단계에서 만들어서, 그 전까지 PC에서만 본다(#592 3차 폰 크기 실행에서 건너뛴다)
test.skip(
  ({ isMobile }) => isMobile,
  '원장님 화면의 폰 배치는 사이클 5단계에서 만들어서, 그 전까지 PC에서만 본다',
);

/** 이 테스트가 넣은 매물 id. 끝나면 이것으로 지운다 */
let insertedSlotIds: string[] = [];
/** 테스트 전 샵 L의 영업시간. 끝나면 이 값으로 돌린다(바꾸기 전에 실패해도 같은 값이라 괜찮다) */
let originalHours: { shopId: string; hours: HoursRow[] } | null = null;

// 영업시간을 원래대로 돌리고, 넣은 예약(예약 → 주문 순서, 예약이 주문을 가리킨다)과 매물을 지운다.
// 다른 E2E가 샵 L의 영업시간(월요일 휴무, 10:00~20:00)과 매물 없는 샵을 기대한다
test.afterEach(async () => {
  const ids = insertedSlotIds;
  const restore = originalHours;
  insertedSlotIds = [];
  originalHours = null;
  await withDb(async (sql) => {
    if (restore) {
      await sql`
        update shops set business_hours = ${sql.json(restore.hours)} where id = ${restore.shopId}`;
    }
    const pattern = `${PAYMENT_PREFIX}%`;
    await sql`
      delete from reservations
      where order_id in (select id from orders where payment_id like ${pattern})`;
    await sql`delete from orders where payment_id like ${pattern}`;
    if (ids.length > 0) await sql`delete from slots where id in ${sql(ids)}`;
  });
});

test('영업시간을 줄이면 밖이 되는 판매 전 매물은 마감할지 묻고 예약은 그대로 둔다고 알리며, [아니요]면 저장하지 않고 [네]면 그 매물만 마감하고 매물 등록 시각에 바로 쓰인다', async ({
  page,
  context,
  baseURL,
}) => {
  const shop = await readShop();
  originalHours = { shopId: shop.id, hours: shop.businessHours };
  const dateKey = weekdayDateKey();
  const weekday = weekdayOf(dateKey);
  const dayName = `${WEEKDAYS[weekday]}요일`;
  const before = shop.businessHours.find((row) => row.weekday === weekday);
  expect(before, `샵 L의 ${dayName} 영업시간`).toMatchObject({ open: '10:00' });
  expect(before!.closed ?? false, `${dayName}은 영업일`).toBe(false);
  const ids = await insertSlots(shop, dateKey);
  const inserted = await slotsOf(ids);

  // 원장님 화면별 말풍선(S-412)은 이 브라우저에서 이미 본 것으로 둔다. 말풍선이 매물 등록 화면을 가리지 않게 한다
  await context.addInitScript(
    ({ key, value }) => {
      try {
        localStorage.setItem(key, value);
      } catch {
        // 저장소를 못 쓰면 말풍선이 뜬 채로 둔다
      }
    },
    {
      key: tutorialMemoryKey(shop.id),
      value: JSON.stringify({ checklistHidden: false, seenTours: ['slot_single', 'slot_window'] }),
    },
  );
  await signInAs(context, OWNER, baseURL!);

  // 1. 매장 설정 > 샵 정보: 그 요일 닫는 시각을 17:00으로 당기고 [저장]
  await page.goto('/owner/settings/shop');
  const closeSelect = page.getByRole('combobox', { name: `${dayName} 닫는 시각`, exact: true });
  await expect(closeSelect).toHaveValue(before!.close!);
  await closeSelect.selectOption(NEW_CLOSE);
  const save = page.getByRole('button', { name: '저장', exact: true });
  await save.click();

  // 2. 확인 창: 마감할 매물은 18:00 하나, 19:00 예약은 그대로 둔다
  const dialog = page.getByRole('dialog', { name: '바꾼 영업시간 밖에 등록된 매물이 있어요' });
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText(
    '쉬는 날로 바꾸거나 줄인 시간에 이미 올린 매물 1개예요. 마감 처리하고 영업시간을 변경할까요?',
  );
  await expect(dialog.getByRole('heading', { level: 3 })).toHaveText([
    '마감할 매물 1개',
    '그대로 두는 매물 1개',
  ]);
  // 목록은 마감할 매물 → 그대로 두는 매물 순서다. 11:00 매물은 줄인 뒤에도 영업시간 안이라 나오지 않는다
  await expect(dialog.getByRole('listitem')).toHaveText([
    `${dayText(dateKey)} 18:00 ~ 19:00 · ${MENU}`,
    `${dayText(dateKey)} 19:00 ~ 20:00 · ${MENU} (예약 있음)`,
  ]);

  // 3. [아니요]: 창이 닫히고 아무것도 저장하지 않는다
  await dialog.getByRole('button', { name: '아니요', exact: true }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByText('저장했어요')).toHaveCount(0);
  expect(await hoursOf(shop.id), '[아니요]면 영업시간 그대로').toEqual(shop.businessHours);
  expect(await slotsOf(ids), '[아니요]면 매물 그대로').toEqual(inserted);

  // 4. 다시 [저장] → [네]: 18:00 매물만 '기타'로 마감하고 영업시간을 저장한다
  await save.click();
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: '네', exact: true }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByText('저장했어요')).toBeVisible();
  const after = (await hoursOf(shop.id)).find((row) => row.weekday === weekday);
  expect(after, `${dayName} 영업시간`).toMatchObject({ open: before!.open, close: NEW_CLOSE });
  expect(after!.closed ?? false, `${dayName}은 그대로 영업일`).toBe(false);
  expect(await slotsOf(ids)).toEqual({
    inside: inserted.inside,
    closing: { status: 'closed', closeReason: 'other' },
    reserved: inserted.reserved,
  });

  // 5. 매물 등록: 그 날의 시작 시각은 줄인 영업시간 안에 끝나는 16:00까지다
  await page.goto('/owner/slots/new');
  await page
    .locator('[data-slot=card]')
    .filter({ hasText: '① 어떤 서비스를 올릴까요?' })
    .getByRole('button', { name: new RegExp(`^${MENU}`) })
    .click();
  await page.getByRole('button', { name: '다음', exact: true }).click();
  await page
    .getByRole('group', { name: '날짜' })
    .getByRole('button', { name: dateLabel(dateKey), exact: true })
    .click();
  const starts = page.getByRole('region', { name: '시작 시각' }).getByRole('button');
  await expect(starts.last()).toHaveText(LAST_START);
  await expect(starts.filter({ hasText: /^1[7-9]:/ })).toHaveCount(0);
});

// 원장님은 창에서 본 대로 마감된 줄 안다. 그사이 예약됐으면 말없이 저장하지 않는다(#1034 119번, SLOT-30)
test('영업시간 확인 창을 연 사이 마감할 매물이 예약되면 저장하지 않고, 그대로 두는 매물로 옮겨 다시 묻는다', async ({
  page,
  context,
  baseURL,
}) => {
  const { dateKey, dayName, weekday, shopId } = await readyToChoose(context, baseURL!);
  const ids = await insertSlots(await readShop(), dateKey);
  await page.goto('/owner/settings/shop');
  await page
    .getByRole('combobox', { name: `${dayName} 닫는 시각`, exact: true })
    .selectOption(NEW_CLOSE);
  await page.getByRole('button', { name: '저장', exact: true }).click();
  const first = page.getByRole('dialog', { name: '바꾼 영업시간 밖에 등록된 매물이 있어요' });
  await expect(first.getByRole('heading', { level: 3 })).toHaveText([
    '마감할 매물 1개',
    '그대로 두는 매물 1개',
  ]);

  await bookSlot(ids.closing);
  await first.getByRole('button', { name: '네', exact: true }).click();
  const again = page.getByRole('dialog', { name: '바꾼 영업시간 밖에 예약이 있어요' });
  await expect(again).toBeVisible();
  await expect(again.getByRole('heading', { level: 3 })).toHaveText(['그대로 두는 매물 2개']);
  await expect(again.getByRole('listitem')).toHaveText([
    `${dayText(dateKey)} 18:00 ~ 19:00 · ${MENU} (예약 있음)`,
    `${dayText(dateKey)} 19:00 ~ 20:00 · ${MENU} (예약 있음)`,
  ]);
  await expect(page.getByText('저장했어요')).toHaveCount(0);
  const closeOf = async () => (await hoursOf(shopId)).find((row) => row.weekday === weekday)?.close;
  expect(await closeOf(), '다시 묻는 동안은 영업시간 그대로').not.toBe(NEW_CLOSE);

  // 새 목록을 보고 [네]를 누르면 저장하고, 예약은 그대로 둔다
  await again.getByRole('button', { name: '네', exact: true }).click();
  await expect(again).toBeHidden();
  await expect(page.getByText('저장했어요')).toBeVisible();
  expect(await closeOf()).toBe(NEW_CLOSE);
  expect((await slotsOf(ids)).closing).toEqual({ status: 'reserved', closeReason: null });
});

// 시간을 고른 채 샵 정보에서 영업시간을 바꾸고 돌아왔을 때(#1034 원-5). 떠난 화면은 지워지지 않고 숨어 있다가 고르던 그대로 돌아온다
test('시간대 매물을 고른 채 여는 시각을 앞당기고 돌아오면 고른 시간은 그대로고, 고른 시간이 영업시간 밖이 되면 비우고 ①부터 다시 고르게 한다', async ({
  page,
  context,
  baseURL,
}) => {
  const { dateKey, dayName, weekday, shopId } = await readyToChoose(context, baseURL!);
  await page.goto('/owner/slots/new');
  await page.getByRole('tab', { name: /^시간대 매물/ }).click();
  await chooseNoonToTwo(page, dateKey);
  await expect(page.getByText('고른 시간: 12:00~14:00 (총 2시간)')).toBeVisible();
  // ② 서비스까지 가 둔다. 고른 시간이 없어지면 ①로 돌아오는지 본다
  await page.getByRole('button', { name: '다음', exact: true }).click();
  await expect(page.getByText('12:00~14:00 (총 2시간)')).toBeVisible();

  await changeOpenTime(page, { shopId, weekday, dayName, open: '09:00' });
  await expect(page.getByText('12:00~14:00 (총 2시간)')).toBeVisible();

  await changeOpenTime(page, { shopId, weekday, dayName, open: '13:00' });
  await expect(page.getByText(CHOSEN_OUTSIDE_HOURS_MESSAGE)).toBeVisible();
  await expect(page.getByText('아직 고른 시간이 없어요')).toBeVisible();
  await expect(page.getByRole('button', { name: '다음', exact: true })).toBeDisabled();
});

test('부분 마감할 시간을 고른 채 여는 시각을 앞당기고 돌아와도 고른 시간은 그대로고, 영업시간 밖이 되면 비운다', async ({
  page,
  context,
  baseURL,
}) => {
  const { dateKey, dayName, weekday, shopId } = await readyToChoose(context, baseURL!);
  await page.goto('/owner/slots/partial-close');
  await chooseNoonToTwo(page, dateKey);
  await expect(page.getByText('마감할 시간: 12:00~14:00 (총 2시간)')).toBeVisible();

  await changeOpenTime(page, { shopId, weekday, dayName, open: '09:00' });
  await expect(page.getByText('마감할 시간: 12:00~14:00 (총 2시간)')).toBeVisible();

  await changeOpenTime(page, { shopId, weekday, dayName, open: '13:00' });
  await expect(page.getByText(CHOSEN_OUTSIDE_HOURS_MESSAGE)).toBeVisible();
  await expect(page.getByText('아직 고른 시간이 없어요')).toBeVisible();
});

/** 샵 L의 영업시간을 기억해 두고(끝나면 돌린다) 원장님 L로 들어간다. 시간을 고를 날은 10:00에 여는 화~토다 */
async function readyToChoose(context: BrowserContext, baseURL: string) {
  const shop = await readShop();
  originalHours = { shopId: shop.id, hours: shop.businessHours };
  const dateKey = weekdayDateKey();
  const weekday = weekdayOf(dateKey);
  expect(shop.businessHours.find((row) => row.weekday === weekday)).toMatchObject({
    open: '10:00',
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
      key: tutorialMemoryKey(shop.id),
      value: JSON.stringify({ checklistHidden: false, seenTours: ['slot_single', 'slot_window'] }),
    },
  );
  await signInAs(context, OWNER, baseURL);
  return { shopId: shop.id, dateKey, weekday, dayName: `${WEEKDAYS[weekday]}요일` };
}

/** 날짜를 누르고 시간표에서 12:00~14:00을 고른다 */
async function chooseNoonToTwo(page: Page, dateKey: string) {
  await page
    .getByRole('group', { name: '날짜' })
    .getByRole('button', { name: dateLabel(dateKey), exact: true })
    .click();
  const timetable = page.getByRole('group', { name: '시간표' });
  await timetable.getByRole('button', { name: '12:00~12:30', exact: true }).click();
  await timetable
    .getByRole('button', { name: '13:30~14:00', exact: true })
    .click({ modifiers: ['Shift'] });
}

/** 메뉴로 샵 정보에 가서 그 요일의 여는 시각을 저장하고, 뒤로 두 번 눌러 고르던 화면으로 돌아온다 */
async function changeOpenTime(
  page: Page,
  {
    shopId,
    weekday,
    dayName,
    open,
  }: Record<'shopId' | 'dayName' | 'open', string> & { weekday: number },
) {
  await page.getByRole('link', { name: '매장 설정', exact: true }).click();
  await page
    .getByRole('main')
    .getByRole('link', { name: /^샵 정보/ })
    .click();
  await page
    .getByRole('combobox', { name: `${dayName} 여는 시각`, exact: true })
    .selectOption(open);
  await page.getByRole('button', { name: '저장', exact: true }).click();
  await expect
    .poll(async () => (await hoursOf(shopId)).find((row) => row.weekday === weekday)?.open)
    .toBe(open);
  await expect(page.getByText('저장했어요')).toBeVisible();
  await page.goBack();
  await page.goBack();
}

/** 시드 원장님 L의 샵·영업시간과 메뉴 "커트" */
async function readShop(): Promise<Shop> {
  return withDb(async (sql) => {
    const [shop] = await sql<Omit<Shop, 'menu'>[]>`
      select s.id, o.user_id as "ownerUserId", s.business_hours as "businessHours"
      from shops s
      join owners o on o.id = s.owner_id
      where s.id = (${ownerShopId(sql, OWNER_EMAIL)})`;
    expect(shop, '시드 원장님 L의 샵').toBeDefined();
    const [menu] = await sql<Shop['menu'][]>`
      select id, service_type as "serviceType", name, list_price as "listPrice",
        duration_minutes as "durationMinutes"
      from menus where shop_id = ${shop.id} and name = ${MENU} and hidden_at is null`;
    expect(menu, `샵 L의 시드 메뉴 ${MENU}`).toBeDefined();
    return { ...shop, menu };
  });
}

/** 샵의 지금 영업시간 */
async function hoursOf(shopId: string): Promise<HoursRow[]> {
  const [row] = await withDb(
    (sql) => sql<{ hours: HoursRow[] }[]>`
      select business_hours as hours from shops where id = ${shopId}`,
  );
  return row.hours;
}

/**
 * 그날 SLOTS 시각에 커트 매물을 넣는다. 예약된 매물에는 손님 B의 결제·예약을 같이 넣는다.
 * 판매 전 매물은 게시 시각(시작 48시간 전)이 지났으면 게시중, 아니면 게시예정이다(둘 다 마감할 수 있다)
 */
async function insertSlots(shop: Shop, dateKey: string): Promise<Record<SlotKey, string>> {
  const now = Date.now();
  return withDb(async (sql) => {
    const [customer] = await sql<{ id: string }[]>`
      select c.id from customers c
      join auth.users u on u.id = c.user_id
      where u.email = ${CUSTOMER_EMAIL}`;
    expect(customer, '시드 고객 B').toBeDefined();
    const keys = Object.keys(SLOTS) as SlotKey[];
    const rows = keys.map((key) => {
      const startAt = kstAt(dateKey, SLOTS[key].at);
      return {
        id: crypto.randomUUID(),
        shop_id: shop.id,
        menu_id: shop.menu.id,
        service_type: shop.menu.serviceType,
        menu_name: shop.menu.name,
        list_price: shop.menu.listPrice,
        duration_minutes: shop.menu.durationMinutes,
        discount_rate: RATE,
        // 할인가는 정가 × (1 − 할인율)을 그대로(원 미만 버림, S-203)
        sale_price: Math.floor((shop.menu.listPrice * (100 - RATE)) / 100),
        new_customer_only: false,
        start_at: startAt,
        end_at: new Date(startAt.getTime() + shop.menu.durationMinutes * MINUTE_MS),
        publish_at: new Date(startAt.getTime() - PUBLISH_BEFORE_MS),
        status: SLOTS[key].reserved
          ? 'reserved'
          : startAt.getTime() - PUBLISH_BEFORE_MS <= now
            ? 'published'
            : 'scheduled',
        created_by: shop.ownerUserId,
      };
    });
    insertedSlotIds = rows.map((row) => row.id);
    await sql`insert into slots ${sql(rows)}`;
    await insertBookings(
      sql,
      rows
        .filter((_, index) => SLOTS[keys[index]].reserved)
        .map((slot) =>
          bookingRows({
            slot,
            customerId: customer.id,
            recordedBy: shop.ownerUserId,
            now: new Date(now),
            paymentPrefix: PAYMENT_PREFIX,
            policyVersion: 'e2e',
          }),
        ),
    );
    return Object.fromEntries(keys.map((key, index) => [key, rows[index].id])) as Record<
      SlotKey,
      string
    >;
  });
}

/** 넣은 판매 전 매물을 손님 B가 예약한다(결제까지 끝남) */
async function bookSlot(slotId: string) {
  await withDb(async (sql) => {
    const [slot] = await sql`
      update slots set status = 'reserved' where id = ${slotId} returning *`;
    const [customer] = await sql<{ id: string }[]>`
      select c.id from customers c
      join auth.users u on u.id = c.user_id
      where u.email = ${CUSTOMER_EMAIL}`;
    await insertBookings(sql, [
      bookingRows({
        slot,
        customerId: customer.id,
        recordedBy: slot.created_by,
        now: new Date(),
        paymentPrefix: PAYMENT_PREFIX,
        policyVersion: 'e2e',
      }),
    ]);
  });
}

/** 넣은 매물의 지금 상태와 마감 사유 */
async function slotsOf(ids: Record<SlotKey, string>): Promise<Record<SlotKey, SlotRow>> {
  const rows = await withDb(
    (sql) => sql<{ id: string; status: string; closeReason: string | null }[]>`
      select id, status, close_reason as "closeReason"
      from slots where id in ${sql(Object.values(ids))}`,
  );
  return Object.fromEntries(
    (Object.keys(ids) as SlotKey[]).map((key) => {
      const row = rows.find((item) => item.id === ids[key]);
      expect(row, `넣은 매물 ${SLOTS[key].at}`).toBeDefined();
      return [key, { status: row!.status, closeReason: row!.closeReason }];
    }),
  ) as Record<SlotKey, SlotRow>;
}

/**
 * 내일부터 첫 화~토 날짜. 월요일은 쉬는 날이고, 일요일은 19:00에 닫아서 19:00 예약이 처음부터 영업시간 밖이라
 * 확인 창에 나오지 않는다(원래 밖이던 매물은 묻지 않는다, hours-change.ts)
 */
function weekdayDateKey(): string {
  for (let afterDays = 1; ; afterDays += 1) {
    const dateKey = firstOpenDateKey(afterDays);
    if (weekdayOf(dateKey) !== 0) return dateKey;
  }
}

/** 한국 날짜의 요일 번호(0 = 일요일) */
function weekdayOf(dateKey: string): number {
  return new Date(`${dateKey}T00:00:00Z`).getUTCDay();
}

/** 확인 창 목록의 날짜 글자(src/lib/time.ts formatKst와 같은 모양). 예: "12/9(수)" */
function dayText(dateKey: string): string {
  const [, month, day] = dateKey.split('-').map(Number);
  return `${month}/${day}(${WEEKDAYS[weekdayOf(dateKey)]})`;
}

/** 그 한국 날짜·시각('HH:MM')의 Date */
function kstAt(dateKey: string, time: string): Date {
  return new Date(new Date(`${dateKey}T${time}:00Z`).getTime() - KST_OFFSET_MS);
}
