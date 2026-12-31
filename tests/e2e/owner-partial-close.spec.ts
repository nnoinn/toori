import { expect, type Locator, type Page, test } from '@playwright/test';

import { bookingRows, insertBookings } from '../../scripts/dev-db.mjs';
import { dateLabel, firstOpenDateKey } from './support/dates';
import { LOST_REPLY, loseNextReply } from './support/lost-reply';
import { ownerShopId, signInAs, withDb } from './support/seed';

// 부분 마감(#23 원장님 E2E 13번 흐름, S-210, SLOT-15).
// 다른 곳에서 예약이 들어온 시간을 원장님이 시간표에서 끌어 고르면, 그 시간에 걸친 판매 전 매물만 '다른 곳 예약'으로 마감하고
// 예약된 매물은 남기는지 본다. 고른 시간 밖의 매물은 그대로다. 시간대 매물을 고른 시간만 막는 것은 DB 테스트(SLOT-15)가 본다.
// 매물이 없는 시드 원장님 L(샘플 헤어 정왕, scripts/seed-data.mjs)에 테스트가 매물과 예약을 직접 넣고, 끝나면 지운다.
// 시흥시 샵이라 고객 화면에 나오지 않는다. 메뉴 "커트" 60분, 월요일 휴무, 화~토 10:00~20:00, 일 10:00~19:00.
// 날짜는 내일부터 첫 영업일(월요일이 아닌 날, firstOpenDateKey)이다. 오늘은 지난 시각의 칸이 잠겨서 돌리는 시각에 따라 끌 수 있는 칸이 달라진다.
// 샵 L은 주간 권유·튜토리얼 E2E도 쓴다. E2E는 하나씩 차례로 돌고(playwright.config.ts workers 1),
// 튜토리얼은 샵 L에 매물이 하나도 없어야 체크 목록이 3/4로 보여서, 넣은 매물·예약은 끝나면 모두 지운다
const OWNER = 'owner-l';
const OWNER_EMAIL = 'owner-l@seed.test';
// 예약된 매물의 손님. 끝나면 지우므로 누구여도 되지만, 첫 방문 안내 같은 다른 흐름과 엮이지 않게 이미 이용 이력이 있는 B로 한다
const CUSTOMER_EMAIL = 'customer-b@seed.test';
const MENU = '커트';
// 이 테스트가 넣은 주문 표시(scripts/dev-db.mjs bookingRows의 paymentPrefix). 끝나면 이것으로 찾아 지운다
const PAYMENT_PREFIX = 'e2e_partial_close_';
const RATE = 30;
const MINUTE_MS = 60 * 1000;
const HOUR_MS = 60 * MINUTE_MS;
const KST_OFFSET_MS = 9 * HOUR_MS;
// 매물은 시작 48시간 전부터 게시한다(S-204)
const PUBLISH_BEFORE_MS = 48 * HOUR_MS;

// 넣을 매물(그날 한국 시각, 커트 60분). 11:00~14:00을 끌어 고르면 앞의 셋이 걸치고 16:00은 밖이다
const SLOTS = {
  first: { at: '11:00', reserved: false },
  reserved: { at: '12:00', reserved: true },
  third: { at: '13:00', reserved: false },
  outside: { at: '16:00', reserved: false },
} as const;
type SlotKey = keyof typeof SLOTS;
// 끌어 고를 시간표 칸(30분)의 첫 칸과 끝 칸
const DRAG_FROM = '11:00~11:30';
const DRAG_TO = '13:30~14:00';
const PICKED = '11:00~14:00 (총 3시간)';

// 두 번째 테스트가 넣는 디자이너. 메뉴 이름도 같게 둬서 끝나면 이름으로 찾아 지운다
const JISU = 'E2E 부분 지수';
const JISU_RENAMED = 'E2E 부분 지수 실장';
const MINHO = 'E2E 부분 민호';

type Shop = {
  id: string;
  ownerUserId: string;
  menu: {
    id: string;
    serviceType: string;
    name: string;
    listPrice: number;
    durationMinutes: number;
  };
};

type SlotRow = { status: string; closeReason: string | null; closed: boolean };

