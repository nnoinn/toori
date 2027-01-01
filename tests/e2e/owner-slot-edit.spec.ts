import { type BrowserContext, expect, type Page, test } from '@playwright/test';

import { tutorialMemoryKey } from '@/app/owner/(console)/tutorial/tutorial-memory';
import { formatKst } from '@/lib/time';

import { bookingRows, insertBookings } from '../../scripts/dev-db.mjs';
import { firstOpenDateKey, shortDate } from './support/dates';
import { ownerShopId, signInAs, withDb } from './support/seed';

// 매물 수정(#23 원장님 E2E 17번 흐름, S-206·S-205, SLOT-06·SLOT-08).
// 판매 전 매물은 대시보드 줄의 [수정]이나 주소로 수정 화면을 열어 고칠 수 있다(예약 현황에는 예약만 있다, 12/21 회의). 열 때 서버가 메뉴·시각을 확인해서 문제없으면
// ③ 할인율부터 연다(#23 B2). 할인율을 바꾸면 할인가를 다시 계산하고 상태는 그대로다. 게시예정 매물의 시각을 옮기면
// 게시 시각을 새 시작 48시간 전으로 다시 정한다(SLOT-08). 예약됨·고객이 결제 중인 매물은 수정 화면이 이유만 보여준다(SLOT-06).
// 수정 화면 옆 손님 카드 미리보기(#839 ①, SLOT-16)는 지금 값으로 열리고, 할인율을 바꾸면 저장하기 전에 바뀐다.
// 두 사람이 같은 매물의 수정 화면을 같이 열면 늦게 저장한 쪽은 저장되지 않는다(SLOT-19). 같은 계정의 창 두 개로 본다.
// 수정 화면이나 마감 창을 연 사이 손님이 결제를 시작하거나 예약하면 막고 까닭을 보여 준다(SLOT-28, #1034 106번).
// 매물이 없는 시드 원장님 L(샘플 헤어 정왕, scripts/seed-data.mjs)에 테스트가 매물과 예약을 직접 넣고, 끝나면 지운다.
// 시흥시 샵이라 고객 화면에 나오지 않는다. 메뉴 "커트" 60분, 월요일 휴무, 화~토 10:00~20:00, 일 10:00~19:00.
// 샵 L은 주간 권유·튜토리얼 E2E도 쓴다. E2E는 하나씩 차례로 돌고(playwright.config.ts workers 1),
// 튜토리얼은 샵 L에 매물이 하나도 없어야 체크 목록이 3/4로 보여서, 넣은 매물·예약은 끝나면 모두 지운다
const OWNER = 'owner-l';
const OWNER_EMAIL = 'owner-l@seed.test';
// 예약된 매물의 손님과 결제 중인 손님. 끝나면 지우므로 누구여도 되지만, 첫 방문 안내 같은 다른 흐름과 엮이지 않게
// 이미 이용 이력이 있는 B로 한다
const CUSTOMER_EMAIL = 'customer-b@seed.test';
const MENU = '커트';
// 샵 L 이름(scripts/seed-data.mjs). 손님 카드 미리보기에 보인다
const SHOP_NAME = '샘플 헤어 정왕';
// 이 테스트가 넣은 주문 표시(scripts/dev-db.mjs bookingRows의 paymentPrefix). 끝나면 이것으로 찾아 지운다
const PAYMENT_PREFIX = 'e2e_slot_edit_';
const RATE = 30;
const NEW_RATE = 40;
const MINUTE_MS = 60 * 1000;
const HOUR_MS = 60 * MINUTE_MS;
const KST_OFFSET_MS = 9 * HOUR_MS;
// 매물은 시작 48시간 전부터 게시한다(S-204)
const PUBLISH_BEFORE_MS = 48 * HOUR_MS;
// 결제 중(홀딩)으로 둘 시간. 테스트가 끝나기 전에 풀리지 않을 만큼 길게 둔다(실제 홀딩은 10분, C-404)
const HOLD_MS = 10 * MINUTE_MS;

