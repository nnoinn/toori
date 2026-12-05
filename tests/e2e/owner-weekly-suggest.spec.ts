import { type BrowserContext, expect, test } from '@playwright/test';
import type postgres from 'postgres';

import { bookingRows, insertBookings } from '../../scripts/dev-db.mjs';
import { signInAs, withDb } from './support/seed';

// 주간 매물 등록 권유로 연 등록 화면(#23 원장님 E2E 11번 흐름, S-411, SLOT-12).
// 권유는 진짜 지금 시각 기준으로 이번 주(월~일)에 매물이 하나도 없는 날에만 나온다(src/features/weekly-suggest).
// 시드 원장님 A는 오늘부터 3주 동안 날마다 시드 매물(위 매물·계속 쓰는 시험 매물)이 있어서 권유가 늘 없다.
// 그래서 매물이 없는 시드 원장님 L로 본다(샘플 헤어 정왕, scripts/seed-data.mjs). 시흥시 샵이라 고객 화면에 나오지 않는다.
// 메뉴 "커트" 60분, 월요일 휴무, 화~토 10:00~20:00, 일 10:00~19:00.
// 테스트가 샵 L에 지난 판매(이용 완료 예약)를 직접 넣고, 끝나면 넣은 판매와 화면에서 올린 매물을 지운다
const OWNER = 'owner-l';
const OWNER_EMAIL = 'owner-l@seed.test';
// 지난 판매의 손님. 끝나면 지우므로 누구여도 되지만, 첫 방문 안내 같은 다른 흐름과 엮이지 않게 이미 이용 이력이 있는 B로 한다
const CUSTOMER_EMAIL = 'customer-b@seed.test';
const MENU = '커트';
// 이 테스트가 넣은 주문 표시(scripts/dev-db.mjs bookingRows의 paymentPrefix). 끝나면 이것으로 찾아 지운다
const PAYMENT_PREFIX = 'e2e_weekly_suggest_';
const MINUTE_MS = 60 * 1000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;
const WEEK_MS = 7 * DAY_MS;
const KST_OFFSET_MS = 9 * HOUR_MS;
// 매물 시작 시각 단위(SLOT_START_STEP_MINUTES)
const STEP_MS = 30 * MINUTE_MS;
// 매물은 시작 48시간 전부터 게시한다(S-204)
const PUBLISH_BEFORE_MS = 48 * HOUR_MS;
// 화면을 열고 [등록하기]를 누를 때까지 권유 시각이 지나지 않게, 지금보다 이만큼 뒤의 시각부터 권하게 한다
const LEAD_MS = 2 * HOUR_MS;
const WEEKDAYS = ['일', '월', '화', '수', '목', '금', '토'] as const;
const MONDAY = 1;

/** shops.business_hours 한 줄(src/db/schema/shops.ts BusinessHours와 같은 모양, weekday 0=일) */
type BusinessHours = (
  { weekday: number; open: string; close: string } | { weekday: number; closed: true }
)[];

type Menu = {
  id: string;
  serviceType: string;
  name: string;
  listPrice: number;
  durationMinutes: number;
};

type Shop = { id: string; ownerUserId: string; hours: BusinessHours; menu: Menu };

/** 지난 판매 한 묶음: 이번 주 startAt과 같은 요일·시각에 weeksAgo주 전마다 한 번씩 팔렸다 */
type SoldGroup = {
  startAt: Date;
  discountRate: number;
  newCustomerOnly: boolean;
  weeksAgo: number[];
};

// 원장님 화면의 폰 배치는 사이클 5단계에서 만들어서, 그 전까지 PC에서만 본다(#592 3차 폰 크기 실행에서 건너뛴다)
test.skip(
  ({ isMobile }) => isMobile,
  '원장님 화면의 폰 배치는 사이클 5단계에서 만들어서, 그 전까지 PC에서만 본다',
);

/** 테스트를 시작한 시각. 이 뒤에 샵 L에 생긴 매물을 끝나면 지운다 */
let startedAt: Date | null = null;

test.beforeEach(() => {
  startedAt = new Date();
});

// 넣은 지난 판매(예약 → 주문 순서, 예약이 주문을 가리킨다)와 그 뒤에 샵 L에 생긴 매물(넣은 지난 매물·화면에서 올린 매물)을 지운다.
// 실패해서 다시 돌 때(GitHub 검사는 한 번 더 돈다) 지난 판매가 쌓여 권유가 달라지거나 같은 시각 매물에 막히지 않게 하고,
// 뒤의 테스트(아낀 금액·내 예약 등)에 손님 B의 예약이 더 보이지 않게 한다.
// 폰에서 건너뛰면 위 beforeEach는 돌지 않고 이 afterEach만 돌아서, 시작 시각이 없으면 지우지 않는다
test.afterEach(async () => {
  if (!startedAt) return;
  const since = startedAt;
  startedAt = null;
  await withDb(async (sql) => {
    const pattern = `${PAYMENT_PREFIX}%`;
    await sql`
      delete from reservations
      where order_id in (select id from orders where payment_id like ${pattern})`;
    await sql`delete from orders where payment_id like ${pattern}`;
    await sql`delete from slots where shop_id = (${ownerShopId(sql)}) and created_at >= ${since}`;
  });
});

