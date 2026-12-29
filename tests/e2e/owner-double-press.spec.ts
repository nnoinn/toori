import { type BrowserContext, expect, type Locator, type Page, test } from '@playwright/test';

import { TOUR_KEYS } from '@/app/owner/(console)/tutorial/tours';
import { tutorialMemoryKey } from '@/app/owner/(console)/tutorial/tutorial-memory';

import { dateLabel, firstOpenDateKey, shortDate } from './support/dates';
import { pressSecond, pressTwice, slowServerCalls } from './support/double-press';
import { ownerShopId, signInAs, withDb } from './support/seed';
import { fillSingleSlot, fillWindow, openWithTempMenu, removeTempMenu } from './support/temp-menu';

// 느린 인터넷에서 버튼을 빠르게 두 번 누를 때(#1034 93번, SLOT-25). 두 가지를 본다.
// 1. 같은 버튼: 누르는 순간 "하는 중"으로 잠겨서 요청이 한 번만 가고 한 건만 남는다
// 2. 단계가 바뀌며 같은 자리에 새 버튼이 나오는 곳: 두 번째 누름은 새 버튼을 누르지 않는다
// 등록·저장·마감·초대 링크는 매물이 없는 시드 원장님 L에 테스트만 쓰는 메뉴·디자이너를 넣어 끝까지 처리하고 지운다.
// 방문·노쇼·취소·합의 요청은 시드 예약을 쓰므로 서버에 보내지 않고 끊어서 몇 번 보냈는지만 본다(처리 자체는 owner-visit 등이 본다)
const OWNER_EMAIL = 'owner-l@seed.test';
const RESERVED_OWNER_EMAIL = 'owner-a@seed.test';
const MENU = '두 번 확인 커트';
const NEXT_MENU = '두 번 확인 커트 아랫줄';
const ADDED_MENU = '두 번 확인 커트 추가';
const DESIGNER = 'E2E 두 번 지수';
const RATE = 30;

// 원장님 화면의 폰 배치는 사이클 5단계에서 만들어서, 그 전까지 PC에서만 본다(#592 3차 폰 크기 실행에서 건너뛴다)
test.skip(
  ({ isMobile }) => isMobile,
  '원장님 화면의 폰 배치는 사이클 5단계에서 만들어서, 그 전까지 PC에서만 본다',
);

async function cleanUp() {
  for (const name of [MENU, NEXT_MENU, ADDED_MENU]) await removeTempMenu(name);
  await withDb(async (sql) => {
    const mine = () => sql`
      select id from designers
      where shop_id = (${ownerShopId(sql, OWNER_EMAIL)}) and name = ${DESIGNER}`;
    await sql`delete from shop_invites where designer_id in (${mine()})`;
    await sql`delete from designers where id in (${mine()})`;
  });
}

test.beforeEach(cleanUp);
test.afterEach(cleanUp);

test('한 시술 매물의 [등록하기]와 대시보드의 [마감하기]는 두 번 눌러도 한 번만 처리되고, ②의 [다음]에 이어 등록되지 않는다', async ({
  page,
  context,
  baseURL,
}) => {
  const menu = await openWithTempMenu(context, baseURL!, { name: MENU, listPrice: 30_000 });
  await fillSingleSlot(page, MENU, RATE);

  // 할인율까지 고른 채 ②로 돌아갔다가 [다음]을 누르면 ③의 [등록하기]가 바로 켜진 채 나온다
  await button(page, '이전').click();
  await button(page, '다음').click();
  const calls = await slowServerCalls(page);
  await expectSecondIgnored(page, button(page, '등록하기'), calls.sent);
  expect(await slotsOf(menu.id), '두 번째 누름은 등록하지 않는다').toEqual([]);

  await pressTwice(page, button(page, '등록하기'));
  await expect(button(page, '등록 중…')).toBeDisabled();
  await expect(button(page, '등록 중…')).toHaveCount(0);
  expect(calls.sent(), '등록 요청').toBe(1);
  expect(await slotsOf(menu.id)).toEqual(['scheduled']);

  await page.goto('/owner');
  await page.getByRole('tab', { name: /^예정 \d+$/ }).click();
  await page
    .getByRole('listitem')
    .filter({ hasText: `${shortDate(firstOpenDateKey(4))} 11:00` })
    .getByRole('button', { name: '마감', exact: true })
    .click();
  const closing = page.getByRole('dialog', { name: '매물을 마감할까요?' });
  await closing.getByText('잘못 올림', { exact: true }).click();
  await pressTwice(page, button(closing, '마감하기'));
  await expect(button(closing, '마감하는 중…')).toBeDisabled();
  await expect(closing).toBeHidden();
  expect(calls.sent(), '등록과 마감 요청').toBe(2);
  expect(await slotsOf(menu.id)).toEqual(['closed']);
});