// 원장님 화면의 폰 배치는 사이클 5단계에서 만들어서, 그 전까지 PC에서만 본다(#592 3차 폰 크기 실행에서 건너뛴다)
test.skip(
  ({ isMobile }) => isMobile,
  '원장님 화면의 폰 배치는 사이클 5단계에서 만들어서, 그 전까지 PC에서만 본다',
);

/** 이 테스트가 넣은 매물 id. 끝나면 이것으로 지운다 */
let insertedSlotIds: string[] = [];

// 넣은 예약(예약 → 주문 순서, 예약이 주문을 가리킨다)과 매물을 지운다.
// 실패해서 다시 돌 때(GitHub 검사는 한 번 더 돈다) 같은 시각 매물에 막히지 않게 하고, 튜토리얼 E2E가 샵 L을 매물 없는 샵으로 보게 한다
test.afterEach(async () => {
  const ids = insertedSlotIds;
  insertedSlotIds = [];
  await withDb(async (sql) => {
    const pattern = `${PAYMENT_PREFIX}%`;
    await sql`
      delete from reservations
      where order_id in (select id from orders where payment_id like ${pattern})`;
    await sql`delete from orders where payment_id like ${pattern}`;
    if (ids.length > 0) await sql`delete from slots where id in ${sql(ids)}`;
  });
});

test.afterEach(removeDesigners);

test('부분 마감은 시간표에서 끌어 고른 시간에 걸친 판매 전 매물만 다른 곳 예약으로 마감하고, 예약된 매물과 고른 시간 밖의 매물은 그대로 남긴다', async ({
  page,
  context,
  baseURL,
}) => {
  const shop = await readShop();
  const dateKey = firstOpenDateKey(1);
  const { ids, inserted } = await insertSlots(shop, dateKey);
  await signInAs(context, OWNER, baseURL!);

  // 1. 대시보드 [부분 마감] → 날짜를 고르면 그날 영업시간 시간표가 나온다
  await page.goto('/owner');
  await page.getByRole('link', { name: '부분 마감', exact: true }).click();
  await expect(page).toHaveURL(/\/owner\/slots\/partial-close$/);
  await expect(page.getByText('① 언제를 마감할까요?')).toBeVisible();
  await page
    .getByRole('group', { name: '날짜' })
    .getByRole('button', { name: dateLabel(dateKey), exact: true })
    .click();
  const timePicker = page.getByRole('region', { name: '마감할 시간' });
  const timetable = timePicker.getByRole('group', { name: '시간표' });
  const summary = timePicker.locator('p[aria-live="polite"]');
  await expect(summary).toHaveText('아직 고른 시간이 없어요');

  // 2. 11:00 칸부터 13:30 칸까지 끌면 11:00~14:00(6칸)이 켜진다
  await dragCells(page, cell(timetable, DRAG_FROM), cell(timetable, DRAG_TO));
  await expect(summary).toHaveText(`마감할 시간: ${PICKED}`);
  await expect(timetable.locator('button[data-cell][aria-pressed="true"]')).toHaveCount(6);

  // 3. [다음] → 확인: 걸치는 판매 전 매물 둘만 마감하고, 예약된 매물은 남는다고 알린다. 고른 시간 밖(16:00)은 없다
  await page.getByRole('button', { name: '다음', exact: true }).click();
  await expect(page.getByText('② 이렇게 마감할까요?')).toBeVisible();
  await expect(
    page.getByText(`${PICKED} · 모든 디자이너. 마감한 뒤에는 되돌릴 수 없어요.`),
  ).toBeVisible();
  const closingHeading = page.getByRole('heading', { name: /^마감할 한 시술 매물/ });
  await expect(closingHeading).toHaveText('마감할 한 시술 매물 2개');
  await expect(closingHeading.locator('..').getByRole('listitem')).toHaveText([
    '11:00~12:00 커트',
    '13:00~14:00 커트',
  ]);
  await expect(
    page.getByRole('heading', { name: /^마감할 시간대 매물|막을 시간대 매물/ }),
  ).toHaveCount(0);
  const kept = page.getByRole('region', { name: '마감되지 않고 남는 매물' });
  await expectKeptReserved(kept);
  await expect(page.getByText('16:00~17:00')).toHaveCount(0);
  // 확인만으로는 DB가 바뀌지 않는다
  expect(await slotsOf(ids), '확인 단계에서는 아직 그대로').toEqual(inserted);

  // 4. [마감하기] → 결과: 두 개를 마감했고 예약된 매물은 남는다
  await page.getByRole('button', { name: '마감하기', exact: true }).click();
  await expect(page.getByText('마감했어요', { exact: true })).toBeVisible();
  await expect(page.getByRole('status').filter({ hasText: '마감했어요.' })).toHaveText(
    '한 시술 매물 2개를 마감했어요. 손님 화면에서 그 시간이 바로 사라져요.',
  );
  // 확인 화면 그대로 마감했으면 다르게 마감했다는 안내가 없다(SLOT-24)
  await expect(page.getByRole('region', { name: '확인 화면과 다르게 마감한 매물' })).toHaveCount(0);
  await expectKeptReserved(kept);
  expect(await slotsOf(ids), '걸친 판매 전 매물만 다른 곳 예약으로 마감').toEqual({
    ...inserted,
    first: { status: 'closed', closeReason: 'other_channel', closed: true },
    third: { status: 'closed', closeReason: 'other_channel', closed: true },
  });

  // 5. [다른 시간 마감하기] → 같은 날 같은 시간을 다시 고르면 마감할 매물이 없어서 [마감하기]가 잠긴다
  await page.getByRole('button', { name: '다른 시간 마감하기', exact: true }).click();
  await expect(summary).toHaveText('아직 고른 시간이 없어요');
  await dragCells(page, cell(timetable, DRAG_FROM), cell(timetable, DRAG_TO));
  await expect(summary).toHaveText(`마감할 시간: ${PICKED}`);
  await page.getByRole('button', { name: '다음', exact: true }).click();
  await expect(
    page.getByText('고른 시간에 마감할 매물이 없어요. 시간이나 디자이너를 다시 골라 주세요.'),
  ).toBeVisible();
  await expectKeptReserved(kept);
  await expect(page.getByRole('button', { name: '마감하기', exact: true })).toBeDisabled();
  expect(await slotsOf(ids), '두 번째 확인으로는 바뀌지 않는다').toEqual({
    ...inserted,
    first: { status: 'closed', closeReason: 'other_channel', closed: true },
    third: { status: 'closed', closeReason: 'other_channel', closed: true },
  });
});

