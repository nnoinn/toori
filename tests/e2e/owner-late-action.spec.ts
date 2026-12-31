import { type BrowserContext, expect, type Locator, type Page, test } from '@playwright/test';

import { shortDate } from './support/dates';
import { insertOwnSlots, ownerShopId, removeOwnSlots, signInAs, withDb } from './support/seed';

// 두 사람(원장님과 매니저 등)이 같은 매물·예약을 같이 열고, 한쪽이 처리한 뒤 다른 쪽이 누른 경우 (#1034 94번, SLOT-26).
// 늦은 쪽은 아무것도 바꾸지 않고 이미 처리됐다는 안내를 보고, 창을 닫으면 뒤의 화면도 지금 상태다.
// 같은 계정의 창 두 개로 본다. 누르는 화면과 서버 함수가 같다.
// 다른 테스트가 보는 것: 매물 수정(owner-slot-edit), 할인율(owner-window-rates), 메뉴(owner-menu-order), 등록(owner-slot-reply-lost),
// 원장님 사정 취소(owner-fault-cancel '취소 창을 연 사이').
// 매물·시간대는 DB로 넣고 끝나면 지운다. 예약은 원장님 A의 시드 예약(시작이 지난 것 하나, 시작 전인 것 하나)을 쓰고 되돌린다
const OWNER = 'owner-a';
const OWNER_EMAIL = 'owner-a@seed.test';
const SLOT = 'E2E 늦은 마감';
const HOUR_MS = 60 * 60 * 1000;
/** 시간대: 열하루 뒤 새벽 6~9시(영업시간 밖이라 시드 매물과 다른 테스트에 겹치지 않는다) */
const FROM = '06:00';
const DATE_KEY = new Date(Date.now() + 9 * HOUR_MS + 11 * 24 * HOUR_MS).toISOString().slice(0, 10);

test.skip(
  ({ isMobile }) => isMobile,
  '원장님 화면의 폰 배치는 사이클 5단계에서 만들어서, 그 전까지 PC에서만 본다',
);

let windowId: string | null = null;
let visitedId: string | null = null;
let requestedId: string | null = null;

test.beforeEach(() => removeOwnSlots([SLOT]));

test.afterEach(async () => {
  await removeOwnSlots([SLOT]);
  const [window, visited, requested] = [windowId, visitedId, requestedId];
  windowId = null;
  visitedId = null;
  requestedId = null;
  await withDb(async (sql) => {
    if (window) {
      await sql`delete from slot_window_menus where window_id = ${window}`;
      await sql`delete from slot_windows where id = ${window}`;
    }
    if (visited) {
      const [{ slotId }] = await sql<{ slotId: string }[]>`
        update reservations
        set status = 'confirmed', visit_result = null, visit_recorded_at = null, visit_recorded_by = null
        where id = ${visited}
        returning slot_id as "slotId"`;
      await sql`update slots set status = 'reserved' where id = ${slotId}`;
    }
    if (requested) {
      await sql`
        delete from notifications
        where event = 'reservation.agreed_cancel_requested'
          and dedupe_key in (
            select 'reservation.agreed_cancel_requested:customer:' || id
            from agreed_cancel_requests where reservation_id = ${requested}
          )`;
      await sql`delete from agreed_cancel_requests where reservation_id = ${requested}`;
    }
  });
});