// 넣을 매물(한국 시각, 커트 60분).
// near: 내일부터 첫 영업일(대개 48시간 안이라 게시중, 돌리는 시각에 따라 게시예정)
// far: 4일 뒤부터 첫 영업일(48시간보다 멀어서 게시예정). 시각을 15:00으로 옮긴다
const SLOTS = {
  near: { day: 1, at: '11:00', kind: 'open' },
  far: { day: 4, at: '11:00', kind: 'open' },
  reserved: { day: 1, at: '13:00', kind: 'reserved' },
  held: { day: 1, at: '15:00', kind: 'held' },
} as const;
type SlotKey = keyof typeof SLOTS;
const FAR_NEW_AT = '15:00';
const ON_HOLD_MESSAGE =
  '고객이 결제 중이라 지금은 고치거나 마감할 수 없어요. 잠시 뒤에 다시 해 주세요';
const RESERVED_MESSAGE = '이미 예약된 매물이라 고치거나 마감할 수 없어요';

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

type Sql = Parameters<Parameters<typeof withDb>[0]>[0];

type SlotRow = {
  status: string;
  discountRate: number;
  salePrice: number;
  startAt: Date;
  endAt: Date;
  publishAt: Date;
};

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

test('판매 전 매물은 수정 화면에서 할인율과 시각을 고치고, 게시예정 매물을 옮기면 게시 시각을 새 시작 48시간 전으로 다시 정한다. 예약됨·결제 중인 매물은 고칠 수 없다', async ({
  page,
  context,
  baseURL,
}) => {
  const shop = await readShop();
  const dates = { 1: firstOpenDateKey(1), 4: firstOpenDateKey(4) };
  const { ids, inserted } = await insertSlots(shop, dates);
  expect(inserted.far.status, '4일 뒤 매물은 게시예정').toBe('scheduled');

  await hideTours(context, shop);
  await signInAs(context, OWNER, baseURL!);

  // 예약 현황(그날 하루 보기)에는 예약된 13시만 있고, 같은 날 판매 전(11시)·결제 중(15시) 매물은 없다(12/21 회의)
  await page.goto(`/owner/schedule?view=day&date=${dates[1]}`);
  const bookings = page.getByRole('region', { name: shortDate(dates[1]) }).getByRole('link');
  await expect(bookings).toHaveCount(1);
  await expect(bookings).toHaveAccessibleName(
    new RegExp(`^13:00~14:00, ${MENU}, 예약자 [^,]+, 예약 예정, `),
  );

  // 1. 대시보드 [예정]에서 판매 전 매물 줄의 [수정]을 누르면 매물 수정으로 간다.
  //    열 때 서버가 메뉴·시각을 확인해서 ③ 할인율부터 열고, 지금 할인율이 골라져 있다(#23 B2)
  await page.goto('/owner');
  await page.getByRole('tab', { name: /^예정 \d+$/ }).click();
  //    줄은 매물 번호로 찾는다. 시각으로 찾으면 4일 뒤 매물의 게시 시각(48시간 전)이 이 매물의 시작과 같은 날(일요일)에 둘이 걸린다
  const editLink = page.locator(`a[href="/owner/slots/${ids.near}/edit"]`);
  await expect(page.getByRole('listitem').filter({ has: editLink })).toContainText(
    `${shortDate(dates[1])} 11:00`,
  );
  await editLink.click();
  await expect(page).toHaveURL(new RegExp(`/owner/slots/${ids.near}/edit$`));
  await expect(page.getByText('③ 얼마나 할인할까요?')).toBeVisible();
  const rates = page.getByRole('radiogroup', { name: '할인율' });
  await expect(rates.getByRole('radio', { name: `${RATE}%` })).toBeChecked();
  // 옆의 손님 카드 미리보기(#839 ①)는 손님 목록과 같은 카드에 지금 값(샵·메뉴·30% 할인가)을 넣어 보여 준다
  const preview = page.getByRole('region', { name: '손님에게 이렇게 보여요' });
  await expect(preview).toContainText(SHOP_NAME);
  await expect(preview).toContainText(MENU);
  await expect(preview).toContainText(`${RATE}%${won(salePriceOf(shop.menu.listPrice, RATE))}`);

  // 2. 할인율을 40%로 바꾸면 저장하기 전에 미리보기가 바뀐다. [저장하기] → 고친 매물: 할인가는 정가 × (1 − 40%),
  //    상태·시각·게시 시각은 그대로
  await rates.getByRole('radio', { name: `${NEW_RATE}%` }).click();
  await expect(preview).toContainText(
    `${NEW_RATE}%${won(salePriceOf(shop.menu.listPrice, NEW_RATE))}`,
  );
  await page.getByRole('button', { name: '저장하기', exact: true }).click();
  await expect(page.getByText('매물을 고쳤어요')).toBeVisible();
  expect(await slotOf(ids.near), '할인율만 바뀐다').toEqual({
    ...inserted.near,
    discountRate: NEW_RATE,
    // 할인가는 정가 × (1 − 할인율)을 그대로(원 미만 버림, S-203)
    salePrice: salePriceOf(shop.menu.listPrice, NEW_RATE),
  });

  // 3. 게시예정 매물: ③에서 [이전] → ② 다른 시각(15:00) → [다음] → ③ → [저장하기]
  //    → 게시 시각을 새 시작 48시간 전으로 다시 정하고 게시예정 그대로(SLOT-08)
  await page.goto(`/owner/slots/${ids.far}/edit`);
  await expect(page.getByText('③ 얼마나 할인할까요?')).toBeVisible();
  await page.getByRole('button', { name: '이전', exact: true }).click();
  await expect(page.getByText('② 언제 시작할까요?')).toBeVisible();
  await startTimes(page).getByRole('button', { name: FAR_NEW_AT, exact: true }).click();
  await page.getByRole('button', { name: '다음', exact: true }).click();
  await expect(page.getByText('③ 얼마나 할인할까요?')).toBeVisible();
  await expect(rates.getByRole('radio', { name: `${RATE}%` })).toBeChecked();
  await page.getByRole('button', { name: '저장하기', exact: true }).click();
  await expect(page.getByText('매물을 고쳤어요')).toBeVisible();
  await expect(page.getByText(/^게시예정 상태로 저장했어요\./)).toBeVisible();
  const newStart = kstAt(dates[4], FAR_NEW_AT);
  expect(await slotOf(ids.far), '시각을 옮기면 게시 시각도 다시 정한다').toEqual({
    ...inserted.far,
    startAt: newStart,
    endAt: new Date(newStart.getTime() + shop.menu.durationMinutes * MINUTE_MS),
    publishAt: new Date(newStart.getTime() - PUBLISH_BEFORE_MS),
  });

  // 4. 예약된 매물과 고객이 결제 중인 매물은 수정 화면이 고칠 수 없는 이유만 보여주고, 매물은 그대로다(SLOT-06)
  await expectCannotEdit(page, ids.reserved, RESERVED_MESSAGE);
  await expectCannotEdit(page, ids.held, ON_HOLD_MESSAGE);
  expect(await slotOf(ids.reserved), '예약된 매물은 그대로').toEqual(inserted.reserved);
  expect(await slotOf(ids.held), '결제 중인 매물은 그대로').toEqual(inserted.held);
});