test('주간 권유로 연 등록 화면은 첫 권유를 다 채워 ③부터 열고 [등록하기] 한 번으로 올리며, 다른 권유를 누르면 그 값으로 바꿔 ③을 열고, 올린 권유는 "올렸어요"로 잠근다', async ({
  page,
  context,
  baseURL,
}) => {
  const shop = await readShop();
  // 이번 주에 권할 두 시각: 가장 이른 시각과 그보다 2시간 넘게 뒤(두 매물이 겹치지 않게)
  const starts = thisWeekStarts(shop.hours, shop.menu.durationMinutes, Date.now());
  const first = starts[0];
  const second = first
    ? starts.find((at) => at.getTime() >= first.getTime() + 2 * HOUR_MS)
    : undefined;
  if (!first || !second) {
    test.skip(
      true,
      '이번 주에 남은 영업시간이 모자라요(일요일 저녁). 권유는 이번 주 날짜만 권해서 월요일부터 다시 돈다',
    );
    return;
  }

  // 지난 4주 판매: 첫 묶음은 3번(30%), 둘째 묶음은 2번(20%, 신규 고객 전용). 권유 버튼은 시작 시각 순이다
  await insertSold(shop, [
    { startAt: first, discountRate: 30, newCustomerOnly: false, weeksAgo: [1, 2, 3] },
    { startAt: second, discountRate: 20, newCustomerOnly: true, weeksAgo: [1, 2] },
  ]);
  await markToursSeen(context, shop.id);
  await signInAs(context, OWNER, baseURL!);
  await page.goto('/owner/slots/new?from=weekly-suggest');

  const firstLabel = `${kstLabel(first)} · ${MENU} · 30%`;
  const secondLabel = `${kstLabel(second)} · ${MENU} · 20% · 신규 고객 전용`;
  const picker = page.getByRole('region', { name: '이번 주 권하는 매물' });
  const firstChip = picker.getByRole('button', { name: firstLabel, exact: true });
  const secondChip = picker.getByRole('button', { name: secondLabel, exact: true });
  const discountStep = page.getByText('③ 얼마나 할인할까요?');
  const rate = (value: number) =>
    page
      .getByRole('radiogroup', { name: '할인율' })
      .getByRole('radio', { name: `${value}%`, exact: true });
  const newCustomerOnly = page.getByRole('checkbox', { name: /^신규 고객 전용/ });
  const register = page.getByRole('button', { name: '등록하기', exact: true });
  const savedTitle = page.getByText('매물을 올렸어요');

  // 1. 권유 두 개(시작 시각 순). 첫 권유가 눌린 채로 ① 서비스 ② 시간 ③ 할인율을 다 채워 ③부터 연다
  await expect(picker.getByRole('button')).toHaveText([firstLabel, secondLabel]);
  await expect(firstChip).toHaveAttribute('aria-pressed', 'true');
  await expect(secondChip).toHaveAttribute('aria-pressed', 'false');
  await expect(discountStep).toBeVisible();
  await expect(rate(30)).toHaveAttribute('aria-checked', 'true');
  await expect(newCustomerOnly).not.toBeChecked();

  // 2. [등록하기] 한 번으로 첫 권유를 올린다. 그 권유는 "올렸어요"로 잠기고 남은 권유는 완료 카드 위에서 바로 누를 수 있다
  await register.click();
  await expect(savedTitle).toBeVisible();
  expect(await newSlotsOf(shop.id), '첫 권유로 올린 매물').toEqual([
    { startAt: first, menuName: MENU, discountRate: 30, newCustomerOnly: false },
  ]);
  await expect(picker.getByRole('button', { name: `${firstLabel}, 올렸어요` })).toBeDisabled();
  await expect(secondChip).toBeEnabled();

  // 3. 다른 권유를 누르면 그 값으로 바꾸고, 서버가 메뉴·시각을 확인한 뒤 ③을 연다(완료 카드는 닫힌다)
  await secondChip.click();
  await expect(secondChip).toHaveAttribute('aria-pressed', 'true');
  await expect(discountStep).toBeVisible();
  await expect(rate(20)).toHaveAttribute('aria-checked', 'true');
  await expect(newCustomerOnly).toBeChecked();
  await expect(savedTitle).toHaveCount(0);

  // 4. [등록하기]로 둘째 권유도 올린다. 두 권유가 모두 "올렸어요"로 잠긴다
  await register.click();
  await expect(savedTitle).toBeVisible();
  expect(await newSlotsOf(shop.id), '권유로 올린 매물 두 개').toEqual([
    { startAt: first, menuName: MENU, discountRate: 30, newCustomerOnly: false },
    { startAt: second, menuName: MENU, discountRate: 20, newCustomerOnly: true },
  ]);
  await expect(picker.getByRole('button', { name: `${firstLabel}, 올렸어요` })).toBeDisabled();
  await expect(picker.getByRole('button', { name: `${secondLabel}, 올렸어요` })).toBeDisabled();
});