test('먼저 마감한 매물을 늦게 마감하면 먼저 고른 사유가 남고, 창을 닫으면 대시보드에도 마감으로 보인다', async ({
  page,
  context,
  baseURL,
}) => {
  const [slotId] = await insertOwnSlots(OWNER_EMAIL, [{ name: SLOT, hoursLeft: 30 }]);
  const other = await twoTabs(context, baseURL!);
  const row = (tab: Page) => tab.getByRole('listitem').filter({ hasText: SLOT });
  const openDialog = async (tab: Page) => {
    await openUpcoming(tab);
    await row(tab).getByRole('button', { name: '마감', exact: true }).click();
    return tab.getByRole('dialog', { name: '매물을 마감할까요?' });
  };
  // 두 창을 모두 연 뒤에 차례로 누른다
  const mine = await openDialog(page);
  const theirs = await openDialog(other);
  await mine.getByText('잘못 올림', { exact: true }).click();
  await theirs.getByText('다른 곳 예약', { exact: true }).click();

  await mine.getByRole('button', { name: '마감하기', exact: true }).click();
  await expect(mine).toBeHidden();
  const closed = await closeStateOf(slotId);
  expect(closed).toMatchObject({ status: 'closed', reason: 'mistake' });

  await theirs.getByRole('button', { name: '마감하기', exact: true }).click();
  await expect(theirs.getByRole('alert')).toHaveText('이미 마감된 매물이에요');
  await theirs.getByRole('button', { name: '취소', exact: true }).click();
  await expect(theirs).toBeHidden();
  await expect(closedBadge(row(other))).toBeVisible();
  await expect(row(other).getByRole('button', { name: '마감', exact: true })).toHaveCount(0);
  expect(await closeStateOf(slotId), '늦은 쪽은 사유와 시각을 바꾸지 않는다').toEqual(closed);
});

test('먼저 마감한 시간대를 늦게 마감하거나 할인율을 고치면 안내가 나오고, 창을 닫으면 대시보드에도 마감으로 보인다', async ({
  page,
  context,
  baseURL,
}) => {
  windowId = await insertWindow();
  const other = await twoTabs(context, baseURL!);
  const third = await context.newPage();
  const row = (tab: Page) =>
    tab
      .getByRole('listitem')
      .filter({ hasText: '시간대 매물' })
      .filter({ hasText: `${shortDate(DATE_KEY)} ${FROM}` });
  const openDialog = async (tab: Page, button: '마감' | '수정', title: string) => {
    await openUpcoming(tab);
    await row(tab).getByRole('button', { name: button, exact: true }).click();
    return tab.getByRole('dialog', { name: title });
  };
  const mine = await openDialog(page, '마감', '시간대를 마감할까요?');
  const theirs = await openDialog(other, '마감', '시간대를 마감할까요?');
  const rates = await openDialog(third, '수정', '시간대 매물 할인율 수정');
  await mine.getByText('잘못 올림', { exact: true }).click();
  await theirs.getByText('다른 곳 예약', { exact: true }).click();
  await rates.getByRole('radio', { name: '50%', exact: true }).click();

  await mine.getByRole('button', { name: '마감하기', exact: true }).click();
  await expect(mine).toBeHidden();
  const saved = await windowStateOf(windowId);
  expect(saved).toMatchObject({ status: 'closed', reason: 'mistake', rate: 20 });

  await theirs.getByRole('button', { name: '마감하기', exact: true }).click();
  await expect(theirs.getByRole('alert')).toHaveText('이미 마감한 시간대예요');
  await rates.getByRole('button', { name: '저장', exact: true }).click();
  await expect(rates.getByRole('alert')).toHaveText(
    '이미 마감했거나 시간이 지난 시간대 매물이라 고칠 수 없어요',
  );
  for (const [tab, dialog] of [
    [other, theirs],
    [third, rates],
  ] as const) {
    await dialog.getByRole('button', { name: '취소', exact: true }).click();
    await expect(dialog).toBeHidden();
    await expect(closedBadge(row(tab))).toBeVisible();
    await expect(row(tab).getByRole('button', { name: /^(마감|수정)$/ })).toHaveCount(0);
  }
  expect(await windowStateOf(windowId), '늦은 쪽은 아무것도 바꾸지 않는다').toEqual(saved);
});

