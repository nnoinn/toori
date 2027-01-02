import { expect, type Page, test } from '@playwright/test';

import { tutorialMemoryKey } from '@/app/owner/(console)/tutorial/tutorial-memory';

import { bookingRows, insertBookings } from '../../scripts/dev-db.mjs';
import { shortDate } from './support/dates';
import { addTestDesigner, ownerShopId, removeTestDesigner, signInAs, withDb } from './support/seed';

// 예약 현황(S-402, 12/21 회의): 디자이너가 할 서비스 일정이라 방문 처리 필요·예약 예정·방문 완료 예약만 보인다.
// 주 보기에서는 시간이 겹치는 예약이 칸 하나("예약 2건")이고, 누르면 그날 하루 보기에서 예약마다 나뉘어 보인다.
// 매물이 없는 시드 원장님 L(샘플 헤어 정왕, scripts/seed-data.mjs)의 지난 날에 테스트가 매물과 예약을 직접 넣고, 끝나면 모두 지운다
// (샵 L은 튜토리얼 E2E도 써서 매물이 남으면 안 된다). 예약 예정 칸은 owner-slot-edit.spec.ts가 본다
const OWNER = 'owner-l';
const OWNER_EMAIL = 'owner-l@seed.test';
const CUSTOMER_EMAIL = 'customer-b@seed.test';
const MENU = '커트';
// 첫 예약은 손님 B가 다른 사람을 예약자로 적은 예약이다(#1248). 계정의 이름·번호가 보이면 안 된다
const BOOKER = { name: '샘플 예약자', phone: '010-0000-1248' };
const PAYMENT_PREFIX = 'e2e_owner_schedule_';
const MINUTE_MS = 60 * 1000;
const DAY_MS = 24 * 60 * MINUTE_MS;
const KST_MS = 9 * 60 * MINUTE_MS;

// 그날 매물(한국 시각). 앞의 둘은 시간이 겹치고 디자이너가 다르다. 노쇼·취소·팔리지 않은 매물은 보이지 않아야 한다
const SLOTS = [
  { at: '10:00', minutes: 90, designer: '지수', status: 'reserved' },
  { at: '10:30', minutes: 60, designer: '하늘', status: 'completed', visit: 'visited' },
  { at: '13:00', minutes: 60, designer: null, status: 'completed', visit: 'no_show' },
  { at: '15:00', minutes: 60, designer: null, status: 'cancelled' },
  { at: '16:00', minutes: 60, designer: null, status: 'closed' },
  { at: '17:00', minutes: 60, designer: null, status: 'completed', visit: 'visited' },
] as const;

test.skip(
  ({ isMobile }) => isMobile,
  '원장님 화면의 폰 배치는 사이클 5단계에서 만들어서, 그 전까지 PC에서만 본다',
);

let insertedSlotIds: string[] = [];
let designerIds: string[] = [];

test.afterEach(async () => {
  const slotIds = insertedSlotIds;
  const designers = designerIds;
  insertedSlotIds = [];
  designerIds = [];
  await withDb(async (sql) => {
    const orderIds = () => sql`select id from orders where payment_id like ${`${PAYMENT_PREFIX}%`}`;
    await sql`delete from refunds where order_id in (${orderIds()})`;
    await sql`delete from reservations where order_id in (${orderIds()})`;
    await sql`delete from orders where payment_id like ${`${PAYMENT_PREFIX}%`}`;
    if (slotIds.length > 0) await sql`delete from slots where id in ${sql(slotIds)}`;
  });
  for (const id of designers) await removeTestDesigner(id);
});

test('주 보기는 겹치는 예약을 칸 하나로 보여 주고, 누르면 하루 보기에서 예약마다 나뉜다. 노쇼·취소·팔리지 않은 매물은 없다', async ({
  page,
  context,
  baseURL,
}) => {
  const dateKey = pastOpenDateKey();
  const shopId = await insertDay(dateKey);
  // 예약 상세의 말풍선(S-412)이 화면을 가리지 않게 이미 본 것으로 둔다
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
      value: JSON.stringify({ checklistHidden: false, seenTours: ['reservation_detail'] }),
    },
  );
  await signInAs(context, OWNER, baseURL!);

  // 1. 주 보기: 그날 칸은 둘. 겹치는 예약은 건수·디자이너만 적은 칸 하나이고, 처리할 예약이 있다고 알린다
  await page.goto(`/owner/schedule?view=week&date=${dateKey}`);
  await expect(page.getByRole('list', { name: '칸 색' }).getByRole('listitem')).toHaveText([
    '방문 처리 필요',
    '예약 예정',
    '방문 완료',
  ]);
  const blocks = dayBlocks(page, dateKey);
  await expect(blocks).toHaveCount(2);
  await expect(blocks.nth(0)).toHaveAccessibleName(
    '10:00~11:30, 예약 2건, 디자이너 지수, 하늘, 방문 처리 필요 1건, 하루 보기',
  );
  await expect(blocks.nth(1)).toHaveAccessibleName(`17:00~18:00, ${MENU}, 방문 완료`);

  // 2. 겹친 칸을 누르면 그날 하루 보기로 가고, 예약마다 칸이 따로다
  await blocks.nth(0).click();
  await expect(page).toHaveURL(`/owner/schedule?view=day&date=${dateKey}`);
  await expect(blocks).toHaveCount(3);
  await expect(blocks.nth(0)).toHaveAccessibleName(
    new RegExp(
      `^10:00~11:30, ${MENU}, 디자이너 지수, 예약자 ${BOOKER.name}, 방문 처리 필요, 1시간 30분 · `,
    ),
  );
  await expect(blocks.nth(1)).toHaveAccessibleName(
    new RegExp(`^10:30~11:30, ${MENU}, 디자이너 하늘, 예약자 [^,]+, 방문 완료, 1시간 · `),
  );
  const [first, second] = await Promise.all([
    blocks.nth(0).boundingBox(),
    blocks.nth(1).boundingBox(),
  ]);
  expect(first!.x + first!.width, '겹친 예약은 나란히 놓여 서로 가리지 않는다').toBeLessThanOrEqual(
    second!.x,
  );

  // 3. 예약 칸을 누르면 그 예약 상세로 간다
  await blocks.nth(0).click();
  await expect(page).toHaveURL(/\/owner\/reservations\/[0-9a-f-]+$/);
  await expect(
    page.locator('[data-slot=badge]').filter({ hasText: '방문 처리 필요' }),
  ).toBeVisible();
  // 예약자 칸도 그 예약에 적은 이름과 번호다
  const booker = page.locator('[data-tour=reservation-booker]');
  await expect(booker.getByRole('definition')).toHaveText([BOOKER.name, BOOKER.phone]);
});