test('부분 마감에서 연결이 끊기면 고른 시간을 두고 안내하고, 마감됐는데 답만 끊겼으면 다시 눌렀을 때 마감했다고 알린다 (ERR-05)', async ({
  page,
  context,
  baseURL,
}) => {
  const shop = await readShop();
  const dateKey = firstOpenDateKey(1);
  const { ids, inserted } = await insertSlots(shop, dateKey);
  await signInAs(context, OWNER, baseURL!);
  await page.goto('/owner/slots/partial-close');
  await page
    .getByRole('group', { name: '날짜' })
    .getByRole('button', { name: dateLabel(dateKey), exact: true })
    .click();
  const timePicker = page.getByRole('region', { name: '마감할 시간' });
  const timetable = timePicker.getByRole('group', { name: '시간표' });
  await dragCells(page, cell(timetable, DRAG_FROM), cell(timetable, DRAG_TO));
  const summary = timePicker.locator('p[aria-live="polite"]');
  await expect(summary).toHaveText(`마감할 시간: ${PICKED}`);

  // 1. 연결이 끊긴 채 [다음]: 고른 시간이 남고, 다시 연결해 누르면 확인으로 간다
  const next = page.getByRole('button', { name: '다음', exact: true });
  await context.setOffline(true);
  await next.click();
  await expect(page.getByText(LOST_REPLY)).toBeVisible();
  await expect(summary).toHaveText(`마감할 시간: ${PICKED}`);
  await context.setOffline(false);
  await next.click();
  await expect(page.getByText('② 이렇게 마감할까요?')).toBeVisible();
  await expect(page.getByText(LOST_REPLY)).toHaveCount(0);

  // 2. 연결이 끊긴 채 [마감하기]: 확인이 남고 아무것도 마감되지 않는다
  const close = page.getByRole('button', { name: '마감하기', exact: true });
  await context.setOffline(true);
  await close.click();
  await expect(page.getByText(LOST_REPLY)).toBeVisible();
  await context.setOffline(false);
  expect(await slotsOf(ids)).toEqual(inserted);

  // 3. 마감됐는데 답만 끊긴 [마감하기]: 다시 누르면 '마감할 매물이 없어요'가 아니라 마감을 마친 화면이 나온다
  await loseNextReply(page, '/owner/slots/partial-close');
  await close.click();
  await expect(page.getByText(LOST_REPLY)).toBeVisible();
  await expect(close).toBeEnabled();
  const closed = {
    ...inserted,
    first: { status: 'closed', closeReason: 'other_channel', closed: true },
    third: { status: 'closed', closeReason: 'other_channel', closed: true },
  };
  expect(await slotsOf(ids)).toEqual(closed);
  await close.click();
  await expect(page.getByText('마감했어요', { exact: true })).toBeVisible();
  await expect(page.getByRole('status').filter({ hasText: '마감했어요.' })).toContainText(
    '한 시술 매물 2개를 마감했어요.',
  );
  await expectKeptReserved(page.getByRole('region', { name: '마감되지 않고 남는 매물' }));
  expect(await slotsOf(ids)).toEqual(closed);
});