test('먼저 방문 완료로 처리한 예약을 늦게 노쇼로 처리하면 방문 완료가 남고, 예약 상세도 방문 완료로 바뀐다', async ({
  page,
  context,
  baseURL,
}) => {
  const id = await seedReservation('started');
  visitedId = id;
  const other = await twoTabs(context, baseURL!);
  const openDialog = async (tab: Page, button: '방문 완료' | '노쇼') => {
    await tab.goto(`/owner/reservations/${id}`);
    await tab.getByRole('button', { name: button, exact: true }).click();
    return tab.getByRole('dialog', { name: `${button}로 처리할까요?` });
  };
  const mine = await openDialog(page, '방문 완료');
  const theirs = await openDialog(other, '노쇼');

  await mine.getByRole('button', { name: '방문 완료로 처리', exact: true }).click();
  await expect(mine).toBeHidden();
  const recorded = await visitOf(id);
  expect(recorded).toMatchObject({ result: 'visited' });

  await theirs.getByRole('button', { name: '노쇼로 처리', exact: true }).click();
  await expect(theirs.getByRole('alert')).toHaveText('이미 처리한 예약이에요');
  // 뒤의 화면을 새로 읽어서 더는 누를 수 없다
  await expect(theirs.getByRole('button', { name: '노쇼로 처리', exact: true })).toBeDisabled();
  // 창 오른쪽 위 X도 이름이 "닫기"다(내용 뒤에 붙는다). 먼저 나오는 창 아래 [닫기]를 누른다
  await theirs.getByRole('button', { name: '닫기', exact: true }).first().click();
  await expect(theirs).toBeHidden();
  await expect(other.getByText('처리한 예약은 바꿀 수 없어요')).toBeVisible();
  await expect(other.getByRole('button', { name: /^(방문 완료|노쇼)$/ })).toHaveCount(0);
  expect(await visitOf(id), '늦은 쪽은 결과와 시각을 바꾸지 않는다').toEqual(recorded);
});

test('합의 후 취소를 두 사람이 요청하면 요청은 하나이고, 늦은 쪽은 손님 답을 기다린다는 안내를 본다', async ({
  page,
  context,
  baseURL,
}) => {
  const id = await seedReservation('upcoming');
  requestedId = id;
  const other = await twoTabs(context, baseURL!);
  const openDialog = async (tab: Page) => {
    await tab.goto(`/owner/reservations/${id}`);
    await tab.getByRole('button', { name: '예약 취소', exact: true }).click();
    await tab
      .getByRole('dialog', { name: '어떻게 취소할까요?' })
      .getByRole('button', { name: /^손님과 합의 후 취소/ })
      .click();
    const dialog = tab.getByRole('dialog', { name: '손님과 합의 후 취소' });
    await dialog.getByText('손님이 시술을 원하지 않아요', { exact: true }).click();
    await dialog.getByRole('checkbox', { name: /^손님께 50% 환불을 설명했고/ }).check();
    return dialog;
  };
  const mine = await openDialog(page);
  const theirs = await openDialog(other);

  await mine.getByRole('button', { name: '합의 후 취소 요청하기', exact: true }).click();
  await expect(page.getByRole('dialog', { name: '요청을 보냈어요' })).toBeVisible();
  const requests = await requestsOf(id);
  expect(requests).toHaveLength(1);

  const submit = theirs.getByRole('button', { name: '합의 후 취소 요청하기', exact: true });
  await submit.click();
  await expect(theirs.getByRole('alert')).toContainText('손님 답을 기다리는 요청이 있어요');
  await expect(submit).toBeDisabled();
  expect(await requestsOf(id), '늦은 쪽은 요청을 더 만들지 않는다').toEqual(requests);
  // 손님 알림은 응답 뒤에 따로 저장된다. 지우기 전에 저장될 때까지 기다린다
  await expect.poll(() => alertCountOf(requests[0].id), { message: '손님 알림' }).toBe(1);
});

/** 원장님 A로 들어가고, 같은 계정의 두 번째 창을 연다 */
async function twoTabs(context: BrowserContext, baseURL: string): Promise<Page> {
  await signInAs(context, OWNER, baseURL);
  return context.newPage();
}

