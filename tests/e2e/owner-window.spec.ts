import { expect, type Page, test } from '@playwright/test';

import { tutorialMemoryKey } from '@/app/owner/(console)/tutorial/tutorial-memory';

import { addMinutes, dateLabel, shortDate } from './support/dates';
import { ownerShopId, releaseHoldsOf, signInAs, withDb } from './support/seed';

// 원장님 시간대 매물 등록 → 손님 홀딩 → 원장님 마감(#23 원장님 E2E 7번 흐름, #308, S-201 두 번째 방식, C-404).
// 원장님 A가 [시간대 매물] 탭에서 빈 시간을 올리면 바로 게시중으로 대시보드에 보이고(WINDOW-03),
// 손님 B가 그 안에서 서비스·시작 시각을 골라 [예약하기]를 누르면 시간대 안에 매물 한 칸이 생겨 10분 홀딩되며(WINDOW-04),
// 원장님이 시간대를 마감하면 손님이 결제 중인 그 칸만 남기고 나머지를 닫고 바로 알린다(WINDOW-06, #385).
// 시간대 등록·홀딩은 서버에서 트랜잭션 안에 쓴다. DB 테스트는 접속 하나로 돌아서 트랜잭션 접속만의 문제(#699)는 이 흐름에서 보인다.
// 시드 원장님 A(샘플 헤어 중앙역점, scripts/seed-data.mjs): 메뉴 "여성 커트"(정가 25,000원, 60분), 월요일 휴무, 10:00~20:00(일요일 19:00).
// 시드 매물이 지금부터 48시간 안에 여기저기 있어서, 시간표에서 회색이 아닌 칸이 이어진 첫 곳을 고른다.
// 원장님 사정으로 취소돼 [다시 열기] 전인 매물의 시간은 시간표에서 회색이 아니어도 손님에게 막혀서 피한다(ownerFaultHeldRanges).
// 원장님 A 샵에는 시드 시간대가 없어서 ② 서비스는 지난 설정 없이 열린다(남아 있으면 맞춰 끄고 켠다)
const OWNER = 'owner-a';
const OWNER_EMAIL = 'owner-a@seed.test';
const CUSTOMER = 'customer-b';
const CUSTOMER_EMAIL = 'customer-b@seed.test';
const MENU = '여성 커트';
const MENU_MINUTES = 60;
const LIST_PRICE = 25_000;
const RATE = 30;
/** 시간표 한 칸(30분). 고객 시작 시각도 30분마다다(WINDOW-01) */
const CELL_MINUTES = 30;
/** 시간대 길이: 서비스가 들어가는 2칸(60분)부터 4칸(2시간)까지 */
const MIN_CELLS = MENU_MINUTES / CELL_MINUTES;
const MAX_CELLS = 4;
/** 시작 48시간 전부터 게시중(S-204). 이 안의 시간대라야 등록하자마자 손님이 고를 수 있다 */
const PUBLISH_BEFORE_MS = 48 * 60 * 60 * 1000;
/** 테스트가 도는 사이 시각이 지나거나 48시간 끝에 걸리지 않게 앞뒤로 두는 여유 */
const MARGIN_MS = 15 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
const KST_MS = 9 * 60 * 60 * 1000;

// 원장님 화면의 폰 배치는 사이클 5단계에서 만들어서, 그 전까지 PC에서만 본다(#592 3차 폰 크기 실행에서 건너뛴다)
test.skip(
  ({ isMobile }) => isMobile,
  '원장님 화면의 폰 배치는 사이클 5단계에서 만들어서, 그 전까지 PC에서만 본다',
);

/** 테스트를 시작한 시각. 이 뒤에 원장님 A 샵에 생긴 시간대를 끝나면 지운다 */
let startedAt: Date | null = null;

test.beforeEach(async () => {
  startedAt = new Date();
  await releaseHoldsOf(CUSTOMER);
});