/** 예약 현황에서 그 날 열의 칸들(날짜 머리의 링크는 빼고) */
function dayBlocks(page: Page, dateKey: string) {
  return page.getByRole('region', { name: shortDate(dateKey) }).getByRole('link');
}

/** 열흘 전부터 거꾸로 처음으로 휴무(월요일)가 아닌 날 */
function pastOpenDateKey(): string {
  const day = new Date(Date.now() + KST_MS - 10 * DAY_MS);
  if (day.getUTCDay() === 1) day.setTime(day.getTime() - DAY_MS);
  return day.toISOString().slice(0, 10);
}

/** SLOTS를 그날에 넣는다. 팔린 매물에는 손님 B의 결제·예약을 같이 넣는다. 샵 id를 준다 */
async function insertDay(dateKey: string): Promise<string> {
  const shop = await withDb(async (sql) => {
    const [row] = await sql<{ id: string; ownerUserId: string; customerId: string }[]>`
      select s.id, o.user_id as "ownerUserId",
        (select c.id from customers c join auth.users u on u.id = c.user_id
          where u.email = ${CUSTOMER_EMAIL}) as "customerId"
      from shops s join owners o on o.id = s.owner_id
      where s.id = (${ownerShopId(sql, OWNER_EMAIL)})`;
    return row;
  });
  expect(shop?.customerId, '시드 원장님 L의 샵과 고객 B').toBeTruthy();

  const designers = new Map<string, { designer_name: string; designer_id: string }>();
  for (const name of ['지수', '하늘']) {
    const { designerName, designerId } = await addTestDesigner(shop.id, name);
    designerIds.push(designerId);
    designers.set(name, { designer_name: designerName, designer_id: designerId });
  }

  await withDb(async (sql) => {
    const [menu] = await sql<{ id: string; serviceType: string; listPrice: number }[]>`
      select id, service_type as "serviceType", list_price as "listPrice"
      from menus where shop_id = ${shop.id} and name = ${MENU} and hidden_at is null`;
    expect(menu, `샵 L의 시드 메뉴 ${MENU}`).toBeDefined();
    const now = new Date();
    const rows = SLOTS.map(({ at, minutes, designer, status }) => {
      const startAt = new Date(`${dateKey}T${at}:00+09:00`);
      return {
        id: crypto.randomUUID(),
        shop_id: shop.id,
        menu_id: menu.id,
        service_type: menu.serviceType,
        menu_name: MENU,
        list_price: menu.listPrice,
        duration_minutes: minutes,
        discount_rate: 30,
        sale_price: Math.floor((menu.listPrice * 70) / 100),
        new_customer_only: false,
        start_at: startAt,
        end_at: new Date(startAt.getTime() + minutes * MINUTE_MS),
        publish_at: new Date(startAt.getTime() - 2 * DAY_MS),
        status,
        designer_name: null,
        designer_id: null,
        ...(designer ? designers.get(designer) : {}),
        closed_at: status === 'closed' ? startAt : null,
        close_reason: status === 'closed' ? 'mistake' : null,
        created_by: shop.ownerUserId,
      };
    });
    insertedSlotIds = rows.map((row) => row.id);
    await sql`insert into slots ${sql(rows)}`;
    await insertBookings(
      sql,
      rows.flatMap((slot, index) => {
        const spec = SLOTS[index];
        if (spec.status === 'closed') return [];
        return [
          bookingRows({
            slot,
            customerId: shop.customerId,
            recordedBy: shop.ownerUserId,
            now,
            visit: 'visit' in spec ? spec.visit : undefined,
            // 취소한 시각은 시작 하루 전
            cancelledAt: (spec.status === 'cancelled'
              ? new Date(slot.start_at.getTime() - DAY_MS)
              : null) as null,
            paymentPrefix: PAYMENT_PREFIX,
            policyVersion: 'e2e',
          }),
        ];
      }),
    );
    await sql`
      update orders set booker_name = ${BOOKER.name}, booker_phone = ${BOOKER.phone}
      where slot_id = ${rows[0].id}`;
  });
  return shop.id;
}
