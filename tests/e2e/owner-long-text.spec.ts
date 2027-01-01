import { expect, type Page, test } from '@playwright/test';

import { MENU_LIMITS } from '@/app/owner/(console)/settings/menu/menu';
import { CUSTOMER_NAME_MAX_LENGTH } from '@/server/auth/customer-name';
import { DESIGNER_NAME_MAX } from '@/server/policy/designer-name';
import { EXTRA_OPTION_NAME_MAX } from '@/server/policy/extra-options';

import { addMoneyBooking, removeMoneyBookings } from './support/money-booking';
import {
  addTestDesigner,
  insertOwnSlots,
  ownerShopId,
  removeOwnSlots,
  signInAs,
  withDb,
} from './support/seed';
import {
  fillWindow,
  insertCancelledSlot,
  openWithTempMenu,
  removeTempMenu,
} from './support/temp-menu';

// 적을 수 있는 가장 긴 서비스 이름(띄어쓰기 없음)이 원장님 화면의 칸 밖으로 나가지 않는지 (#1034 97번, SHOW-57).
// 글자 칸은 그냥 두면 가장 긴 낱말만큼 넓어져서, 매물 등록에서는 옆 서비스의 이름과 겹치고 통계 달력에서는 옆 날짜를 덮었다.
// 손님 화면은 long-text.spec.ts(SHOW-36)가 본다.
// 메뉴 목록은 서비스 이름만으로는 칸에 거의 맞아서 가장 긴 디자이너 이름도 같이 넣는다.
// 매물 등록·대시보드·메뉴 목록은 시드 샵 L에 테스트용 메뉴와 매물을 넣어 보고, 통계는 시드 원장님 A의 방문 완료 매물 하나의
// 이름만 잠깐 바꾼다. 예약 상세와 사업자 정보(#1034 118번·원-32, SHOW-59)는 샵 L에 넣은 손님 B의 예약으로 보고,
// 손님 이름과 상호만 잠깐 바꾼다. 끝나면 지우고 되돌린다
const NAME = `E2E긴이름${'가나다라마바사아자차카타파하'.repeat(3)}`.slice(0, MENU_LIMITS.name);
const DESIGNER = `E2E디자이너${'가나다라마바사아자차카타파하'}`.slice(0, DESIGNER_NAME_MAX);
const CUSTOMER = `E2E긴손님${'가나다라마바사아자차카타파하'.repeat(3)}`.slice(
  0,
  CUSTOMER_NAME_MAX_LENGTH,
);
const OPTION = `E2E긴옵션${'가나다라마바사아자차카타파하'.repeat(3)}`.slice(
  0,
  EXTRA_OPTION_NAME_MAX,
);
// 상호는 글자 수 제한이 없다
const BUSINESS = `E2E긴상호${'가나다라마바사아자차카타파하'.repeat(4)}`.slice(0, 50);
const VISITED_OWNER = 'owner-a@seed.test';
let renamed: { id: string; name: string } | null = null;
/** 잠깐 바꾼 손님 이름과 상호를 되돌리는 일 */
let undo: (() => Promise<unknown>)[] = [];

test.skip(
  ({ isMobile }) => isMobile,
  '원장님 화면의 폰 배치는 사이클 5단계에서 만들어서, 그 전까지 PC에서만 본다',
);

async function cleanUp() {
  if (renamed) {
    const { id, name } = renamed;
    await withDb((sql) => sql`update slots set menu_name = ${name} where id = ${id}`);
    renamed = null;
  }
  for (const back of undo) await back();
  undo = [];
  // 예약이 있는 매물은 예약을 먼저 지워야 지울 수 있다
  await removeMoneyBookings();
  await removeOwnSlots([NAME]);
  await removeTempMenu(NAME);
  // 메뉴가 가리키는 디자이너라 메뉴를 지운 뒤에 지운다
  await withDb((sql) => sql`delete from designers where name = ${DESIGNER}`);
}