// 테스트가 올린 시간대와 그 안의 칸은 로컬 E2E DB에서 지운다(화면에는 지우기가 없다). 실패해서 다시 돌 때(GitHub 검사는 한 번 더 돈다)
// 같은 시간이 잠겨서 고를 칸이 줄지 않게 한다. 결제하지 않은 칸이라 예약·결제 표가 가리키지 않는다.
// 폰에서 건너뛰면 위 beforeEach는 돌지 않고 이 afterEach만 돌아서, 시작 시각이 없으면 지우지 않는다
test.afterEach(async () => {
  if (!startedAt) return;
  const since = startedAt;
  startedAt = null;
  await releaseHoldsOf(CUSTOMER);
  await withDb(async (sql) => {
    const created = () => sql`
      select id from slot_windows where shop_id = (${ownerShopId(sql, OWNER_EMAIL)}) and created_at >= ${since}`;
    await sql`delete from slots where window_id in (${created()})`;
    await sql`delete from slot_window_menus where window_id in (${created()})`;
    await sql`delete from slot_windows where id in (${created()})`;
  });
});

test('원장님이 시간대 매물을 올리면 손님이 그 안에서 홀딩할 수 있고, 시간대를 마감하면 손님이 결제 중인 칸만 남는다', async ({
  page,
  context,
  baseURL,
}) => {
  // 원장님 화면별 말풍선(S-412)은 이 브라우저에서 이미 본 것으로 둔다. 말풍선의 [다음]이 등록 화면의 [다음]과 겹치지 않게 한다
  const shopId = await withDb(async (sql) => {
    const [row] = await sql<{ id: string }[]>`${ownerShopId(sql, OWNER_EMAIL)}`;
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
      value: JSON.stringify({ checklistHidden: false, seenTours: ['slot_single', 'slot_window'] }),
    },
  );

  // 1. 원장님 A: 매물 등록 [시간대 매물] → ① 날짜·시간 → ② 서비스 → ③ 할인율 → ④ 확인 → [등록하기]
  await signInAs(context, OWNER, baseURL!);
  await page.goto('/owner/slots/new');
  await page.getByRole('tab', { name: /^시간대 매물/ }).click();
  const pick = await chooseWindowTime(page);
  await expect(page.getByText('고른 시간:')).toContainText(`${pick.from}~${pick.to}`);
  await page.getByRole('button', { name: '다음', exact: true }).click();

  const services = page
    .locator('[data-slot=card]')
    .filter({ hasText: '② 어떤 서비스를 올릴까요?' });
  const service = services.getByRole('button', { name: new RegExp(MENU) });
  if ((await service.getAttribute('aria-pressed')) !== 'true') await service.click();
  const others = services.locator('button[aria-pressed=true]').filter({ hasNotText: MENU });
  while ((await others.count()) > 0) await others.first().click();
  await expect(service).toHaveAttribute('aria-pressed', 'true');
  await expect(services.locator('button[aria-pressed=true]')).toHaveCount(1);
  await page.getByRole('button', { name: '다음', exact: true }).click();

  await expect(page.getByText('③ 얼마나 할인할까요?')).toBeVisible();
  await page
    .getByRole('radiogroup', { name: '전체 할인율' })
    .getByRole('radio', { name: `${RATE}%` })
    .click();
  await expect(
    page
      .getByRole('radiogroup', { name: `${MENU} 할인율` })
      .getByRole('radio', { name: `${RATE}%` }),
  ).toHaveAttribute('aria-checked', 'true');
  await page.getByRole('checkbox', { name: /신규 고객 전용/ }).uncheck();
  await page.getByRole('button', { name: '다음', exact: true }).click();

  await expect(page.getByText('④ 이대로 올릴까요?')).toBeVisible();
  await page.getByRole('button', { name: '등록하기', exact: true }).click();
  await expect(page.getByText('시간대 1개를 올렸어요')).toBeVisible();
  const savedRow = page
    .getByRole('listitem')
    .filter({ hasText: `${dateLabel(pick.dateKey)} ${pick.from}~${pick.to}` });
  await expect(savedRow).toContainText('게시중 · 지금 고객에게 보여요');
  await expect(page.getByText(`${MENU} ${RATE}%`, { exact: true })).toBeVisible();

  // DB: 시간대 한 줄(게시중)과 올릴 때 서비스 값 한 줄. 할인가는 정가 × (1 − 할인율) 그대로(S-203)
  const windows = await windowsSince(startedAt!);
  expect(windows, '올린 시간대').toHaveLength(1);
  const [saved] = windows;
  expect(saved).toMatchObject({
    status: 'published',
    startAt: pick.start,
    endAt: pick.end,
    newCustomerOnly: false,
    closeReason: null,
  });
  expect(await windowMenus(saved.id), '시간대에 올린 서비스').toEqual([
    {
      menuName: MENU,
      listPrice: LIST_PRICE,
      durationMinutes: MENU_MINUTES,
      discountRate: RATE,
      salePrice: (LIST_PRICE * (100 - RATE)) / 100,
    },
  ]);

  // 2. 대시보드: 그 날 탭([오늘]·[예정])에서 그 시간대 줄이 게시중으로 보인다
  await page.getByRole('link', { name: '대시보드로' }).click();
  await expect(page).toHaveURL(/\/owner$/);
  await openDayTab(page, pick);
  const row = windowRow(page, pick);
  await expect(row).toHaveCount(1);
  await expect(row).toContainText(`${MENU} ${RATE}%`);
  await expect(row).toContainText('게시중');

  // 3. 손님 B로 바꿔 시간대 상세 → 서비스 → 첫 시작 시각 → [예약하기] → 예약 확인 화면
  await context.clearCookies();
  await signInAs(context, CUSTOMER, baseURL!);
  await page.goto(`/windows/${saved.id}`);
  const picker = page.getByRole('region', { name: '서비스와 시작 시각 고르기' });
  await picker.getByRole('radio', { name: new RegExp(MENU) }).check();
  const firstStart = picker.getByRole('group', { name: '시작 시각' }).locator('label').first();
  // 시간대 시작이 지금보다 뒤라서 첫 시작 시각은 시간대 시작이다
  await expect(firstStart).toContainText(pick.from);
  await firstStart.click();
  await picker.getByRole('button', { name: '예약하기', exact: true }).click();
  await expect(page).toHaveURL(/\/checkout\/[0-9a-f-]{36}$/);
  const heldSlotId = new URL(page.url()).pathname.split('/').at(-1)!;

  // DB: 시간대 안에 고른 서비스·시각으로 매물 한 칸이 생기고 손님 B가 홀딩한다(WINDOW-04)
  const held = await slotState(heldSlotId);
  expect(held).toMatchObject({
    windowId: saved.id,
    menuName: MENU,
    startAt: pick.start,
    endAt: new Date(pick.start.getTime() + MENU_MINUTES * 60 * 1000),
    status: 'published',
    holdEmail: CUSTOMER_EMAIL,
  });
  expect(held!.holdExpiresAt!.getTime(), '홀딩 끝 시각').toBeGreaterThan(Date.now());

  // 4. 원장님 A로 돌아와 대시보드 그 줄 [마감] → 사유(다른 곳 예약) → [마감하기]
  await context.clearCookies();
  await signInAs(context, OWNER, baseURL!);
  await page.goto('/owner');
  await openDayTab(page, pick);
  await row.getByRole('button', { name: '마감', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: '시간대를 마감할까요?' });
  const close = dialog.getByRole('button', { name: '마감하기', exact: true });
  // 사유를 고르기 전에는 마감할 수 없다
  await expect(close).toBeDisabled();
  // 사유 칩은 글자를 누른다(라디오는 화면 읽기용으로 숨겨 두었다)
  const reasons = dialog.getByRole('group', { name: '마감 사유' });
  await reasons.getByText('다른 곳 예약', { exact: true }).click();
  await expect(reasons.getByRole('radio', { name: '다른 곳 예약' })).toBeChecked();
  await close.click();

  // 손님이 결제 중인 칸이 남아서 창을 닫지 않고 남긴 칸을 바로 알린다(WINDOW-06). [확인]을 눌러야 닫힌다
  const notice = `손님이 결제 중인 ${pick.from}~${addMinutes(pick.from, MENU_MINUTES)}(${MENU})은 결제가 끝날 때까지 남아 있어요. 결제하면 예약으로 남고, 결제하지 않으면 자동으로 닫혀요.`;
  const closed = page.getByRole('dialog', { name: '시간대를 마감했어요' });
  await expect(closed.getByRole('status')).toHaveText(notice);
  await closed.getByRole('button', { name: '확인', exact: true }).click();
  await expect(closed).toBeHidden();

  // 대시보드 줄은 마감·사유와 함께 결제가 끝날 때까지 같은 안내를 남긴다
  await expect(row).toContainText('마감');
  await expect(row).toContainText('다른 곳 예약');
  await expect(row).toContainText(notice);

  // DB: 시간대는 사유·시각과 함께 마감, 손님 B의 칸은 홀딩 그대로
  const [after] = await windowsSince(startedAt!);
  expect(after).toMatchObject({ id: saved.id, status: 'closed', closeReason: 'other_channel' });
  expect(after.closedAt, '마감한 시각').not.toBeNull();
  expect(await slotState(heldSlotId)).toMatchObject({
    status: 'published',
    holdEmail: CUSTOMER_EMAIL,
  });
});

