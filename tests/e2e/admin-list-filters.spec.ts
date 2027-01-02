import { expect, test } from '@playwright/test';

import { ownerShopId, signInAs, withDb } from './support/seed';

// 운영자 목록의 거르기와 정렬(#1075, OPS-50·58): 검색어와 기간·지역을 한 번에 보내고, 표 제목을 눌러 정렬하고, 쪽을 넘겨도 그대로다.
// 조건마다 무엇이 나오는지는 src/app/admin/reservations/queries.db.test.ts가 본다. 여기서는 화면이 이어지는지만 본다.
// 입점 승인을 기다리는 시드 샵 B(상록구)에 마감된 매물 22개를 DB에 바로 넣고 끝나면 지운다(손님과 원장님 화면에는 나오지 않는다)
const OWNER_EMAIL = 'owner-b@seed.test';
/** 하루에 21개(두 쪽), 다음 날에 1개 */
const ON_DAY = 21;
const DAY = '2026-11-20';

// 운영자 화면은 PC만 만든다(11/26 nnoinn, #592 3차 폰 크기 실행에서 건너뛴다)
test.skip(({ isMobile }) => isMobile, '운영자 화면은 PC만 만든다');

/** 판매가가 9,000원씩 커지는 매물 22개. 가장 비싼 것만 다음 날이다 */
function insertSlots(menuName: string) {
  return withDb(
    (sql) => sql`
      insert into slots (shop_id, menu_id, service_type, menu_name, list_price, duration_minutes, discount_rate,
        sale_price, new_customer_only, start_at, end_at, publish_at, status, close_reason, closed_at, created_by)
      select m.shop_id, m.id, m.service_type, ${menuName}, n * 10000, 60, 10, n * 9000, false,
        t.start_at, t.start_at + interval '1 hour', t.start_at - interval '1 day', 'closed', 'other',
        t.start_at - interval '1 hour', o.user_id
      from generate_series(1, ${ON_DAY + 1}) n
      cross join lateral (
        select (${`${DAY} 10:00+09`})::timestamptz + case when n > ${ON_DAY} then interval '1 day' else interval '0' end as start_at
      ) t
      join menus m on m.shop_id = (${ownerShopId(sql, OWNER_EMAIL)})
      join shops s on s.id = m.shop_id
      join owners o on o.id = s.owner_id`,
  );
}

test('운영자가 매물 목록에서 검색어와 기간, 지역을 한 번에 거르고 표 제목으로 정렬한다. 쪽을 넘겨도 그대로이고, 거르기만 지울 수 있다', async ({
  page,
  context,
  baseURL,
}) => {
  const menuName = `E2E거르기${Date.now()}`;
  await insertSlots(menuName);

  try {
    await signInAs(context, 'admin-a', baseURL!);
    const main = page.getByRole('main');
    const search = main.getByRole('textbox', { name: '매물·예약 검색' });
    const from = main.getByLabel('서비스 날 시작');
    const to = main.getByLabel('서비스 날 끝');
    const region = main.getByLabel('지역');
    const firstRowCell = (text: string) =>
      main.locator('tbody tr').first().getByRole('cell', { name: text, exact: true });
    const saleHead = main.getByRole('columnheader', { name: '판매가' });

    // 1. 검색어를 적고 [검색]을 누르지 않은 채 기간과 지역을 골라 [보기]를 눌러도 셋 다 걸린다
    await page.goto('/admin/reservations?tab=slots');
    await search.fill(menuName);
    await from.fill(DAY);
    await to.fill(DAY);
    await region.selectOption({ label: '안산시 상록구' });
    await main.getByRole('button', { name: '보기', exact: true }).click();
    await expect(main.getByText(`모두 ${ON_DAY}건`)).toBeVisible();
    await expect(search).toHaveValue(menuName);
    await expect(region.locator('option:checked')).toHaveText('안산시 상록구');

    // 2. 판매가를 누르면 비싼 것부터, 한 번 더 누르면 싼 것부터
    await saleHead.getByRole('link').click();
    await expect(saleHead).toHaveAttribute('aria-sort', 'descending');
    await expect(firstRowCell('189,000원')).toBeVisible();
    await saleHead.getByRole('link').click();
    await expect(saleHead).toHaveAttribute('aria-sort', 'ascending');
    await expect(firstRowCell('9,000원')).toBeVisible();

    // 3. 쪽을 넘겨도 거르기와 정렬이 그대로다. 마지막 한 줄은 그날 가장 비싼 매물이다
    await main
      .getByRole('navigation', { name: '쪽 번호' })
      .getByRole('link', { name: '2쪽' })
      .click();
    await expect(main.locator('tbody tr')).toHaveCount(1);
    await expect(firstRowCell('189,000원')).toBeVisible();
    await expect(from).toHaveValue(DAY);

    // 4. [거르기 지우기]는 기간과 지역만 지운다. 검색어와 정렬은 그대로이고 1쪽부터 다시 본다
    await main.getByRole('link', { name: '거르기 지우기' }).click();
    await expect(main.getByText(`모두 ${ON_DAY + 1}건`)).toBeVisible();
    await expect(from).toHaveValue('');
    await expect(region).toHaveValue('');
    await expect(search).toHaveValue(menuName);
    await expect(saleHead).toHaveAttribute('aria-sort', 'ascending');
    await expect(main.locator('tbody tr')).toHaveCount(20);
    await expect(main.getByRole('link', { name: '거르기 지우기' })).toHaveCount(0);
  } finally {
    await withDb((sql) => sql`delete from slots where menu_name = ${menuName}`);
  }
});