async function openUpcoming(tab: Page) {
  await tab.goto('/owner');
  await tab.getByRole('tab', { name: /^예정 \d+$/ }).click();
}

/** 줄의 상태 '마감'. 시간대 줄에는 '시간대 매물' 뱃지가 하나 더 있다 */
function closedBadge(row: Locator) {
  return row.locator('[data-slot=badge]').filter({ hasText: /^마감$/ });
}

/** 원장님 A 샵의 메뉴 하나로 20% 할인 시간대를 넣는다 */
async function insertWindow(): Promise<string> {
  return withDb(async (sql) => {
    const startAt = new Date(`${DATE_KEY}T${FROM}:00+09:00`);
    const [menu] = await sql<{ id: string; shopId: string; userId: string }[]>`
      select m.id, m.shop_id as "shopId", o.user_id as "userId"
      from menus m join shops s on s.id = m.shop_id join owners o on o.id = s.owner_id
      where m.shop_id = (${ownerShopId(sql, OWNER_EMAIL)}) and m.hidden_at is null
      order by m.sort_order, m.id limit 1`;
    const [{ id }] = await sql<{ id: string }[]>`
      insert into slot_windows (shop_id, start_at, end_at, publish_at, status, new_customer_only, created_by)
      values (${menu.shopId}, ${startAt}, ${new Date(startAt.getTime() + 3 * HOUR_MS)},
        ${new Date(startAt.getTime() - 48 * HOUR_MS)}, 'scheduled', false, ${menu.userId})
      returning id`;
    await sql`
      insert into slot_window_menus
        (window_id, menu_id, service_type, menu_name, list_price, duration_minutes, discount_rate, sale_price)
      select ${id}, id, service_type, name, list_price, duration_minutes, 20, list_price * 80 / 100
      from menus where id = ${menu.id}`;
    return id;
  });
}

/** 원장님 A의 시드 예약 중 처리하지 않은 것: 시작이 지난 것 하나, 시작 전인 것 하나 */
async function seedReservation(when: 'started' | 'upcoming'): Promise<string> {
  const rows = await withDb(
    (sql) => sql<{ id: string }[]>`
      select r.id from reservations r join slots s on s.id = r.slot_id
      where s.shop_id = (${ownerShopId(sql, OWNER_EMAIL)})
        and r.status = 'confirmed' and r.visit_result is null
        and (s.start_at < now()) = ${when === 'started'}`,
  );
  expect(rows, `시드 예약(${when})`).toHaveLength(1);
  return rows[0].id;
}

async function closeStateOf(slotId: string) {
  const [row] = await withDb(
    (sql) => sql<{ status: string; reason: string | null; at: Date | null }[]>`
      select status, close_reason as reason, closed_at as at from slots where id = ${slotId}`,
  );
  return row;
}

async function windowStateOf(id: string) {
  const [row] = await withDb(
    (sql) => sql<{ status: string; reason: string | null; at: Date | null; rate: number }[]>`
      select w.status, w.close_reason as reason, w.closed_at as at, m.discount_rate as rate
      from slot_windows w join slot_window_menus m on m.window_id = w.id where w.id = ${id}`,
  );
  return row;
}

async function visitOf(id: string) {
  const [row] = await withDb(
    (sql) => sql<{ result: string | null; at: Date | null }[]>`
      select visit_result as result, visit_recorded_at as at from reservations where id = ${id}`,
  );
  return row;
}

async function alertCountOf(requestId: string) {
  const rows = await withDb(
    (sql) => sql`
      select 1 from notifications
      where dedupe_key = ${`reservation.agreed_cancel_requested:customer:${requestId}`}`,
  );
  return rows.length;
}

function requestsOf(id: string) {
  return withDb(
    (sql) => sql<{ id: string; requestedAt: Date }[]>`
      select id, requested_at as "requestedAt" from agreed_cancel_requests where reservation_id = ${id}`,
  );
}