type WindowPick = { dateKey: string; from: string; to: string; start: Date; end: Date };

/**
 * ① 오늘부터 차례로 날짜를 눌러 보고, 시간표에서 회색이 아닌 칸이 2칸 넘게 이어진 첫 곳을 4칸까지 고른다.
 * 시작이 지금부터 48시간 안이라야 등록하자마자 게시중이 된다. 칸은 키보드로 고른다(첫 칸 Space, 끝 칸 Shift+Space).
 * 원장님 사정으로 취소돼 [다시 열기] 전인 매물과 겹치는 칸은 회색이 아니어도 고르지 않는다(ownerFaultHeldRanges)
 */
async function chooseWindowTime(page: Page): Promise<WindowPick> {
  const now = Date.now();
  let held = await ownerFaultHeldRanges();
  let moved = false;
  for (let day = 0; day <= 2; day += 1) {
    const dateKey = kstDateKey(now + day * DAY_MS);
    const dayButton = page
      .getByRole('group', { name: '날짜' })
      .getByRole('button', { name: new RegExp(`^${escapeRegExp(dateLabel(dateKey))}`) });
    if ((await dayButton.count()) === 0 || (await dayButton.isDisabled())) continue;
    await dayButton.click();
    await expect(page.getByRole('heading', { name: `${dateLabel(dateKey)} 시간대` })).toBeVisible();

    const timetable = page.getByRole('group', { name: '시간표' });
    if ((await timetable.count()) === 0) continue;
    const cells = await timetable.locator('button[data-cell]').evaluateAll((elements) =>
      elements.map((element) => ({
        label: element.getAttribute('aria-label') ?? '',
        disabled: (element as HTMLButtonElement).disabled,
      })),
    );
    // [되돌릴 임시 확인] 고치기 전 방식(held 없이)으로 고를 묶음 전체로 원장님 사정 취소 매물을 옮겨, 실패하던 상황을 만든다
    if (!moved) {
      const before = openRun(cells, dateKey, now, []);
      if (before) {
        await moveOwnerFaultSlot(kstAt(dateKey, before[0].from), kstAt(dateKey, before.at(-1)!.to));
        moved = true;
        held = await ownerFaultHeldRanges();
      }
    }
    const run = openRun(cells, dateKey, now, held.slice(0, 0));
    if (!run) continue;

    const first = run[0];
    const last = run.at(-1)!;
    await timetable.getByRole('button', { name: first.label, exact: true }).focus();
    await page.keyboard.press('Space');
    await timetable.getByRole('button', { name: last.label, exact: true }).focus();
    await page.keyboard.press('Shift+Space');
    return {
      dateKey,
      from: first.from,
      to: last.to,
      start: kstAt(dateKey, first.from),
      end: kstAt(dateKey, last.to),
    };
  }
  throw new Error('오늘부터 사흘 안에 고를 수 있는 빈 시간(1시간 이상)이 없어요');
}

