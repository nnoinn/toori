import { expect, type Page, test } from './support/zz-dialog-measure';

import {
  holdAs,
  ownerShopId,
  releaseHoldsOf,
  reservableSeedSlotIds,
  signInAs,
  withDb,
} from './support/seed';

// 공유받은 매물 링크나 열어 둔 화면에서 [예약하기]를 눌렀는데 바로 예약할 수 없을 때(손 점검 32·34·35번, #1012).
// 막는 규칙은 DB 테스트가 보고, 여기서는 왜 안 되는지나 갈 길이 화면에 보이는지 본다.
// 매물은 직접 넣고 앞뒤로 지운다(시드 매물은 앞에서 도는 테스트가 써서 없을 수 있다)
const HOUR = 60 * 60 * 1000;
const OWN_NAMES = ['E2E 공유 링크 1', 'E2E 공유 링크 2'];

/** 그 시드 샵에 하루 뒤 같은 시각의 매물을 count개 넣는다(서비스는 서로 다르다, 디자이너는 비어 있다). 넣은 매물 id를 돌려준다 */
async function insertOwnSlots(
  ownerEmail: string,
  count: 1 | 2,
  { newCustomerOnly = false } = {},
): Promise<string[]> {
  return withDb(async (sql) => {
    const menus = await sql<
      {
        id: string;
        shopId: string;
        ownerUserId: string;
        serviceType: string;
        listPrice: number;
        minutes: number;
      }[]
    >`
      select m.id, m.shop_id as "shopId", o.user_id as "ownerUserId", m.service_type as "serviceType",
        m.list_price as "listPrice", m.duration_minutes as minutes
      from menus m
      join shops s on s.id = m.shop_id
      join owners o on o.id = s.owner_id
      where m.shop_id = (${ownerShopId(sql, ownerEmail)}) and m.hidden_at is null
      order by m.sort_order
      limit ${count}`;
    expect(menus, `${ownerEmail} 샵의 메뉴`).toHaveLength(count);
    const startAt = new Date(Math.ceil((Date.now() + 23 * HOUR) / HOUR) * HOUR);
    const rows = menus.map((menu, index) => ({
      id: crypto.randomUUID(),
      shop_id: menu.shopId,
      menu_id: menu.id,
      service_type: menu.serviceType,
      menu_name: OWN_NAMES[index],
      list_price: menu.listPrice,
      duration_minutes: menu.minutes,
      discount_rate: 30,
      sale_price: Math.floor((menu.listPrice * 70) / 100),
      new_customer_only: newCustomerOnly,
      start_at: startAt,
      end_at: new Date(startAt.getTime() + menu.minutes * 60 * 1000),
      publish_at: new Date(Date.now() - HOUR),
      status: 'published',
      created_by: menu.ownerUserId,
    }));
    await sql`insert into slots ${sql(rows)}`;
    return rows.map(({ id }) => id);
  });
}

async function removeOwnSlots() {
  await withDb((sql) => sql`delete from slots where menu_name in ${sql(OWN_NAMES)}`);
}

test.beforeEach(removeOwnSlots);
test.afterEach(removeOwnSlots);

const reserveButton = (page: Page) => page.getByRole('button', { name: '예약하기', exact: true });

/** [예약하기]를 눌러 고객 로그인 화면까지. 화면이 막 열려 아직 동작하기 전에 누르면 클릭이 사라질 때가 있어서 열릴 때까지 다시 누른다 */
async function reserveToLogin(page: Page, slotId: string) {
  await expect(async () => {
    if (await reserveButton(page).isVisible()) await reserveButton(page).click({ timeout: 1000 });
    await expect(page).toHaveURL(new RegExp(`/login\\?mode=customer&next=%2Fslots%2F${slotId}$`), {
      timeout: 3000,
    });
  }).toPass();
}

test('신규 고객 전용 매물: 로그인하지 않고 [예약하기]를 누른 뒤 그 샵을 이용한 적 있는 손님으로 로그인하면, 예약되지 않고 매물 목록으로 가는 길이 보인다', async ({
  page,
  context,
  baseURL,
}) => {
  // 시드 고객 B는 원장님 D 샵을 이용한 적이 있다(scripts/seed-data.mjs)
  const [slotId] = await insertOwnSlots('owner-d@seed.test', 1, { newCustomerOnly: true });
  await page.goto(`/slots/${slotId}`);
  await reserveToLogin(page, slotId);

  // 로그인을 마치면 보던 매물(next)로 돌아온다
  await signInAs(context, 'customer-b', baseURL!);
  await page.goto(`/slots/${slotId}`);
  await expect(page.getByText('매물을 찾을 수 없어요', { exact: true })).toBeVisible();
  await expect(page.getByRole('link', { name: '매물 목록 보기' })).toHaveAttribute(
    'href',
    '/home/list',
  );
  await expect(reserveButton(page)).toHaveCount(0);
});

test('원장님으로 로그인한 브라우저: [예약하기]를 누르면 고객으로 계속하라고 안내하고, 누르면 보던 매물로 돌아온다', async ({
  page,
  context,
  baseURL,
}) => {
  await signInAs(context, 'customer-b', baseURL!, { mode: 'owner' });
  const [slotId] = await reservableSeedSlotIds();
  expect(slotId, '예약할 수 있는 시드 매물').toBeDefined();
  await page.goto(`/slots/${slotId}`);
  await reserveToLogin(page, slotId);
  await expect(page.getByRole('radio', { name: '고객', exact: true })).toBeChecked();

  await page.getByRole('button', { name: '고객으로 계속하기' }).click();
  await expect(page).toHaveURL(new RegExp(`/slots/${slotId}$`));
  await expect(reserveButton(page)).toBeEnabled();
});

test('같은 시간 매물: 열어 둔 사이 다른 손님이 같은 시간의 다른 매물을 결제하기 시작했으면, 막고 다른 고객이 결제 중이라고 알린다', async ({
  page,
  context,
  baseURL,
}) => {
  // 디자이너가 비어 있는 매물은 그 샵의 같은 시간 매물과 모두 묶인다(S-110)
  const [taken, mine] = await insertOwnSlots('owner-g@seed.test', 2);
  await signInAs(context, 'customer-c', baseURL!);
  try {
    await page.goto(`/slots/${mine}`);
    await expect(reserveButton(page)).toBeEnabled();

    await holdAs('customer-b', taken);
    const blocked = page.getByRole('button', { name: '다른 고객이 결제 중이에요' });
    await expect(async () => {
      if (await reserveButton(page).isVisible()) await reserveButton(page).click({ timeout: 1000 });
      await expect(blocked).toBeDisabled({ timeout: 3000 });
    }).toPass();
    await expect(page).toHaveURL(new RegExp(`/slots/${mine}$`));
  } finally {
    await releaseHoldsOf('customer-b');
    await releaseHoldsOf('customer-c');
  }
});
