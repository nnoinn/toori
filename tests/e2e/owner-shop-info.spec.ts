import { type BrowserContext, expect, type Page, test } from '@playwright/test';

import { tutorialMemoryKey } from '@/app/owner/(console)/tutorial/tutorial-memory';

import { ownerShopId, signInAs, withDb } from './support/seed';

// 매장 설정 > 샵 정보(S-103·S-105, SHOW-20). 원장님이 전화번호·상세 주소·샵 소개를 고쳐 저장하면 손님 샵 프로필에 그대로 보이고,
// 틀린 전화번호는 막는다. 연결이 끊긴 채 저장하면 적은 값을 두고 다시 누르라고 안내한다. 업종을 바꾸려 하면 두 단계 확인("정말 변경할까요?" → "메뉴 N개가 초기화돼요")을 거치고 [취소]하면 아무것도 바뀌지 않는다.
// 영업시간은 owner-shop-hours.spec.ts가 본다. 도로명 주소는 바꾸지 않는다(바꾸면 카카오 좌표 변환을 불러서 E2E에서는 저장되지 않는다).
// 매물이 없는 시드 원장님 L(샘플 헤어 정왕, scripts/seed-data.mjs)에서 본다. 시흥시 샵이라 고객 목록에는 나오지 않지만 샵 프로필은 주소로 열린다.
// 샵 L은 다른 원장님 E2E도 쓴다. E2E는 하나씩 차례로 돌고(playwright.config.ts workers 1), 끝나면 고친 칸을 처음 값으로 돌린다
const OWNER = 'owner-l';
const OWNER_EMAIL = 'owner-l@seed.test';
const PHONE_INPUT = '0315551234';
const PHONE_SAVED = '031-555-1234';
const DETAIL = 'E2E 3층 301호';
const ABOUT = 'E2E 샵 소개: 커트·펌 상담 후 시술해요';

type ShopRow = {
  category: string;
  phone: string;
  addressDetail: string | null;
  description: string | null;
};

// 원장님 화면의 폰 배치는 사이클 5단계에서 만들어서, 그 전까지 PC에서만 본다(#592 3차 폰 크기 실행에서 건너뛴다)
test.skip(
  ({ isMobile }) => isMobile,
  '원장님 화면의 폰 배치는 사이클 5단계에서 만들어서, 그 전까지 PC에서만 본다',
);

// 시작할 때의 샵 L 값. 끝나면 이 값으로 돌린다
let original: ShopRow | null = null;
test.afterEach(async () => {
  if (!original) return;
  const before = original;
  await withDb(async (sql) => {
    await sql`
      update shops
      set category = ${before.category}, phone = ${before.phone},
        address_detail = ${before.addressDetail}, description = ${before.description}
      where id = (${ownerShopId(sql, OWNER_EMAIL)})`;
  });
});