test.beforeEach(cleanUp);
test.afterEach(cleanUp);

/** 긴 이름(서비스·디자이너·손님·옵션·상호)이 보이는 곳 중 글이 칸 밖으로 나간 곳. …으로 줄인 글과 옆으로 넘기는 칸은 일부러 그런 것이라 뺀다 */
async function namesOutsideBox(page: Page): Promise<string[]> {
  const result = await page.getByRole('main').evaluate(
    (main, names) => {
      const outside: string[] = [];
      let seen = 0;
      const walker = document.createTreeWalker(main, NodeFilter.SHOW_TEXT);
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        const value = node.nodeValue ?? '';
        if (!names.some((name) => value.includes(name))) continue;
        const range = document.createRange();
        range.selectNodeContents(node);
        const text = range.getBoundingClientRect();
        if (text.width < 2) continue;
        seen += 1;
        for (let box = node.parentElement; box && box !== main; box = box.parentElement) {
          const style = getComputedStyle(box);
          if (style.textOverflow === 'ellipsis' || /auto|scroll/.test(style.overflowX)) break;
          if (style.display === 'inline' || style.display === 'contents') continue;
          const over = Math.round(text.right - box.getBoundingClientRect().right);
          if (over > 1) {
            outside.push(`<${box.tagName.toLowerCase()}> 밖으로 ${over}px`);
            break;
          }
        }
      }
      return { seen, outside };
    },
    [NAME, DESIGNER, CUSTOMER, OPTION, BUSINESS],
  );
  expect(result.seen, '긴 이름이 보이는 곳').toBeGreaterThan(0);
  return result.outside;
}

test('가장 긴 서비스 이름이 들어도 매물 등록의 서비스 칸과 빠른 선택 버튼에서 글이 칸 밖으로 나가지 않는다', async ({
  page,
  context,
  baseURL,
}) => {
  const menu = await openWithTempMenu(context, baseURL!, { name: NAME, listPrice: 30_000 });
  // 지난 매물이 있어야 빠른 선택 버튼이 나온다. 신규 고객 전용이면 글이 가장 길다
  const slotId = await insertCancelledSlot(menu, 30);
  await withDb((sql) => sql`update slots set new_customer_only = true where id = ${slotId}`);

  await page.goto('/owner/slots/new');
  const quick = page.getByRole('region', { name: '지난 매물로 빠르게 올리기' });
  await expect(quick.getByRole('button', { name: `${NAME} · 30% · 신규 고객 전용` })).toBeVisible();
  await expect(card(page, '① 어떤 서비스를 올릴까요?')).toContainText(NAME);
  expect.soft(await namesOutsideBox(page), '한 시술').toEqual([]);

  // 시간대: ④ 확인까지 갔다가 ② 서비스로 돌아온다
  await fillWindow(page, NAME, 30);
  await expect(card(page, '④ 이대로 올릴까요?')).toContainText(NAME);
  expect.soft(await namesOutsideBox(page), '시간대 ④').toEqual([]);
  const back = page.getByRole('button', { name: '이전', exact: true });
  await back.click();
  await back.click();
  await expect(card(page, '② 어떤 서비스를 올릴까요?')).toContainText(NAME);
  expect.soft(await namesOutsideBox(page), '시간대 ②').toEqual([]);
});

test('가장 긴 서비스 이름이 들어도 대시보드와 메뉴 목록에서 글이 칸 밖으로 나가지 않는다', async ({
  page,
  context,
  baseURL,
}) => {
  const menu = await openWithTempMenu(context, baseURL!, { name: NAME, listPrice: 30_000 });
  await insertOwnSlots('owner-l@seed.test', [{ name: NAME }]);
  const { designerName, designerId } = await addTestDesigner(menu.shopId, DESIGNER);
  await withDb(
    (sql) => sql`
      update menus set designer_name = ${designerName}, designer_id = ${designerId}
      where id = ${menu.id}`,
  );
  for (const path of ['/owner', '/owner/settings/menu']) {
    await page.goto(path);
    await expect(page.getByRole('main').getByText(NAME).first()).toBeVisible();
    expect.soft(await namesOutsideBox(page), path).toEqual([]);
  }
  await expect(page.getByRole('main').getByText(DESIGNER)).toBeVisible();
});