test('두 창에서 같은 매물을 고치면 늦게 저장한 쪽은 저장되지 않고, [새로 보기]를 누르면 먼저 바꾼 값으로 다시 열린다', async ({
  page,
  context,
  baseURL,
}) => {
  const shop = await readShop();
  const dates = { 1: firstOpenDateKey(1), 4: firstOpenDateKey(4) };
  const { ids, inserted } = await insertSlots(shop, dates);
  await hideTours(context, shop);
  await signInAs(context, OWNER, baseURL!);
  const other = await context.newPage();

  // 두 창에서 같은 매물의 수정 화면을 모두 연 뒤에 차례로 저장한다
  for (const opened of [page, other]) {
    await opened.goto(`/owner/slots/${ids.far}/edit`);
    await expect(opened.getByText('③ 얼마나 할인할까요?')).toBeVisible();
  }

  // 1. 한쪽은 시각을 15:00으로 옮겨 저장한다
  await page.getByRole('button', { name: '이전', exact: true }).click();
  await startTimes(page).getByRole('button', { name: FAR_NEW_AT, exact: true }).click();
  await page.getByRole('button', { name: '다음', exact: true }).click();
  await page.getByRole('button', { name: '저장하기', exact: true }).click();
  await expect(page.getByText('매물을 고쳤어요')).toBeVisible();
  const newStart = kstAt(dates[4], FAR_NEW_AT);
  const moved = {
    ...inserted.far,
    startAt: newStart,
    endAt: new Date(newStart.getTime() + shop.menu.durationMinutes * MINUTE_MS),
    publishAt: new Date(newStart.getTime() - PUBLISH_BEFORE_MS),
  };
  expect(await slotOf(ids.far)).toEqual(moved);

  // 2. 다른 쪽이 할인율만 40%로 바꿔 저장하면 막히고, 먼저 옮긴 시각과 할인율은 그대로다
  const rate = (value: number) =>
    other
      .getByRole('radiogroup', { name: '할인율' })
      .getByRole('radio', { name: `${value}%`, exact: true });
  await rate(NEW_RATE).click();
  await other.getByRole('button', { name: '저장하기', exact: true }).click();
  const blocked = other.getByText('그사이 다른 사람이 바꿨어요. 새로 보고 다시 해 주세요');
  await expect(blocked).toBeVisible();
  expect(await slotOf(ids.far), '늦은 쪽은 저장되지 않는다').toEqual(moved);

  // 3. [새로 보기]를 누르면 지금 값(15:00, 30%)으로 다시 열리고, 거기서 고치면 저장된다
  await other.getByRole('button', { name: '새로 보기', exact: true }).click();
  await expect(other.getByText(`${formatKst(newStart)} ~`)).toBeVisible();
  await expect(rate(RATE)).toBeChecked();
  await expect(blocked).toBeHidden();
  await rate(NEW_RATE).click();
  await other.getByRole('button', { name: '저장하기', exact: true }).click();
  await expect(other.getByText('매물을 고쳤어요')).toBeVisible();
  expect(await slotOf(ids.far), '먼저 옮긴 시각은 그대로, 할인율만 바뀐다').toEqual({
    ...moved,
    discountRate: NEW_RATE,
    salePrice: salePriceOf(shop.menu.listPrice, NEW_RATE),
  });
});