test('부분 마감이 서버에 닿지 못한 사이 손님이 그 매물을 예약하면, 다시 눌러도 마감했다고 하지 않고 예약된 매물을 보여 준다 (ERR-05)', async ({
  page,
  context,
  baseURL,
}) => {
  const shop = await readShop();
  const dateKey = firstOpenDateKey(1);
  const { ids, inserted } = await insertSlots(shop, dateKey);
  await signInAs(context, OWNER, baseURL!);
  await page.goto('/owner/slots/partial-close');
  await page
    .getByRole('group', { name: '날짜' })
    .getByRole('button', { name: dateLabel(dateKey), exact: true })
    .click();
  const timetable = page
    .getByRole('region', { name: '마감할 시간' })
    .getByRole('group', { name: '시간표' });
  await dragCells(page, cell(timetable, DRAG_FROM), cell(timetable, DRAG_TO));
  await page.getByRole('button', { name: '다음', exact: true }).click();
  const close = page.getByRole('button', { name: '마감하기', exact: true });
  await expect(close).toBeEnabled();

  await context.setOffline(true);
  await close.click();
  await expect(page.getByText(LOST_REPLY)).toBeVisible();
  await context.setOffline(false);
  await reserveSlots(shop, [ids.first, ids.third]);
  await close.click();

  const kept = page.getByRole('region', { name: '마감되지 않고 남는 매물' });
  await expect(kept.getByRole('heading')).toHaveText('이 매물은 마감되지 않고 남아요 (3개)');
  await expect(page.getByText('② 이렇게 마감할까요?')).toBeVisible();
  await expect(page.getByText('마감했어요', { exact: true })).toHaveCount(0);
  await expect(close).toBeDisabled();
  const reserved = { status: 'reserved', closeReason: null, closed: false };
  expect(await slotsOf(ids)).toEqual({ ...inserted, first: reserved, third: reserved });
});