test('시간대 등록 ③의 [다음]을 두 번 눌러도 ④ 확인에서 멈추고, [등록하기]를 두 번 눌러도 시간대는 하나만 올라간다', async ({
  page,
  context,
  baseURL,
}) => {
  const menu = await openWithTempMenu(context, baseURL!, { name: MENU, listPrice: 30_000 });
  await fillWindow(page, MENU, RATE);
  const calls = await slowServerCalls(page);

  await button(page, '이전').click();
  await expect(page.getByText('③ 얼마나 할인할까요?')).toBeVisible();
  await pressTwice(page, button(page, '다음'));
  await expect(page.getByText('④ 이대로 올릴까요?')).toBeVisible();
  await expect(button(page, '등록하기')).toBeEnabled();
  expect(calls.sent(), '[다음]만 두 번 눌렀다').toBe(0);
  // ③과 ④의 길이가 달라서 두 번째가 버튼을 비켜 갈 수 있다. [등록하기]에 닿아도 올라가지 않는지 따로 본다
  await expectSecondIgnored(page, button(page, '등록하기'), calls.sent);

  await pressTwice(page, button(page, '등록하기'));
  await expect(button(page, '등록 중…')).toBeDisabled();
  await expect(page.getByText('시간대 1개를 올렸어요')).toBeVisible();
  expect(calls.sent(), '등록 요청').toBe(1);
  expect(await windowCountOf(menu.id)).toBe(1);
});

test('부분 마감의 [다음]에 이어 [마감하기]가 눌리지 않고, [마감하기]를 두 번 눌러도 한 번만 마감한다', async ({
  page,
  context,
  baseURL,
}) => {
  const menu = await openWithTempMenu(context, baseURL!, { name: MENU, listPrice: 30_000 });
  await fillSingleSlot(page, MENU, RATE);
  await button(page, '등록하기').click();
  await expect.poll(() => slotsOf(menu.id)).toEqual(['scheduled']);

  await page.goto('/owner/slots/partial-close');
  await page
    .getByRole('group', { name: '날짜' })
    .getByRole('button', { name: dateLabel(firstOpenDateKey(4)), exact: true })
    .click();
  const timetable = page.getByRole('group', { name: '시간표' });
  await button(timetable, '11:00~11:30').focus();
  await page.keyboard.press('Space');
  await button(page, '다음').click();
  await expect(page.getByText('② 이렇게 마감할까요?')).toBeVisible();

  const calls = await slowServerCalls(page);
  await expectSecondIgnored(page, button(page, '마감하기'), calls.sent);
  expect(await slotsOf(menu.id), '두 번째 누름은 마감하지 않는다').toEqual(['scheduled']);

  await pressTwice(page, button(page, '마감하기'));
  await expect(button(page, '마감하는 중…')).toBeDisabled();
  await expect(page.getByText('마감했어요', { exact: true })).toBeVisible();
  expect(calls.sent(), '마감 요청').toBe(1);
  expect(await slotsOf(menu.id)).toEqual(['closed']);
});

test('메뉴의 [숨기기]를 두 번 눌러도 아랫줄 메뉴는 숨기지 않고, [저장]을 두 번 눌러도 메뉴는 하나만 생긴다', async ({
  page,
  context,
  baseURL,
}) => {
  const menu = await openWithTempMenu(context, baseURL!, { name: MENU, listPrice: 30_000 });
  await withDb(
    (sql) => sql`
      insert into menus (shop_id, service_type, name, list_price, duration_minutes, sort_order)
      values (${menu.shopId}, 'cut', ${NEXT_MENU}, 30000, 60, 91)`,
  );
  await page.goto('/owner/settings/menu');

  // 윗줄을 숨기면 아랫줄이 그 자리로 올라온다
  const row = (name: string) =>
    page.getByRole('listitem').filter({ has: page.getByText(name, { exact: true }) });
  await button(row(MENU), '숨기기').click();
  await expect(button(row(MENU), '다시 보이기')).toBeEnabled();
  const calls = await slowServerCalls(page);
  await expectSecondIgnored(page, button(row(NEXT_MENU), '숨기기'), calls.sent);

  await button(page, '메뉴 추가').click();
  const dialog = page.getByRole('dialog', { name: '메뉴 추가' });
  await dialog.getByLabel('서비스 이름').fill(ADDED_MENU);
  await dialog.getByLabel('정가(원)').fill('30000');
  await pressTwice(page, button(dialog, '저장'));
  await expect(button(dialog, '저장 중…')).toBeDisabled();
  await expect(dialog).toBeHidden();
  expect(calls.sent(), '저장 요청').toBe(1);
  const saved = await withDb(
    (sql) => sql<{ name: string; hidden: boolean }[]>`
      select name, hidden_at is not null as hidden from menus
      where shop_id = ${menu.shopId} and name in ${sql([MENU, NEXT_MENU, ADDED_MENU])}
      order by created_at`,
  );
  expect([...saved]).toEqual([
    { name: MENU, hidden: true },
    { name: NEXT_MENU, hidden: false },
    { name: ADDED_MENU, hidden: false },
  ]);
});