type CellInfo = { label: string; disabled: boolean };
type OpenCell = { label: string; from: string; to: string };
type TimeRange = { start: Date; end: Date };

/**
 * 잠기지 않은 칸이 이어진 첫 묶음(MIN_CELLS칸 이상)의 앞 MAX_CELLS칸. 다음 날 새벽 칸("(익일)")은 보지 않는다.
 * held(손님에게만 막힌 시간)와 겹치는 칸은 잠긴 칸처럼 묶음을 끊는다
 */
function openRun(
  cells: readonly CellInfo[],
  dateKey: string,
  now: number,
  held: readonly TimeRange[],
): OpenCell[] | null {
  let run: OpenCell[] = [];
  for (const cell of cells) {
    const match = /^(\d{2}:\d{2})~(\d{2}:\d{2})$/.exec(cell.label);
    const start = match ? kstAt(dateKey, match[1]).getTime() : NaN;
    const end = start + CELL_MINUTES * 60 * 1000;
    const usable =
      match !== null &&
      !cell.disabled &&
      start > now + MARGIN_MS &&
      !held.some((range) => start < range.end.getTime() && range.start.getTime() < end) &&
      run.length < MAX_CELLS;
    if (usable && (run.length === 0 || run.at(-1)!.to === match[1])) {
      run.push({ label: cell.label, from: match[1], to: match[2] });
    } else if (run.length >= MIN_CELLS) {
      break;
    } else {
      run = usable ? [{ label: cell.label, from: match[1], to: match[2] }] : [];
    }
  }
  if (run.length < MIN_CELLS) return null;
  // 시간대 시작(첫 칸)이 48시간 안이어야 바로 게시중이다
  return kstAt(dateKey, run[0].from).getTime() < now + PUBLISH_BEFORE_MS - MARGIN_MS ? run : null;
}