test('확인 화면을 연 사이 새 매물이 올라오고 손님이 결제를 시작하면, 결과 화면이 다르게 마감한 매물과 남긴 매물을 보여 준다 (SLOT-24, #1034 원-9)', async ({
  page,
  context,
  baseURL,
}) => {
  const shop = await readShop();
  const dateKey = firstOpenDateKey(1);
  const { ids, inserted } = await insertSlots(shop, dateKey);
  await signInAs(context, OWNER, baseURL!);
  await page.goto('/owner/slots/partial-close');
  await page
    .getByRole('group', { name: '날짜' })
    .getByRole('button', { name: dateLabel(dateKey), exact: true })
    .click();
  const timetable = page.getByRole('group', { name: '시간표' });
  await dragCells(page, cell(timetable, DRAG_FROM), cell(timetable, DRAG_TO));
  await page.getByRole('button', { name: '다음', exact: true }).click();
  const closingHeading = page.getByRole('heading', { name: /^마감할 한 시술 매물/ });
  await expect(closingHeading.locator('..').getByRole('listitem')).toHaveText([
    '11:00~12:00 커트',
    '13:00~14:00 커트',
  ]);

  // 확인 화면을 연 사이: 고른 시간 밖에 있던 16:00 매물을 13:30으로 옮겨 새로 올라온 것처럼 하고, 13:00 매물은 손님이 결제를 시작한다
  const newStart = kstAt(dateKey, '13:30');
  await withDb(async (sql) => {
    await sql`
      update slots set start_at = ${newStart},
        end_at = ${new Date(newStart.getTime() + shop.menu.durationMinutes * MINUTE_MS)},
        publish_at = ${new Date(newStart.getTime() - PUBLISH_BEFORE_MS)}
      where id = ${ids.outside}`;
    await sql`
      update slots set hold_expires_at = now() + interval '10 minutes', hold_customer_id = (
        select c.id from customers c join auth.users u on u.id = c.user_id
        where u.email = ${CUSTOMER_EMAIL})
      where id = ${ids.third}`;
  });

  await page.getByRole('button', { name: '마감하기', exact: true }).click();
  await expect(page.getByText('마감했어요', { exact: true })).toBeVisible();
  // 개수는 확인 화면과 같은 2개지만 하나는 확인 화면에 없던 매물이다
  await expect(page.getByRole('status').filter({ hasText: '마감했어요.' })).toContainText(
    '한 시술 매물 2개를 마감했어요.',
  );
  const changed = page.getByRole('region', { name: '확인 화면과 다르게 마감한 매물' });
  await expect(changed.getByRole('heading')).toHaveText(
    '확인 화면과 다르게 마감한 매물이 있어요 (1개)',
  );
  await expect(changed.getByRole('listitem')).toHaveCount(1);
  await expect(changed.getByRole('listitem')).toContainText('13:30~14:30 커트');
  const kept = page.getByRole('region', { name: '마감되지 않고 남는 매물' });
  await expect(kept.getByRole('listitem').filter({ hasText: '결제 중' }).first()).toContainText(
    '13:00~14:00 커트',
  );
  expect(await slotsOf(ids)).toEqual({
    ...inserted,
    first: { status: 'closed', closeReason: 'other_channel', closed: true },
    outside: { status: 'closed', closeReason: 'other_channel', closed: true },
  });
});