test('주간 권유로 열었는데 권할 것이 없으면(지난 판매가 쉬는 월요일뿐) 한 줄로 알리고 평소 등록 화면을 ① 서비스부터 보여 준다', async ({
  page,
  context,
  baseURL,
}) => {
  const shop = await readShop();
  const monday = shop.hours.find((day) => day.weekday === MONDAY);
  expect(monday && 'closed' in monday, '샵 L은 월요일 휴무').toBe(true);
  // 지난 1·2주 월요일 11:00에 팔렸다. 이번 주 월요일은 쉬는 날이라 언제 돌려도 권할 것이 없다(nothing_to_suggest)
  await insertSold(shop, [
    {
      startAt: new Date(weekStartOf(Date.now()) + 11 * HOUR_MS),
      discountRate: 30,
      newCustomerOnly: false,
      weeksAgo: [1, 2],
    },
  ]);
  await markToursSeen(context, shop.id);
  await signInAs(context, OWNER, baseURL!);
  await page.goto('/owner/slots/new?from=weekly-suggest');

  const picker = page.getByRole('region', { name: '이번 주 권하는 매물' });
  await expect(picker.getByText(/^지금은 이번 주에 권할 매물이 없어요\./)).toBeVisible();
  await expect(picker.getByRole('button')).toHaveCount(0);
  await expect(page.getByText('① 어떤 서비스를 올릴까요?')).toBeVisible();
  await expect(page.getByText('③ 얼마나 할인할까요?')).toHaveCount(0);
});

/** 시드 원장님 L의 샵과 메뉴 "커트" */
async function readShop(): Promise<Shop> {
  return withDb(async (sql) => {
    const [shop] = await sql<Omit<Shop, 'menu'>[]>`
      select s.id, o.user_id as "ownerUserId", s.business_hours as hours
      from shops s
      join owners o on o.id = s.owner_id
      join auth.users u on u.id = o.user_id
      where u.email = ${OWNER_EMAIL}`;
    expect(shop, '시드 원장님 L의 샵').toBeDefined();
    const [menu] = await sql<Menu[]>`
      select id, service_type as "serviceType", name, list_price as "listPrice",
        duration_minutes as "durationMinutes"
      from menus where shop_id = ${shop.id} and name = ${MENU} and hidden_at is null`;
    expect(menu, `샵 L의 시드 메뉴 ${MENU}`).toBeDefined();
    return { ...shop, menu };
  });
}

function ownerShopId(sql: postgres.Sql) {
  return sql`
    select s.id from shops s
    join owners o on o.id = s.owner_id
    join auth.users u on u.id = o.user_id
    where u.email = ${OWNER_EMAIL}`;
}

/**
 * 지난 판매를 넣는다: 묶음마다 weeksAgo주 전 같은 요일·시각에 이용 완료(방문)한 매물과 손님 B의 주문·예약.
 * 모두 이번 주 월요일 0시 전 4주 안이라 권유 계산이 판매로 센다(lookbackRange)
 */