test('가장 긴 서비스 이름이 들어도 통계 달력에서 글이 그 날짜 칸 밖으로 나가지 않는다', async ({
  page,
  context,
  baseURL,
}) => {
  const [visited] = await withDb(
    (sql) => sql<{ id: string; name: string; month: string }[]>`
      select s.id, s.menu_name as name,
        to_char(r.visit_recorded_at at time zone 'Asia/Seoul', 'YYYY-MM') as month
      from slots s join reservations r on r.slot_id = s.id
      where s.shop_id = (${ownerShopId(sql, VISITED_OWNER)}) and r.visit_result = 'visited'
      order by r.visit_recorded_at desc limit 1`,
  );
  expect(visited, '시드 원장님 A의 방문 완료 예약').toBeDefined();
  renamed = { id: visited.id, name: visited.name };
  await withDb((sql) => sql`update slots set menu_name = ${NAME} where id = ${visited.id}`);

  await signInAs(context, 'owner-a', baseURL!);
  await page.goto(`/owner/stats?month=${visited.month}`);
  await expect(page.getByRole('main').getByText(NAME)).toBeVisible();
  expect(await namesOutsideBox(page)).toEqual([]);
});

test('가장 긴 손님·서비스·옵션 이름이 들어도 예약 상세에서, 긴 상호가 들어도 사업자 정보에서 글이 칸 밖으로 나가지 않는다', async ({
  page,
  context,
  baseURL,
}) => {
  const booking = await addMoneyBooking({
    startsIn: 24 * 60,
    options: [{ id: 'e2e-long-option', name: OPTION, amount: 10_000 }],
  });
  const before = await withDb(async (sql) => {
    const [row] = await sql<{ customerId: string; customer: string; business: string }[]>`
      select c.id as "customerId", c.name as customer, h.business_name as business
      from orders o join customers c on c.id = o.customer_id, shops h
      where o.id = ${booking.orderId} and h.id = ${booking.shopId}`;
    return row;
  });
  undo = [
    () =>
      withDb(
        (sql) =>
          sql`update customers set name = ${before.customer} where id = ${before.customerId}`,
      ),
    () =>
      withDb(
        (sql) =>
          sql`update shops set business_name = ${before.business} where id = ${booking.shopId}`,
      ),
  ];
  await withDb(async (sql) => {
    await sql`update customers set name = ${CUSTOMER} where id = ${before.customerId}`;
    await sql`update shops set business_name = ${BUSINESS} where id = ${booking.shopId}`;
    await sql`update slots set menu_name = ${NAME} where id = ${booking.slotId}`;
  });

  await signInAs(context, 'owner-l', baseURL!);
  const main = page.getByRole('main');
  for (const width of [1280, 768]) {
    await page.setViewportSize({ width, height: 860 });
    await page.goto(`/owner/reservations/${booking.id}`);
    for (const name of [CUSTOMER, NAME, OPTION]) {
      await expect(main.getByText(name).first(), name).toBeVisible();
    }
    expect.soft(await namesOutsideBox(page), `예약 상세 ${width}px`).toEqual([]);
    await page.goto('/owner/settings/business');
    await expect(main.getByText(BUSINESS).first()).toBeVisible();
    expect.soft(await namesOutsideBox(page), `사업자 정보 ${width}px`).toEqual([]);
  }
});

const card = (page: Page, title: string) =>
  page.locator('[data-slot=card]').filter({ hasText: title });