test('디자이너 한 명만 골라 둔 사이 그 이름이 바뀌면 샵 전체를 마감하지 않고, 디자이너를 다시 고르게 한다 (#1034 원-2)', async ({
  page,
  context,
  baseURL,
}) => {
  await insertDesigners();
  const dateKey = firstOpenDateKey(1);
  await signInAs(context, OWNER, baseURL!);

  // 1. 날짜를 고르고, 디자이너는 지수만 남긴다
  await page.goto('/owner/slots/partial-close');
  await page
    .getByRole('group', { name: '날짜' })
    .getByRole('button', { name: dateLabel(dateKey), exact: true })
    .click();
  const picker = page.getByRole('button', { name: /^디자이너 고르기, 지금/ });
  await picker.click();
  await page.getByRole('checkbox', { name: MINHO }).click();
  await page.keyboard.press('Escape');
  await expect(picker).toHaveAccessibleName(`디자이너 고르기, 지금 ${JISU}`);

  // 2. 매장 설정 → 디자이너에서 지수의 이름을 바꾸고, 뒤로 가기로 부분 마감에 돌아온다.
  //    떠난 화면은 고르던 값을 그대로 두고 다시 보여서, 고른 이름이 새 목록에 없다
  await page.getByRole('link', { name: '매장 설정', exact: true }).click();
  await expect(page).toHaveURL(/\/owner\/settings$/);
  await page.getByRole('link', { name: /^디자이너/ }).click();
  await expect(page).toHaveURL(/\/owner\/settings\/designers$/);
  await page
    .getByRole('listitem')
    .filter({ has: page.getByRole('button', { name: `${JISU} 순서 바꾸기` }) })
    .getByRole('button', { name: '수정' })
    .click();
  const dialog = page.getByRole('dialog', { name: '디자이너 수정' });
  await dialog.getByLabel('이름', { exact: true }).fill(JISU_RENAMED);
  await dialog.getByRole('button', { name: '저장' }).click();
  await expect(dialog).toBeHidden();
  await page.goBack();
  await expect(page).toHaveURL(/\/owner\/settings$/);
  await page.goBack();
  await expect(page).toHaveURL(/\/owner\/slots\/partial-close$/);
  await expect(picker).toHaveAccessibleName('디자이너 고르기, 지금 선택 안 함');

  // 3. 시간을 골라 [다음]을 눌러도 확인으로 넘어가지 않고, 다시 고르라고 알린다
  const timetable = page
    .getByRole('region', { name: '마감할 시간' })
    .getByRole('group', { name: '시간표' });
  await dragCells(page, cell(timetable, DRAG_FROM), cell(timetable, DRAG_TO));
  await page.getByRole('button', { name: '다음', exact: true }).click();
  const again = page.getByText(
    '고른 디자이너의 이름이 바뀌었거나 숨겨졌어요. 디자이너를 다시 골라 주세요',
  );
  await expect(again).toBeVisible();
  await expect(page.getByText('② 이렇게 마감할까요?')).toHaveCount(0);

  // 4. 바뀐 이름으로 다시 고르면 안내가 사라지고, 그 디자이너만으로 확인이 열린다
  await picker.click();
  await page.getByRole('checkbox', { name: JISU_RENAMED }).click();
  await page.keyboard.press('Escape');
  await expect(again).toHaveCount(0);
  await page.getByRole('button', { name: '다음', exact: true }).click();
  await expect(page.getByText('② 이렇게 마감할까요?')).toBeVisible();
  await expect(
    page.getByText(`${PICKED} · ${JISU_RENAMED}. 마감한 뒤에는 되돌릴 수 없어요.`),
  ).toBeVisible();
});

/** 샵 L에 디자이너 둘과 그 디자이너의 메뉴를 하나씩 넣는다. 끝나면 removeDesigners가 지운다 */
async function insertDesigners() {
  await withDb(async (sql) => {
    for (const name of [JISU, MINHO]) {
      const [designer] = await sql<{ id: string }[]>`
        insert into designers (shop_id, name, sort_order)
        values ((${ownerShopId(sql, OWNER_EMAIL)}), ${name}, 99)
        returning id`;
      await sql`
        insert into menus (shop_id, service_type, name, designer_name, designer_id, list_price, duration_minutes, sort_order)
        select shop_id, service_type, ${name}, ${name}, ${designer.id}, list_price, duration_minutes, 99
        from menus where shop_id = (${ownerShopId(sql, OWNER_EMAIL)}) and name = ${MENU}`;
    }
  });
}

/** insertDesigners가 넣은 것을 지운다. 메뉴가 디자이너를 가리키므로 메뉴부터 지운다 */
async function removeDesigners() {
  await withDb(async (sql) => {
    const names = [JISU, MINHO, JISU_RENAMED];
    const shop = () => sql`${ownerShopId(sql, OWNER_EMAIL)}`;
    await sql`delete from menus where shop_id = (${shop()}) and name in ${sql(names)}`;
    await sql`delete from designers where shop_id = (${shop()}) and name in ${sql(names)}`;
  });
}

/** 남는 매물 묶음: 12:00 예약된 매물 하나와 그 안내 */
async function expectKeptReserved(kept: Locator) {
  await expect(kept.getByRole('heading')).toHaveText('이 매물은 마감되지 않고 남아요 (1개)');
  await expect(kept.getByRole('listitem')).toHaveText([
    /^예약됨\s*12:00~13:00 커트$/,
    '예약된 매물은 예약 그대로 남아요.',
  ]);
}