async function insertSold(shop: Shop, groups: SoldGroup[]) {
  await withDb(async (sql) => {
    const [customer] = await sql<{ id: string }[]>`
      select c.id from customers c
      join auth.users u on u.id = c.user_id
      where u.email = ${CUSTOMER_EMAIL}`;
    expect(customer, '시드 고객 B').toBeDefined();
    const rows = groups.flatMap((group) =>
      group.weeksAgo.map((weeks) => {
        const startAt = new Date(group.startAt.getTime() - weeks * WEEK_MS);
        return {
          id: crypto.randomUUID(),
          shop_id: shop.id,
          menu_id: shop.menu.id,
          service_type: shop.menu.serviceType,
          menu_name: shop.menu.name,
          list_price: shop.menu.listPrice,
          duration_minutes: shop.menu.durationMinutes,
          discount_rate: group.discountRate,
          // 할인가는 정가 × (1 − 할인율)을 그대로(원 미만 버림, S-203)
          sale_price: Math.floor((shop.menu.listPrice * (100 - group.discountRate)) / 100),
          new_customer_only: group.newCustomerOnly,
          start_at: startAt,
          end_at: new Date(startAt.getTime() + shop.menu.durationMinutes * MINUTE_MS),
          publish_at: new Date(startAt.getTime() - PUBLISH_BEFORE_MS),
          status: 'completed',
          created_by: shop.ownerUserId,
        };
      }),
    );
    await sql`insert into slots ${sql(rows)}`;
    const now = new Date();
    await insertBookings(
      sql,
      rows.map((slot) =>
        bookingRows({
          slot,
          customerId: customer.id,
          recordedBy: shop.ownerUserId,
          now,
          visit: 'visited',
          paymentPrefix: PAYMENT_PREFIX,
          policyVersion: 'e2e',
        }),
      ),
    );
  });
}

/**
 * 원장님 화면별 말풍선(S-412)은 이 브라우저에서 이미 본 것으로 둔다. 말풍선이 늦게 뜨면 말풍선 버튼과
 * 등록 화면 버튼이 같이 잡혀 어느 쪽을 누를지 몰라 실패한다(owner-slot.spec.ts와 같다)
 */
async function markToursSeen(context: BrowserContext, shopId: string) {
  await context.addInitScript(
    ({ key, value }) => {
      try {
        localStorage.setItem(key, value);
      } catch {
        // 저장소를 못 쓰면 말풍선이 뜬 채로 둔다
      }
    },
    {
      key: `toori:owner-tutorial:${shopId}`,
      value: JSON.stringify({ checklistHidden: false, seenTours: ['slot_single', 'slot_window'] }),
    },
  );
}

/** 샵 L에 테스트를 시작한 뒤 생긴 앞으로의 매물(화면에서 올린 것, 시작 시각 순) */
async function newSlotsOf(shopId: string) {
  const since = startedAt!;
  return withDb(
    (sql) => sql<
      { startAt: Date; menuName: string; discountRate: number; newCustomerOnly: boolean }[]
    >`
      select start_at as "startAt", menu_name as "menuName", discount_rate as "discountRate",
        new_customer_only as "newCustomerOnly"
      from slots
      where shop_id = ${shopId} and created_at >= ${since} and start_at >= ${since}
      order by start_at`,
  );
}

/** 이번 주 월요일 0시(한국 시각)의 UTC 밀리초. 일요일은 그 주의 마지막 날이다(weekStartOf와 같다) */
function weekStartOf(now: number): number {
  const kstMidnight = Math.floor((now + KST_OFFSET_MS) / DAY_MS) * DAY_MS;
  const weekday = new Date(kstMidnight).getUTCDay();
  return kstMidnight - ((weekday + 6) % 7) * DAY_MS - KST_OFFSET_MS;
}

/**
 * 이번 주(한국 시각 월~일) 안에서 권할 수 있는 시작 시각(이른 순): 지금보다 LEAD_MS 뒤부터, 30분 단위,
 * 영업시간 안에 끝까지 들어가는 시각. 샵 L은 이번 주에 다른 매물이 없어서 겹침은 보지 않는다
 */
function thisWeekStarts(hours: BusinessHours, durationMinutes: number, now: number): Date[] {
  const starts: Date[] = [];
  const weekEnd = weekStartOf(now) + WEEK_MS;
  for (let at = Math.ceil((now + LEAD_MS) / STEP_MS) * STEP_MS; at < weekEnd; at += STEP_MS) {
    const kst = new Date(at + KST_OFFSET_MS);
    const day = hours.find((h) => h.weekday === kst.getUTCDay());
    if (!day || 'closed' in day) continue;
    const startMinute = kst.getUTCHours() * 60 + kst.getUTCMinutes();
    if (startMinute >= minuteOf(day.open) && startMinute + durationMinutes <= minuteOf(day.close)) {
      starts.push(new Date(at));
    }
  }
  return starts;
}

/** 'HH:MM' → 그날 0시부터의 분 */
function minuteOf(time: string) {
  const [h, m] = time.split(':').map(Number);
  return h * 60 + m;
}

/** 권유 버튼의 날짜·시각 글자(src/lib/time.ts formatKst와 같은 모양). 예: "12/8(화) 10:00" */
function kstLabel(at: Date) {
  const kst = new Date(at.getTime() + KST_OFFSET_MS);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${kst.getUTCMonth() + 1}/${kst.getUTCDate()}(${WEEKDAYS[kst.getUTCDay()]}) ${pad(kst.getUTCHours())}:${pad(kst.getUTCMinutes())}`;
}