test('수정 화면을 연 사이 손님이 결제를 시작하면 고른 값이 남아 나중에 저장되고, 예약되거나 같은 시간 예약으로 마감되면 입력 칸 대신 까닭이 보인다', async ({
  page,
  context,
  baseURL,
}) => {
  const shop = await readShop();
  const dates = { 1: firstOpenDateKey(1), 4: firstOpenDateKey(4) };
  const { ids, inserted } = await insertSlots(shop, dates);
  await hideTours(context, shop);
  await signInAs(context, OWNER, baseURL!);
  const newRate = page
    .getByRole('radiogroup', { name: '할인율' })
    .getByRole('radio', { name: `${NEW_RATE}%`, exact: true });
  const save = page.getByRole('button', { name: '저장하기', exact: true });
  const openEdit = async (slotId: string) => {
    await page.goto(`/owner/slots/${slotId}/edit`);
    await expect(page.getByText('③ 얼마나 할인할까요?')).toBeVisible();
  };

  // 1. 결제 중: 막히지만 고른 40%가 남는다. 손님이 결제하지 않고 나가면 그대로 저장된다
  await openEdit(ids.near);
  await newRate.click();
  await startPaying(ids.near);
  await save.click();
  await expect(page.getByText(ON_HOLD_MESSAGE, { exact: true })).toBeVisible();
  await expect(newRate).toBeChecked();
  expect(await slotOf(ids.near), '결제 중에는 저장되지 않는다').toEqual(inserted.near);
  await stopPaying(ids.near);
  await save.click();
  await expect(page.getByText('매물을 고쳤어요')).toBeVisible();
  expect(await slotOf(ids.near)).toMatchObject({ discountRate: NEW_RATE });

  // 2. 예약됨: [저장하기]를 누르면 입력 칸 대신 까닭과 [대시보드로]만 남는다
  await openEdit(ids.far);
  await newRate.click();
  await bookSlot(shop, ids.far);
  await save.click();
  await expectOnlyReason(page, RESERVED_MESSAGE);
  expect(await slotOf(ids.far), '예약된 매물은 그대로').toEqual({
    ...inserted.far,
    status: 'reserved',
  });

  // 3. 같은 시간의 다른 매물이 예약돼 저절로 마감됨: ② 시간의 [다음]에서도 바로 까닭이 보인다
  await openEdit(ids.near);
  await page.getByRole('button', { name: '이전', exact: true }).click();
  await closeBySameTime(ids.near);
  await page.getByRole('button', { name: '다음', exact: true }).click();
  await expectOnlyReason(page, '같은 시간에 예약이 들어와 자동으로 마감된 매물이에요');
});