test('업종 변경의 [변경하기]에 이어 [초기화하고 변경하기]가 눌리지 않는다', async ({
  page,
  context,
  baseURL,
}) => {
  await signInAs(context, 'owner-l', baseURL!);
  await page.goto('/owner/settings/shop');
  await page.getByRole('group', { name: '업종' }).getByText('네일·속눈썹', { exact: true }).click();
  await button(page, '저장').click();
  const dialog = page.getByRole('dialog');
  await button(dialog, '변경하기').click();
  await expect(dialog.getByRole('heading', { name: /^메뉴 \d+개가 초기화돼요$/ })).toBeVisible();

  // 막지 못해도 시드 샵의 메뉴가 초기화되지 않게 서버에 보내지 않고 끊는다
  const calls = await slowServerCalls(page, { cut: true });
  await expectSecondIgnored(page, button(dialog, '초기화하고 변경하기'), calls.sent);
  await button(dialog, '취소').click();
  await expect(dialog).toBeHidden();
});

test('디자이너를 더할 때 [나중에]를 두 번 눌러도 초대 링크가 생기지 않고, 링크 만들기를 두 번 눌러도 하나만 만든다', async ({
  page,
  context,
  baseURL,
}) => {
  await signInAs(context, 'owner-l', baseURL!);
  await page.goto('/owner/settings/designers');
  await page.getByRole('button', { name: '디자이너 추가' }).first().click();
  const adding = page.getByRole('dialog', { name: '디자이너 추가' });
  await adding.getByLabel('이름', { exact: true }).fill(DESIGNER);
  await button(adding, '저장').click();

  // 서비스 고르기의 [나중에]를 누르면 더 작은 [계정 초대하기] 창이 나온다. 두 번째가 창 밖에 닿아도 닫히지 않는다
  const services = page.getByRole('dialog', { name: '서비스 고르기' });
  const invite = page.getByRole('dialog', { name: '계정 초대하기' });
  await expect(button(services, '나중에')).toBeEnabled();
  const calls = await slowServerCalls(page);
  await pressTwice(page, button(services, '나중에'));
  await expectSecondIgnored(page, button(invite, '계정 초대하기'), calls.sent);
  expect(await inviteCounts(), '두 번째 누름은 링크를 만들지 않는다').toEqual({ all: 0, open: 0 });

  await pressTwice(page, button(invite, '계정 초대하기'));
  await expect(button(invite, '만드는 중…')).toBeDisabled();
  await expect(invite.getByRole('textbox', { name: '초대 링크' })).toHaveValue(/\/owner\/invite\//);
  expect(calls.sent(), '초대 요청').toBe(1);
  expect(await inviteCounts()).toEqual({ all: 1, open: 1 });

  // 디자이너 줄의 [새 링크 만들기]도 같다. 새 링크를 만들면 앞의 링크는 닫힌다
  await page.goto('/owner/settings/designers');
  await page.getByRole('button', { name: `${DESIGNER} 새 링크 만들기` }).click();
  const link = page.getByRole('dialog', { name: `${DESIGNER} 초대 링크` });
  await pressTwice(page, button(link, '링크 만들고 복사'));
  await expect(button(link, '만드는 중…')).toBeDisabled();
  await expect(link.getByRole('textbox', { name: '초대 링크' })).toHaveValue(/\/owner\/invite\//);
  expect(calls.sent(), '초대 요청 두 번').toBe(2);
  expect(await inviteCounts()).toEqual({ all: 2, open: 1 });
});

test('방문 완료·노쇼·예약 취소·합의 요청은 두 번 눌러도 요청이 한 번만 가고 그동안 "하는 중"이 보인다', async ({
  page,
  context,
  baseURL,
}) => {
  await signInAs(context, 'owner-a', baseURL!);
  await markToursSeen(context);
  const started = await seedReservationId('started');
  const upcoming = await seedReservationId('upcoming');

  // 시작이 지난 예약: 방문 완료, 노쇼
  for (const [open, confirm] of [
    ['방문 완료', '방문 완료로 처리'],
    ['노쇼', '노쇼로 처리'],
  ]) {
    await page.goto(`/owner/reservations/${started}`);
    await button(page, open).click();
    await expectOneCall(page, button(page.getByRole('dialog'), confirm), '처리하는 중…');
  }

  // 시작 전 예약: 원장님 사정으로 취소
  const openChooser = async (method: RegExp) => {
    await page.goto(`/owner/reservations/${upcoming}`);
    await button(page, '예약 취소').click();
    await page
      .getByRole('dialog', { name: '어떻게 취소할까요?' })
      .getByRole('button', { name: method })
      .click();
  };
  await openChooser(/^원장님 사정으로 취소/);
  const ownerFault = page.getByRole('dialog', { name: '원장님 사정으로 취소' });
  await ownerFault.getByRole('checkbox').check();
  await expectOneCall(page, button(ownerFault, '원장님 사정으로 취소하기'), '취소하는 중…');

  // 손님과 합의 후 취소 요청
  await openChooser(/^손님과 합의 후 취소/);
  const agreed = page.getByRole('dialog', { name: '손님과 합의 후 취소' });
  await agreed.getByText('손님이 시술을 원하지 않아요', { exact: true }).click();
  await agreed.getByRole('checkbox').check();
  await expectOneCall(page, button(agreed, '합의 후 취소 요청하기'), '요청하는 중…');

  // 서버에 보내지 않았으니 두 예약은 그대로다
  expect(await seedReservationId('started')).toBe(started);
  expect(await seedReservationId('upcoming')).toBe(upcoming);
});

const button = (scope: Page | Locator, name: string) =>
  scope.getByRole('button', { name, exact: true });

/** 새로 나온 버튼에 두 번째 누름이 닿아도 아무 일도 일어나지 않는다. 눌렸다면 요청이 바로 나가고 글자가 바뀐다 */
async function expectSecondIgnored(page: Page, target: Locator, sent: () => number) {
  const before = sent();
  await pressSecond(page, target);
  await page.waitForTimeout(500);
  expect(sent(), '두 번째 누름 뒤에 보낸 요청').toBe(before);
  await expect(target).toBeEnabled();
}

/** 두 번 눌러도 요청은 한 번이고, 답을 기다리는 동안 잠긴 버튼에 "하는 중"이 보인다. 요청은 서버에 닿지 않게 끊는다 */
async function expectOneCall(page: Page, target: Locator, busy: string) {
  const calls = await slowServerCalls(page, { cut: true });
  await pressTwice(page, target);
  await expect(button(page, busy)).toBeDisabled();
  await expect(button(page, busy)).toHaveCount(0);
  expect(calls.sent(), busy).toBe(1);
  await calls.stop();
}

/** 화면별 말풍선(S-412)이 버튼을 가리지 않게 이미 본 것으로 둔다 */
async function markToursSeen(context: BrowserContext) {
  const shopId = await withDb(async (sql) => {
    const [row] = await sql<{ id: string }[]>`${ownerShopId(sql, RESERVED_OWNER_EMAIL)}`;
    return row.id;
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
      key: tutorialMemoryKey(shopId),
      value: JSON.stringify({ checklistHidden: false, seenTours: [...TOUR_KEYS] }),
    },
  );
}

/** 시드 원장님 A 샵의 예정 예약 하나. started는 시작이 지난 것, upcoming은 시작 전 */
async function seedReservationId(when: 'started' | 'upcoming'): Promise<string> {
  const rows = await withDb(
    (sql) => sql<{ id: string }[]>`
      select r.id from reservations r join slots s on s.id = r.slot_id
      where s.shop_id = (${ownerShopId(sql, RESERVED_OWNER_EMAIL)})
        and r.status = 'confirmed' and r.visit_result is null
        and (s.start_at > now()) = ${when === 'upcoming'}
      order by s.start_at
      limit 1`,
  );
  expect(rows, `시드 예약(${when})`).toHaveLength(1);
  return rows[0].id;
}

/** 그 메뉴로 올린 한 시술 매물들의 상태 */
async function slotsOf(menuId: string): Promise<string[]> {
  const rows = await withDb(
    (sql) => sql<{ status: string }[]>`
      select status from slots where menu_id = ${menuId} order by created_at`,
  );
  return rows.map((row) => row.status);
}

/** 그 메뉴를 담은 시간대 수 */
async function windowCountOf(menuId: string): Promise<number> {
  const [row] = await withDb(
    (sql) => sql<{ n: number }[]>`
      select count(*)::int as n from slot_window_menus where menu_id = ${menuId}`,
  );
  return row.n;
}

/** 이 테스트의 디자이너에게 만든 초대 링크 수(모두, 아직 열린 것) */
async function inviteCounts() {
  const [row] = await withDb(
    (sql) => sql<{ all: number; open: number }[]>`
      select count(*)::int as "all",
        (count(*) filter (where i.canceled_at is null and i.used_at is null))::int as "open"
      from shop_invites i join designers d on d.id = i.designer_id
      where d.name = ${DESIGNER}`,
  );
  return { ...row };
}