/** 시드 원장님 L의 샵과 메뉴 "커트" */
async function readShop(): Promise<Shop> {
  return withDb(async (sql) => {
    const [shop] = await sql<Omit<Shop, 'menu'>[]>`
      select s.id, o.user_id as "ownerUserId"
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

/**
 * 그날 SLOTS 시각에 커트 매물을 넣는다. 예약된 매물에는 손님 B의 결제·예약을 같이 넣는다.
 * 판매 전 매물은 게시 시각(시작 48시간 전)이 지났으면 게시중, 아니면 게시예정이다
 */
async function insertSlots(
  shop: Shop,
  dateKey: string,
): Promise<{ ids: Record<SlotKey, string>; inserted: Record<SlotKey, SlotRow> }> {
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
    const byKey = <T>(value: (index: number) => T) =>
      Object.fromEntries(keys.map((key, index) => [key, value(index)])) as Record<SlotKey, T>;
    return {
      ids: byKey((index) => rows[index].id),
      inserted: byKey((index) => ({
        status: rows[index].status,
        closeReason: null,
        closed: false,
      })),
    };
  });
}

/** 이 테스트가 넣은 매물을 손님 B가 예약한 것으로 바꾼다. 예약과 주문은 끝나면 결제 표시로 찾아 지운다 */
async function reserveSlots(shop: Shop, slotIds: string[]) {
  await withDb(async (sql) => {
    const [customer] = await sql<{ id: string }[]>`
      select c.id from customers c
      join auth.users u on u.id = c.user_id
      where u.email = ${CUSTOMER_EMAIL}`;
    const slots = await sql`
      update slots set status = 'reserved' where id in ${sql(slotIds)} returning *`;
    expect(slots, '예약으로 바꾼 매물').toHaveLength(slotIds.length);
    await insertBookings(
      sql,
      slots.map((slot) =>
        bookingRows({
          slot,
          customerId: customer.id,
          recordedBy: shop.ownerUserId,
          now: new Date(),
          paymentPrefix: PAYMENT_PREFIX,
          policyVersion: 'e2e',
        }),
      ),
    );
  });
}

/** 넣은 매물의 지금 상태 */
async function slotsOf(ids: Record<SlotKey, string>): Promise<Record<SlotKey, SlotRow>> {
  const rows = await withDb(
    (sql) => sql<{ id: string; status: string; closeReason: string | null; closed: boolean }[]>`
      select id, status, close_reason as "closeReason", closed_at is not null as closed
      from slots where id in ${sql(Object.values(ids))}`,
  );
  return Object.fromEntries(
    (Object.keys(ids) as SlotKey[]).map((key) => {
      const row = rows.find((item) => item.id === ids[key]);
      expect(row, `넣은 매물 ${SLOTS[key].at}`).toBeDefined();
      return [key, { status: row!.status, closeReason: row!.closeReason, closed: row!.closed }];
    }),
  ) as Record<SlotKey, SlotRow>;
}

/** 시간표 한 칸(이름은 "11:00~11:30" 모양, window-cells.ts rangeLabel) */
function cell(timetable: Locator, label: string) {
  return timetable.getByRole('button', { name: label, exact: true });
}

/** 원장님이 하듯 마우스로 첫 칸을 누른 채 끝 칸까지 끌었다 놓는다(window-timetable.tsx 포인터 끌기) */
async function dragCells(page: Page, from: Locator, to: Locator) {
  // 마우스는 화면에 보이는 곳만 누를 수 있어서 두 칸을 화면 안으로 올린다(이미 보이면 움직이지 않는다)
  await to.scrollIntoViewIfNeeded();
  await from.scrollIntoViewIfNeeded();
  const a = await from.boundingBox();
  const b = await to.boundingBox();
  if (!a || !b) throw new Error('시간표 칸이 화면에 없어요');
  await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2);
  await page.mouse.down();
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 8 });
  await page.mouse.up();
}

/** 그 한국 날짜·시각('HH:MM')의 Date */
function kstAt(dateKey: string, time: string): Date {
  return new Date(new Date(`${dateKey}T${time}:00Z`).getTime() - KST_OFFSET_MS);
}
