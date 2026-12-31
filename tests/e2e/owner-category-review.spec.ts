import { expect, test } from '@playwright/test';

import { ownerShopId, signInAs, withDb } from './support/seed';

// 업종을 바꾸면 다시 심사(A-115, AIREVIEW-13). 승인된 샵의 원장님이 업종을 바꾸면 확인 창이 메뉴 초기화·다시 심사·승인될 때까지
// 막히는 것을 알리고, 바꾼 뒤에는 승인 대기로 돌아가 손님에게 보이지 않고 매물을 올릴 수 없다. 지난 예약은 예약 현황에서 본다.
// E2E에는 AI 키가 없어서(tests/e2e/setup/local-supabase.mjs BLANK_KEYS) 심사는 늘 '운영자 확인'이고, 상태는 승인 대기 그대로다.
// 매물이 없는 시드 원장님 L의 샵에서 본다(매물이 있으면 업종을 바꿀 수 없다). [취소]하면 그대로인 것은 owner-shop-info.spec.ts가 본다.
// 샵 L은 다른 원장님 E2E도 쓴다. 끝나면 업종·입점 상태·메뉴를 처음 값으로 돌리고 이 테스트가 만든 심사 기록을 지운다.
// 샵 작업 기록(shop_actions)은 지울 수 없어서 남지만, 승인된 샵의 화면은 이 기록을 보지 않는다
const OWNER = 'owner-l';
const OWNER_EMAIL = 'owner-l@seed.test';

/** 되돌릴 값. 시각은 DB의 마이크로초까지 그대로 되돌리려고 글자로 둔다 */
type ShopBefore = {
  id: string;
  category: string;
  status: string;
  appliedAt: string;
  reviewedAt: string | null;
  reviewedBy: string | null;
  menuIds: string[];
};

test.skip(
  ({ isMobile }) => isMobile,
  '원장님 화면의 폰 배치는 사이클 5단계에서 만들어서, 그 전까지 PC에서만 본다',
);

let before: ShopBefore | undefined;

test.beforeEach(async () => {
  before = await readShop();
  expect(before, '시드 샵 L').toMatchObject({ category: 'hair', status: 'approved' });
  expect(before.menuIds.length, '시드 샵 L 메뉴').toBeGreaterThan(0);
});

test.afterEach(async () => {
  if (!before) return;
  await restoreShop(before);
  before = undefined;
});

test('원장님이 업종을 바꾸면 확인 창이 다시 심사를 알리고, 승인될 때까지 손님에게 보이지 않고 매물을 올릴 수 없으며 예약 현황은 볼 수 있다', async ({
  page,
  context,
  browser,
  baseURL,
}) => {
  const { id: shopId, menuIds } = before!;
  await signInAs(context, OWNER, baseURL!);

  // 1. 확인 창: 메뉴 초기화, 다시 심사, 승인될 때까지 막히는 것
  await page.goto('/owner/settings/shop');
  await page.getByRole('group', { name: '업종' }).getByText('네일·속눈썹', { exact: true }).click();
  await page.getByRole('button', { name: '저장', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('heading', { name: '업종을 정말 변경할까요?' })).toBeVisible();
  await expect(dialog.getByRole('listitem')).toHaveText([
    '등록한 메뉴가 모두 초기화돼요',
    '새 업종으로 입점 심사를 다시 받아요',
    '승인될 때까지 손님에게 샵이 보이지 않고 매물을 올릴 수 없어요',
  ]);
  await dialog.getByRole('button', { name: '변경하기', exact: true }).click();
  await expect(
    dialog.getByRole('heading', { name: `메뉴 ${menuIds.length}개가 초기화돼요` }),
  ).toBeVisible();
  await dialog.getByRole('button', { name: '초기화하고 변경하기' }).click();

  // 2. 저장 뒤 안내와 DB: 승인 대기, 새 업종, 빈 메뉴판
  await expect(
    page.getByText('입점 심사를 다시 받고 있어요. 결과는 알림으로 알려 드려요.'),
  ).toBeVisible();
  expect(await readShop()).toMatchObject({
    category: 'nail_lash',
    status: 'pending',
    menuIds: [],
  });
  // 저장이 끝난 뒤 새 업종으로 심사한다
  await expect.poll(() => newReviewsOf(before!)).toEqual(['needs_admin']);

  // 3. 손님 샵 프로필은 열리지 않는다(로그인하지 않은 손님)
  const guest = await browser.newContext();
  const guestPage = await guest.newPage();
  await expect(async () => {
    await guestPage.goto(`/shops/${shopId}`);
    await expect(guestPage.getByText('샵을 찾을 수 없어요').first()).toBeVisible({
      timeout: 2_000,
    });
  }).toPass({ timeout: 15_000 });
  await guest.close();

  // 4. 매물 등록은 막히고 까닭이 보인다
  await page.goto('/owner/slots/new');
  await expect(page.getByText('입점 승인 후에 매물을 올릴 수 있어요')).toBeVisible();
  await expect(page.getByText('업종을 바꿔서 입점 심사를 다시 받고 있어요.')).toBeVisible();

  // 5. 대시보드: 처음 신청과 다른 안내, 지난 예약은 예약 현황에서
  await page.goto('/owner');
  await expect(page.getByText('업종을 바꿔서 입점 심사를 다시 받고 있어요')).toBeVisible();
  await expect(page.getByText('입점 승인을 기다리고 있어요')).toHaveCount(0);
  await page.getByRole('main').getByRole('link', { name: '예약 현황', exact: true }).click();
  await expect(page).toHaveURL(/\/owner\/schedule/);
  await expect(page.getByRole('heading', { name: '예약 현황', level: 1 })).toBeVisible();
});

/** 샵 L의 업종·입점 상태와 숨기지 않은 메뉴 */
async function readShop(): Promise<ShopBefore> {
  return withDb(async (sql) => {
    const [row] = await sql<ShopBefore[]>`
      select id, category, status, applied_at::text as "appliedAt",
        reviewed_at::text as "reviewedAt", reviewed_by as "reviewedBy",
        array(select m.id::text from menus m where m.shop_id = shops.id and m.hidden_at is null
          order by m.sort_order, m.created_at) as "menuIds"
      from shops where id = (${ownerShopId(sql, OWNER_EMAIL)})`;
    expect(row, '시드 원장님 L의 샵').toBeDefined();
    return row;
  });
}

/** 이 테스트가 업종을 바꿔서 생긴 심사 결과(테스트 전 신청 시각의 기록은 뺀다) */
async function newReviewsOf(shop: ShopBefore): Promise<string[]> {
  return withDb(async (sql) => {
    const rows = await sql<{ result: string }[]>`
      select result from shop_reviews
      where shop_id = ${shop.id} and applied_at <> ${shop.appliedAt}::text::timestamptz`;
    return rows.map((row) => row.result);
  });
}

/** 업종·입점 상태·메뉴를 처음 값으로 돌리고, 새로 생긴 심사 기록을 지운다 */
async function restoreShop(shop: ShopBefore) {
  await withDb(async (sql) => {
    await sql`
      update shops
      set category = ${shop.category}, status = ${shop.status},
        applied_at = ${shop.appliedAt}::text::timestamptz,
        reviewed_at = ${shop.reviewedAt}::text::timestamptz, reviewed_by = ${shop.reviewedBy}
      where id = ${shop.id}`;
    await sql`
      update menus set hidden_at = null
      where shop_id = ${shop.id} and id = any(${shop.menuIds}::uuid[])`;
    await sql`
      delete from shop_reviews
      where shop_id = ${shop.id} and applied_at <> ${shop.appliedAt}::text::timestamptz`;
  });
}