/**
 * 대시보드에서 그 시간대 날의 탭을 연다. [전체] 탭은 날마다 앞 7줄만 보여서(ALL_TAB_SECTION_LIMIT) 시드 매물 뒤로 밀릴 수 있다.
 * 오늘 시작이면 [오늘], 내일부터는 [예정]이다
 */
async function openDayTab(page: Page, pick: WindowPick) {
  const name = pick.dateKey === kstDateKey(Date.now()) ? /^오늘 \d+$/ : /^예정 \d+$/;
  await page.getByRole('tab', { name }).click();
}

/** 대시보드의 그 시간대 줄 */
function windowRow(page: Page, pick: WindowPick) {
  return page
    .getByRole('listitem')
    .filter({ hasText: '시간대 매물' })
    .filter({ hasText: `${shortDate(pick.dateKey)} ${pick.from}` });
}

/**
 * 원장님 A 샵에서 손님에게만 막힌 시간: 원장님 사정으로 취소돼 [다시 열기] 전인 매물(아직 끝나지 않은 것).
 * 손님의 시간대 시작 시각은 이 시간을 막지만(occupyingSlot·ownerFaultTimeHeld, S-110 2-2) 원장님 시간표는
 * 게시예정·게시중·예약됨 매물과 시간대만 잠가서(selectBusyRanges) 회색이 아니다. 앞에서 도는 owner-fault-cancel.spec.ts가
 * 원장님 A 매물을 이렇게 남기는데, 그 시간을 고르면 손님 화면에 시작할 수 있는 시각이 없다.
 * 여성 커트는 디자이너 이름이 비어서 모든 디자이너의 시간과 묶이므로 디자이너는 보지 않는다
 */