test('마감 창을 연 사이 손님이 결제를 시작하거나 예약하면 마감되지 않고, 창을 닫으면 대시보드에도 결제 중·예약됨으로 보인다', async ({
  page,
  context,
  baseURL,
}) => {
  const shop = await readShop();
  const dates = { 1: firstOpenDateKey(1), 4: firstOpenDateKey(4) };
  const { ids, inserted } = await insertSlots(shop, dates);
  await hideTours(context, shop);
  await signInAs(context, OWNER, baseURL!);
  await page.goto('/owner');
  await page.getByRole('tab', { name: /^예정 \d+$/ }).click();
  const dialog = page.getByRole('dialog', { name: '매물을 마감할까요?' });

  for (const { key, happen, message, shown } of [
    {
      key: 'near',
      happen: () => startPaying(ids.near),
      message: ON_HOLD_MESSAGE,
      shown: '다른 고객이 결제 중',
    },
    {
      key: 'far',
      happen: () => bookSlot(shop, ids.far),
      message: RESERVED_MESSAGE,
      shown: '예약됨',
    },
  ] as const) {
    // 예약되면 [수정]이 없어져서, 줄은 시작 시각으로 찾는다. 게시 시각은 뒤에 "게시"가 붙어서 걸리지 않는다
    const row = page.getByRole('listitem').filter({
      has: page.getByText(formatKst(inserted[key].startAt), { exact: true }),
    });
    await expect(row).toHaveCount(1);
    await expect(row.getByText(shown, { exact: true })).toHaveCount(0);
    await row.getByRole('button', { name: '마감', exact: true }).click();
    await dialog.getByText('다른 곳 예약', { exact: true }).click();
    await happen();
    await dialog.getByRole('button', { name: '마감하기', exact: true }).click();
    await expect(dialog.getByRole('alert')).toHaveText(message);
    await dialog.getByRole('button', { name: '취소', exact: true }).click();
    await expect(dialog).toBeHidden();
    await expect(row.getByText(shown, { exact: true })).toBeVisible();
  }
  expect((await slotOf(ids.near)).status, '결제 중인 매물은 마감되지 않는다').toBe(
    inserted.near.status,
  );
  expect((await slotOf(ids.far)).status, '예약된 매물은 마감되지 않는다').toBe('reserved');
});

/** 원장님 화면별 말풍선(S-412)은 이 브라우저에서 이미 본 것으로 둔다. 말풍선이 수정 화면을 가리지 않게 한다 */
async function hideTours(context: BrowserContext, shop: Shop) {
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
}

/** 수정 주소를 열면 이유와 [대시보드로]만 보이고, 할인율·저장은 없다 */
async function expectCannotEdit(page: Page, slotId: string, message: string) {
  await page.goto(`/owner/slots/${slotId}/edit`);
  await expectOnlyReason(page, message);
}

/** 수정 화면에 까닭과 [대시보드로]만 있고 입력 칸은 없다 */
async function expectOnlyReason(page: Page, message: string) {
  await expect(page.getByText(message, { exact: true })).toBeVisible();
  await expect(page.getByRole('link', { name: '대시보드로' })).toBeVisible();
  await expect(page.getByRole('radiogroup', { name: '할인율' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: '저장하기', exact: true })).toHaveCount(0);
}

function startTimes(page: Page) {
  return page.getByRole('region', { name: '시작 시각' });
}

/** 시드 원장님 L의 샵과 메뉴 "커트" */
/** 할인가: 정가 × (1 − 할인율)을 그대로(원 미만 버림, S-203) */
function salePriceOf(listPrice: number, rate: number): number {
  return Math.floor((listPrice * (100 - rate)) / 100);
}

/** 화면의 금액 모양. 예: 17,500원 */
function won(amount: number): string {
  return `${amount.toLocaleString('ko-KR')}원`;
}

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
 * SLOTS 날짜·시각에 커트 매물을 넣는다. 예약된 매물에는 손님 B의 결제·예약을, 결제 중인 매물에는 손님 B의 홀딩(10분)을 같이 넣는다.
 * 판매 전 매물은 게시 시각(시작 48시간 전)이 지났으면 게시중, 아니면 게시예정이다
 */
