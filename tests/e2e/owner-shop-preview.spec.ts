import { type BrowserContext, expect, test } from './support/zz-dialog-measure';

import { tutorialMemoryKey } from '@/app/owner/(console)/tutorial/tutorial-memory';

import { ownerShopId, signInAs, withDb } from './support/seed';

// 매장 설정 > 샵 정보 옆 "손님에게 이렇게 보여요"(#839 ②, SHOW-21). 원장님이 샵 이름·업종·전화번호·샵 소개를 고치면
// 저장하기 전에 옆 미리보기(손님 샵 프로필과 같은 부품)가 바로 바뀌고, 미리보기 안은 눌러도 아무 일이 없다(inert).
// 저장은 누르지 않아서 DB는 그대로다. 시드 원장님 L(샘플 헤어 정왕, scripts/seed-data.mjs)에서 본다.
// 미리보기는 PC(1280 이상)에서 입력 칸 오른쪽에 있다
const OWNER = 'owner-l';
const OWNER_EMAIL = 'owner-l@seed.test';
const NAME = 'E2E 미리보기 헤어';
const ABOUT = 'E2E 미리보기 소개: 저장 전에 바로 보여요';

type ShopRow = { name: string; category: string; phone: string; description: string | null };

// 원장님 화면의 폰 배치는 사이클 5단계에서 만들어서, 그 전까지 PC에서만 본다(#592 3차 폰 크기 실행에서 건너뛴다)
test.skip(
  ({ isMobile }) => isMobile,
  '원장님 화면의 폰 배치는 사이클 5단계에서 만들어서, 그 전까지 PC에서만 본다',
);

test('샵 정보를 고치면 저장하기 전에 옆 손님 화면 미리보기가 바로 바뀌고, 저장하지 않으면 DB는 그대로다', async ({
  page,
  context,
  baseURL,
}) => {
  const shopId = await readShopId();
  const before = await shopOf(shopId);
  expect(before.category, '시드 샵 L 업종').toBe('hair');
  await markToursSeen(context, shopId);
  await signInAs(context, OWNER, baseURL!);

  await page.goto('/owner/settings/shop');
  const preview = page.getByTestId('shop-preview');
  await expect(page.getByRole('heading', { name: '손님에게 이렇게 보여요' })).toBeVisible();
  // 1. 처음에는 저장된 값. 미리보기 안은 눌러도 아무 일이 없다(inert라 접근성 트리에서 빠져서 글자·태그로 찾는다)
  await expect(preview).toHaveAttribute('inert', '');
  await expect(preview.locator('h1')).toContainText(before.name);
  await expect(preview.locator('h1')).toContainText('미용실');
  // 메뉴는 손님 샵 프로필 메뉴판(SHOW-25)처럼 서비스 종류 제목 아래에 소요 시간과 같이 보인다(#988)
  const menuBoard = preview.locator('#shop-menus');
  await expect(menuBoard.locator('h3').filter({ hasText: '커트' })).toBeVisible();
  await expect(menuBoard.getByText('1시간', { exact: true }).first()).toBeVisible();

  // 2. 이름·소개·전화번호·업종을 고치면 저장 전에 바로 바뀐다. 전화번호는 저장할 때처럼 하이픈을 넣어 보여 준다
  await page.getByLabel('샵 이름', { exact: true }).fill(NAME);
  await page.getByLabel('고객에게 보여줄 샵 소개').fill(ABOUT);
  await page.getByLabel('전화번호', { exact: true }).fill('0315551234');
  await page.getByRole('group', { name: '업종' }).getByText('네일·속눈썹', { exact: true }).click();

  const title = preview.locator('h1');
  await expect(title).toContainText(NAME);
  await expect(title).toContainText('네일·속눈썹');
  await expect(preview.getByText(ABOUT)).toBeVisible();
  await expect(preview.getByText('031-555-1234').first()).toBeAttached();
  // 화면을 내려도 미리보기 탭 표시는 첫 탭에 있다(칸 안에서 스크롤해서 창 스크롤을 따라가지 않는다)
  await expect(preview.locator('[aria-current="true"]')).toHaveText('지금 매물');

  // 3. 저장하지 않았으니 DB는 그대로다
  expect(await shopOf(shopId)).toEqual(before);
});

async function readShopId(): Promise<string> {
  return withDb(async (sql) => {
    const [row] = await sql<{ id: string }[]>`${ownerShopId(sql, OWNER_EMAIL)}`;
    expect(row, '시드 원장님 L의 샵').toBeDefined();
    return row.id;
  });
}

async function shopOf(shopId: string): Promise<ShopRow> {
  return withDb(async (sql) => {
    const [row] = await sql<ShopRow[]>`
      select name, category, phone, description from shops where id = ${shopId}`;
    return row;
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