async function ownerFaultHeldRanges(): Promise<TimeRange[]> {
  return withDb(async (sql) => {
    const rows = await sql<TimeRange[]>`
      select s.start_at as "start", s.end_at as "end"
      from slots s
      where s.shop_id = (${ownerShopId(sql, OWNER_EMAIL)})
        and s.status = 'cancelled'
        and s.end_at > now()
        and exists (
          select 1 from reservations r
          where r.slot_id = s.id and r.cancel_actor = 'owner_fault' and r.same_time_reopened_at is null
        )`;
    return [...rows];
  });
}

/** [되돌릴 임시 확인] 앞 테스트(owner-fault-cancel)가 남긴 원장님 사정 취소 매물 하나를 그 시간으로 옮긴다 */
async function moveOwnerFaultSlot(start: Date, end: Date) {
  const moved = await withDb(
    (sql) => sql`
      update slots set start_at = ${start}, end_at = ${end}
      where id = (
        select s.id from slots s
        where s.shop_id = (${ownerShopId(sql, OWNER_EMAIL)})
          and s.status = 'cancelled'
          and exists (
            select 1 from reservations r
            where r.slot_id = s.id and r.cancel_actor = 'owner_fault' and r.same_time_reopened_at is null
          )
        limit 1
      )`,
  );
  expect(moved.count, '옮길 원장님 사정 취소 매물').toBe(1);
}

/** 원장님 A 샵에 그 시각 뒤로 생긴 시간대(만든 순서) */
async function windowsSince(since: Date) {
  return withDb(async (sql) => {
    const rows = await sql<
      {
        id: string;
        status: string;
        startAt: Date;
        endAt: Date;
        newCustomerOnly: boolean;
        closeReason: string | null;
        closedAt: Date | null;
      }[]
    >`
      select id, status, start_at as "startAt", end_at as "endAt", new_customer_only as "newCustomerOnly",
        close_reason as "closeReason", closed_at as "closedAt"
      from slot_windows
      where shop_id = (${ownerShopId(sql, OWNER_EMAIL)}) and created_at >= ${since}
      order by created_at`;
    return [...rows];
  });
}

/** 그 시간대에 올린 서비스 값 */
async function windowMenus(windowId: string) {
  return withDb(async (sql) => {
    const rows = await sql<
      {
        menuName: string;
        listPrice: number;
        durationMinutes: number;
        discountRate: number;
        salePrice: number;
      }[]
    >`
      select menu_name as "menuName", list_price as "listPrice", duration_minutes as "durationMinutes",
        discount_rate as "discountRate", sale_price as "salePrice"
      from slot_window_menus where window_id = ${windowId}`;
    return [...rows];
  });
}

/** 매물 한 칸의 상태와 홀딩한 손님 이메일 */
async function slotState(slotId: string) {
  return withDb(async (sql) => {
    const [row] = await sql<
      {
        windowId: string | null;
        menuName: string;
        startAt: Date;
        endAt: Date;
        status: string;
        holdEmail: string | null;
        holdExpiresAt: Date | null;
      }[]
    >`
      select s.window_id as "windowId", s.menu_name as "menuName", s.start_at as "startAt", s.end_at as "endAt",
        s.status, u.email as "holdEmail", s.hold_expires_at as "holdExpiresAt"
      from slots s
      left join customers c on c.id = s.hold_customer_id
      left join auth.users u on u.id = c.user_id
      where s.id = ${slotId}`;
    return row ?? null;
  });
}

/** 한국 날짜 'YYYY-MM-DD' */
function kstDateKey(ms: number): string {
  return new Date(ms + KST_MS).toISOString().slice(0, 10);
}

/** 그 한국 날짜·시각("14:00") */
function kstAt(dateKey: string, time: string): Date {
  return new Date(`${dateKey}T${time}:00+09:00`);
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