async function insertSlots(
  shop: Shop,
  dates: Record<1 | 4, string>,
): Promise<{ ids: Record<SlotKey, string>; inserted: Record<SlotKey, SlotRow> }> {
  const now = Date.now();
  return withDb(async (sql) => {
    const holder = await customerId(sql);
    const keys = Object.keys(SLOTS) as SlotKey[];
    const rows = keys.map((key) => {
      const { day, at, kind } = SLOTS[key];
      const startAt = kstAt(dates[day], at);
      const publishAt = new Date(startAt.getTime() - PUBLISH_BEFORE_MS);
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
        publish_at: publishAt,
        status:
          kind === 'reserved' ? 'reserved' : publishAt.getTime() <= now ? 'published' : 'scheduled',
        hold_customer_id: kind === 'held' ? holder : null,
        hold_expires_at: kind === 'held' ? new Date(now + HOLD_MS) : null,
        created_by: shop.ownerUserId,
      };
    });
    insertedSlotIds = rows.map((row) => row.id);
    await sql`insert into slots ${sql(rows)}`;
    await insertBookings(
      sql,
      rows
        .filter((_, index) => SLOTS[keys[index]].kind === 'reserved')
        .map((slot) =>
          bookingRows({
            slot,
            customerId: holder,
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
        discountRate: rows[index].discount_rate,
        salePrice: rows[index].sale_price,
        startAt: rows[index].start_at,
        endAt: rows[index].end_at,
        publishAt: rows[index].publish_at,
      })),
    };
  });
}

/** 시드 고객 B의 고객 번호 */
async function customerId(sql: Sql): Promise<string> {
  const [customer] = await sql<{ id: string }[]>`
    select c.id from customers c
    join auth.users u on u.id = c.user_id
    where u.email = ${CUSTOMER_EMAIL}`;
  expect(customer, '시드 고객 B').toBeDefined();
  return customer.id;
}

/** 손님 B가 그 매물의 [예약하기]를 눌러 결제 중이 된다 */
async function startPaying(slotId: string) {
  await withDb(
    async (sql) => sql`
      update slots set hold_customer_id = ${await customerId(sql)},
        hold_expires_at = ${new Date(Date.now() + HOLD_MS)}
      where id = ${slotId}`,
  );
}

/** 손님이 결제하지 않고 나간다 */
async function stopPaying(slotId: string) {
  await withDb(
    (sql) => sql`
      update slots set hold_customer_id = null, hold_expires_at = null where id = ${slotId}`,
  );
}

/** 손님 B가 결제를 마쳐 예약된다 */
async function bookSlot(shop: Shop, slotId: string) {
  await withDb(async (sql) => {
    const [slot] = await sql`
      update slots set status = 'reserved' where id = ${slotId}
      returning id, status, sale_price, start_at, end_at`;
    await insertBookings(sql, [
      bookingRows({
        slot,
        customerId: await customerId(sql),
        recordedBy: shop.ownerUserId,
        now: new Date(),
        paymentPrefix: PAYMENT_PREFIX,
        policyVersion: 'e2e',
      }),
    ]);
  });
}

/** 같은 시간의 다른 매물이 예약돼 저절로 마감된다(S-110) */
async function closeBySameTime(slotId: string) {
  await withDb(
    (sql) => sql`
      update slots set status = 'closed', close_reason = 'same_time_booked', closed_at = now()
      where id = ${slotId}`,
  );
}

/** 넣은 매물의 지금 값 */
async function slotOf(id: string): Promise<SlotRow> {
  const [row] = await withDb(
    (sql) => sql<SlotRow[]>`
      select status, discount_rate as "discountRate", sale_price as "salePrice",
        start_at as "startAt", end_at as "endAt", publish_at as "publishAt"
      from slots where id = ${id}`,
  );
  expect(row, '넣은 매물').toBeDefined();
  return row;
}

/** 그 한국 날짜·시각('HH:MM')의 Date */
function kstAt(dateKey: string, time: string): Date {
  return new Date(new Date(`${dateKey}T${time}:00Z`).getTime() - KST_OFFSET_MS);
}