test('운영자가 입점 승인 목록을 업종과 지역으로 거르고, 탭을 바꿔도 고른 조건이 남는다. 심사 시각 정렬은 승인 대기에는 없다', async ({
  page,
  context,
  baseURL,
}) => {
  // 입점 승인을 기다리는 시드 샵 B
  const [shop] = await withDb(
    (sql) => sql<{ name: string; category: string }[]>`
      select name, category from shops where id = (${ownerShopId(sql, OWNER_EMAIL)})`,
  );
  const otherCategory = shop.category === 'hair' ? 'nail_lash' : 'hair';

  await signInAs(context, 'admin-a', baseURL!);
  const main = page.getByRole('main');
  const search = main.getByRole('textbox', { name: '입점 승인 검색' });
  const category = main.getByLabel('업종');
  const region = main.getByLabel('지역');
  const show = main.getByRole('button', { name: '보기', exact: true });
  const reviewedHead = main.getByRole('columnheader', { name: '심사 시각' });
  const shopRow = main.getByRole('link', { name: `${shop.name} 심사 화면` });

  // 1. 검색어를 적고 [검색]을 누르지 않은 채 업종과 지역을 골라 [보기]를 눌러도 셋 다 걸린다
  await page.goto('/admin/shops');
  await search.fill(shop.name);
  await category.selectOption(shop.category);
  await region.selectOption({ label: '안산시 상록구' });
  await show.click();
  await expect(main.getByText('찾은 1곳')).toBeVisible();
  await expect(shopRow).toBeVisible();
  await expect(main.getByRole('link', { name: '신청 시각' })).toBeVisible();
  await expect(reviewedHead.getByRole('link')).toHaveCount(0);

  // 2. [전체]로 옮겨도 검색어와 거르기가 남고, 거기서는 심사 시각으로 정렬한다
  await main.getByRole('link', { name: '전체', exact: true }).click();
  await reviewedHead.getByRole('link').click();
  await expect(reviewedHead).toHaveAttribute('aria-sort', 'descending');
  await expect(search).toHaveValue(shop.name);
  await expect(category).toHaveValue(shop.category);
  await expect(shopRow).toBeVisible();

  // 3. 다른 업종을 고르면 나오지 않고, [거르기 지우기]를 누르면 검색어만 남아서 다시 나온다
  await category.selectOption(otherCategory);
  await show.click();
  // [보기]는 화면을 새로 연다. 여는 사이에는 줄이 없으니 안내가 뜬 것을 먼저 본다
  await expect(main.getByText(`'${shop.name}'에 맞는 샵이 없어요`)).toBeVisible();
  await expect(shopRow).toHaveCount(0);
  await main.getByRole('link', { name: '거르기 지우기' }).click();
  await expect(shopRow).toBeVisible();
  await expect(region).toHaveValue('');
  await expect(search).toHaveValue(shop.name);
  await expect(reviewedHead).toHaveAttribute('aria-sort', 'descending');
});