test('원장님이 고친 전화번호·상세 주소·샵 소개는 손님 샵 프로필에 보이고, 틀린 전화번호는 막으며, 업종 변경은 두 단계 확인에서 [취소]하면 그대로다', async ({
  page,
  context,
  browser,
  baseURL,
}) => {
  const shopId = await readShopId();
  original = await shopOf(shopId);
  expect(original.category, '시드 샵 L 업종').toBe('hair');
  const menusBefore = await menuIdsOf(shopId);
  expect(menusBefore.length, '시드 샵 L 메뉴').toBeGreaterThan(0);
  await markToursSeen(context, shopId);
  await signInAs(context, OWNER, baseURL!);

  await page.goto('/owner/settings/shop');
  const save = page.getByRole('button', { name: '저장', exact: true });
  const phone = page.getByLabel('전화번호', { exact: true });

  // 1. 틀린 전화번호는 저장하지 않는다
  await phone.fill('12345');
  await save.click();
  await expect(page.getByText('전화번호를 확인해 주세요. 예: 031-123-4567')).toBeVisible();
  await expect(page.getByText('저장했어요')).toHaveCount(0);
  expect((await shopOf(shopId)).phone).toBe(original.phone);

  // 2. 전화번호(하이픈 없이)·상세 주소·샵 소개를 고쳐 저장 → 전화번호는 하이픈 넣은 모양으로 저장하고 칸도 그 모양이 된다
  await phone.fill(PHONE_INPUT);
  await page.getByLabel('상세 주소', { exact: true }).fill(DETAIL);
  await page.getByLabel('고객에게 보여줄 샵 소개').fill(ABOUT);
  // 연결이 끊긴 채 [저장]하면 적은 값은 그대로 두고 다시 누르라고 안내한다. 연결된 뒤 다시 누르면 저장된다
  await context.setOffline(true);
  await save.click();
  await expect(
    page.getByText('결과를 받지 못했어요. 연결을 확인하고 다시 눌러 주세요'),
  ).toBeVisible();
  await expect(page.getByLabel('고객에게 보여줄 샵 소개')).toHaveValue(ABOUT);
  await context.setOffline(false);
  await save.click();
  await expect(page.getByText('저장했어요')).toBeVisible();
  await expect(phone).toHaveValue(PHONE_SAVED);
  await expect
    .poll(() => shopOf(shopId))
    .toEqual({ category: 'hair', phone: PHONE_SAVED, addressDetail: DETAIL, description: ABOUT });

  // 새로 열어도 저장한 값이다
  await page.reload();
  await expect(phone).toHaveValue(PHONE_SAVED);
  await expect(page.getByLabel('상세 주소', { exact: true })).toHaveValue(DETAIL);
  await expect(page.getByLabel('고객에게 보여줄 샵 소개')).toHaveValue(ABOUT);

  // 3. 손님 샵 프로필(로그인하지 않은 손님): 샵 정보에 소개·전화번호, 위치에 상세 주소
  const guest = await browser.newContext();
  const guestPage = await guest.newPage();
  await expect(async () => {
    await guestPage.goto(`/shops/${shopId}`);
    await expect(section(guestPage, 'shop-about')).toContainText(ABOUT, { timeout: 2_000 });
  }).toPass({ timeout: 15_000 });
  await expect(section(guestPage, 'shop-about').locator('a[href^="tel:"]')).toContainText(
    PHONE_SAVED,
  );
  await expect(section(guestPage, 'shop-location')).toContainText(DETAIL);
  await guest.close();

  // 4. 업종을 네일·속눈썹으로 골라 [저장] → "정말 변경할까요?" → [변경하기] → "메뉴 N개가 초기화돼요" → [취소]
  await page.getByRole('group', { name: '업종' }).getByText('네일·속눈썹', { exact: true }).click();
  await save.click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('heading', { name: '업종을 정말 변경할까요?' })).toBeVisible();
  await dialog.getByRole('button', { name: '변경하기', exact: true }).click();
  await expect(
    dialog.getByRole('heading', { name: `메뉴 ${menusBefore.length}개가 초기화돼요` }),
  ).toBeVisible();
  await expect(dialog.getByRole('button', { name: '초기화하고 변경하기' })).toBeVisible();
  await dialog.getByRole('button', { name: '취소', exact: true }).click();
  await expect(dialog).toBeHidden();

  // [취소]하면 업종과 메뉴는 그대로다
  expect((await shopOf(shopId)).category).toBe('hair');
  expect(await menuIdsOf(shopId)).toEqual(menusBefore);
});

/** 손님 샵 프로필의 칸(DetailSection id) */
function section(page: Page, id: string) {
  return page.locator(`#${id}`);
}

/** 샵 L의 업종·전화번호·상세 주소·소개 */
async function shopOf(shopId: string): Promise<ShopRow> {
  return withDb(async (sql) => {
    const [row] = await sql<ShopRow[]>`
      select category, phone, address_detail as "addressDetail", description
      from shops where id = ${shopId}`;
    return row;
  });
}

/** 샵 L의 숨기지 않은 메뉴 id(순서대로) */
async function menuIdsOf(shopId: string): Promise<string[]> {
  return withDb(async (sql) => {
    const rows = await sql<{ id: string }[]>`
      select id from menus where shop_id = ${shopId} and hidden_at is null
      order by sort_order, created_at`;
    return rows.map((row) => row.id);
  });
}

/** 시드 원장님 L의 샵 id */
async function readShopId(): Promise<string> {
  return withDb(async (sql) => {
    const [row] = await sql<{ id: string }[]>`${ownerShopId(sql, OWNER_EMAIL)}`;
    expect(row, '시드 원장님 L의 샵').toBeDefined();
    return row.id;
  });
}

/**
 * 원장님 화면별 말풍선(S-412)은 이 브라우저에서 이미 본 것으로 둔다. 말풍선이 늦게 뜨면 화면 버튼과
 * 같이 잡혀 실패한다(owner-shop-hours.spec.ts와 같다)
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
      key: tutorialMemoryKey(shopId),
      value: JSON.stringify({ checklistHidden: false, seenTours: ['slot_single', 'slot_window'] }),
    },
  );
}
