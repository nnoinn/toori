import { expect, type Page, test } from './support/zz-dialog-measure';

import { ownerShopId, withDb } from './support/seed';

const HOUR_MS = 60 * 60 * 1000;

/** 로그인하지 않고 안산시 단원구를 고른다. 검색은 고른 동네 안에서만 찾는다 */
async function enterDanwon(page: Page) {
  await page.goto('/');
  await page.getByRole('link', { name: '로그인 없이 둘러보기' }).click();
  await page.getByRole('button', { name: '동네 고르기' }).click();
  await page
    .getByRole('region', { name: '지금 영업하는 동네' })
    .getByRole('button', { name: '안산시 단원구' })
    .click();
}

// 검색(C-210). 홈 동네 바의 검색 칸 → 매물 목록에서 맞는 매물만 → 결과가 없을 때 → 최근 검색어로 다시 찾기 → 검색어 지우기.
// 시드 샵(scripts/seed-data.mjs): 안산시 단원구에 "샘플 헤어 중앙역점"·"샘플 네일 중앙역점"과 이름이 다른 "샘플 헤어 초지"가 있다
test('홈 검색 칸에서 샵 이름으로 찾으면 매물 목록에 그 샵 매물만 나오고, 최근 검색어로 다시 찾을 수 있다', async ({
  page,
}) => {
  await enterDanwon(page);

  // 홈 검색 칸(PC는 동네 바 가운데, 폰은 바 아래. 화면 크기마다 하나만 보인다)
  const box = page.getByRole('searchbox', { name: '샵·메뉴·디자이너 이름으로 매물 찾기' });
  await box.fill('중앙역');
  await box.press('Enter');
  await expect(page).toHaveURL(/\/home\/list\?q=/);
  expect(new URL(page.url()).searchParams.get('q')).toBe('중앙역');

  const list = page.getByRole('region', { name: '매물 목록' });
  await expect(list.getByRole('heading', { level: 1 })).toContainText("'중앙역' 매물");
  await expect(list.getByText('샘플 헤어 중앙역점').first()).toBeVisible();
  // 같은 동네라도 이름이 맞지 않는 샵은 빠진다
  await expect(list.getByText('샘플 헤어 초지')).toHaveCount(0);

  // 결과가 없으면 빈 화면(C-208 모양)
  await box.fill('없는샵이름');
  await box.press('Enter');
  await expect(list.getByText("'없는샵이름'에 맞는 매물이 없어요")).toBeVisible();

  // 칸을 누르면 이 기기의 최근 검색어가 보이고, 누르면 다시 찾는다
  await box.click();
  await page
    .getByRole('list', { name: '최근 검색어' })
    .getByRole('button', { name: '중앙역', exact: true })
    .click();
  await expect.poll(() => new URL(page.url()).searchParams.get('q')).toBe('중앙역');
  await expect(list.getByText('샘플 헤어 중앙역점').first()).toBeVisible();

  // 검색어 지우기: 검색만 풀고 동네 매물 목록으로
  await list.getByRole('link', { name: '검색어 지우기' }).click();
  await expect(page).toHaveURL(/\/home\/list$/);
});

// 비슷한 결과(C-210, 12/22 nnoinn). 매물 셋을 직접 넣고 본다. 시드 매물은 앞에서 도는 테스트가 예약·취소해서 남아 있다고 믿을 수 없다
// (처음에는 시드의 '전체 염색'을 찾았는데, 원장님 사정 취소 테스트가 그 매물을 먼저 써서 실패했다). 넣은 매물은 앞뒤로 지운다.
// 샵은 "샘플 헤어 초지"(단원구)다. 염색·펌 메뉴가 있고, 이 샵의 설정을 바꾸는 테스트가 없다
const SHOP_OWNER_EMAIL = 'owner-g@seed.test';
/** '뿌염'에 딱 맞는 매물(뿌염 = 뿌리 염색) */
const ROOT_COLOR = 'E2E 뿌리 염색';
/** 이름에 뿌염이 없는 염색 매물. '뿌염'의 비슷한 결과다 */
const FULL_COLOR = 'E2E 전체 염색';
/** 이름에 볼륨매직이 없는 펌 매물. '볼륨매직'의 비슷한 결과다 */
const PERM = 'E2E 디자인 펌';
// 그 샵의 시드 매물(2·9·40시간 뒤)·시간대(13~16시간 뒤)나 서로와 시간이 겹치지 않게 둔다(같은 시간 묶음, S-110)
const OWN_SLOTS = [
  { name: ROOT_COLOR, serviceType: 'color', hoursLater: 20 },
  { name: FULL_COLOR, serviceType: 'color', hoursLater: 23 },
  { name: PERM, serviceType: 'perm', hoursLater: 26 },
];

async function insertOwnSlots() {
  await withDb(async (sql) => {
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
      where m.shop_id = (${ownerShopId(sql, SHOP_OWNER_EMAIL)})`;
    const now = Date.now();
    const rows = OWN_SLOTS.map(({ name, serviceType, hoursLater }) => {
      const menu = menus.find((item) => item.serviceType === serviceType);
      if (!menu) throw new Error(`샘플 헤어 초지에 ${serviceType} 메뉴가 없어요`);
      const startAt = new Date(Math.ceil((now + hoursLater * HOUR_MS) / HOUR_MS) * HOUR_MS);
      return {
        id: crypto.randomUUID(),
        shop_id: menu.shopId,
        menu_id: menu.id,
        service_type: serviceType,
        menu_name: name,
        list_price: menu.listPrice,
        duration_minutes: menu.minutes,
        discount_rate: 30,
        sale_price: Math.floor((menu.listPrice * 70) / 100),
        new_customer_only: false,
        start_at: startAt,
        end_at: new Date(startAt.getTime() + menu.minutes * 60 * 1000),
        publish_at: new Date(now - HOUR_MS),
        status: 'published',
        created_by: menu.ownerUserId,
      };
    });
    await sql`insert into slots ${sql(rows)}`;
  });
}

async function removeOwnSlots() {
  const names = OWN_SLOTS.map(({ name }) => name);
  await withDb(
    (sql) => sql`
      delete from slots
      where shop_id = (${ownerShopId(sql, SHOP_OWNER_EMAIL)}) and menu_name in ${sql(names)}`,
  );
}

test.describe('비슷한 결과', () => {
  test.beforeEach(async () => {
    await removeOwnSlots();
    await insertOwnSlots();
  });
  test.afterEach(removeOwnSlots);

  test('딱 맞는 매물 아래에 비슷한 결과를 나눠 보여 주고, 딱 맞는 매물이 없으면 한 줄로 알려 준다', async ({
    page,
  }) => {
    await enterDanwon(page);
    const box = page.getByRole('searchbox', { name: '샵·메뉴·디자이너 이름으로 매물 찾기' });
    const list = page.getByRole('region', { name: '매물 목록' });
    const title = list.getByRole('heading', { level: 1 });
    const similar = list.getByRole('region', { name: '비슷한 결과' });

    // '뿌염' = '뿌리 염색'은 위에만, 이름에 뿌염이 없는 염색 매물은 아래 '비슷한 결과'에만 나온다.
    // 넣은 매물마다 목록 전체에 한 번만 나오니, 비슷한 결과 안의 개수를 보면 위인지 아래인지 알 수 있다
    await box.fill('뿌염');
    await box.press('Enter');
    await expect(title).toContainText("'뿌염' 매물");
    await expect(similar.getByText(FULL_COLOR)).toHaveCount(1);
    await expect(list.getByText(FULL_COLOR)).toHaveCount(1);
    await expect(list.getByText(ROOT_COLOR)).toHaveCount(1);
    await expect(similar.getByText(ROOT_COLOR)).toHaveCount(0);
    // 다른 종류(펌)는 어디에도 나오지 않는다
    await expect(list.getByText(PERM)).toHaveCount(0);

    // 딱 맞는 매물이 없으면 빈 화면 대신 한 줄로 알려 주고, 같은 종류(펌)의 매물을 보여 준다. 제목의 매물 수에는 세지 않는다
    await box.fill('볼륨매직');
    await box.press('Enter');
    await expect(list.getByText("'볼륨매직'에 딱 맞는 매물은 없어요.")).toBeVisible();
    await expect(title).toContainText("'볼륨매직' 매물 0개");
    await expect(similar.getByText(PERM)).toHaveCount(1);
    await expect(similar.getByText(FULL_COLOR)).toHaveCount(0);
  });
});
