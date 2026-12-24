import { expect, type Page, test } from '@playwright/test';

import { ownerShopId, signInAs, withDb } from './support/seed';

// 매니저의 매장 설정 (S-415 권한 표, MEMBER-08·09).
// 입점이 승인된 시드 원장님 L에 DB로 디자이너를 넣고, 시드 고객 C의 로그인에 잠깐 만든 원장님 쪽 계정을 매니저로 연결한다.
// 매니저는 왼쪽 메뉴의 [매장 설정]에서 샵 정보와 사진·링크만 보고 샵 소개를 고쳐 저장한다. 사업자 정보와 정산 계좌는 주소로 열어도 막힌다.
// 매니저를 빼면 메뉴가 사라지고 매장 설정도 막힌다
const OWNER_EMAIL = 'owner-l@seed.test';
const MEMBER = 'customer-c';
const MEMBER_EMAIL = 'customer-c@seed.test';
// 지울 때 이 이름으로 만든 것만 지운다(시드 데이터를 건드리지 않게)
const NAME = 'E2E 설정 하늘';
const DESIGNER = 'E2E 설정 디자이너';
const ABOUT = 'E2E 매니저가 고친 샵 소개';

test.skip(
  ({ isMobile }) => isMobile,
  '원장님 화면의 폰 배치는 사이클 5단계에서 만들어서, 그 전까지 PC에서만 본다',
);

/** 시작할 때의 샵 소개. 끝나면 이 값으로 돌린다 */
let original: { description: string | null } | null = null;

async function cleanUp() {
  const before = original;
  await withDb(async (sql) => {
    if (before) {
      await sql`
        update shops set description = ${before.description}
        where id = (${ownerShopId(sql, OWNER_EMAIL)})`;
    }
    await sql`
      delete from owners
      where name = ${NAME} and user_id = (select id from auth.users where email = ${MEMBER_EMAIL})`;
    await sql`
      delete from designers
      where shop_id = (${ownerShopId(sql, OWNER_EMAIL)}) and name = ${DESIGNER}`;
  });
  original = null;
}

test.beforeEach(cleanUp);
test.afterEach(cleanUp);

/** 디자이너를 만들고 시드 고객 C의 로그인을 그 디자이너이면서 매니저인 계정으로 연결한다 */
async function connectManager(): Promise<{ shopId: string; memberId: string }> {
  return withDb(async (sql) => {
    const [shop] = await sql<{ id: string; ownerId: string }[]>`
      select id, owner_id as "ownerId" from shops
      where id = (${ownerShopId(sql, OWNER_EMAIL)})`;
    const [row] = await sql<{ memberId: string }[]>`
      with designer as (
        insert into designers (shop_id, name, sort_order) values (${shop.id}, ${DESIGNER}, 99)
        returning id
      ), account as (
        insert into owners (user_id, name, phone)
        values ((select id from auth.users where email = ${MEMBER_EMAIL}), ${NAME}, '01000000000')
        returning id
      )
      insert into shop_members (shop_id, owner_id, role, is_manager, designer_id, invited_by)
      select ${shop.id}, account.id, 'staff', true, designer.id, ${shop.ownerId}
      from designer, account
      returning id as "memberId"`;
    return { shopId: shop.id, memberId: row.memberId };
  });
}

async function descriptionOf(shopId: string): Promise<{ description: string | null }> {
  const [row] = await withDb(
    (sql) =>
      sql<{ description: string | null }[]>`select description from shops where id = ${shopId}`,
  );
  return row;
}

const settingsLink = (page: Page, title: string) =>
  page
    .getByRole('complementary', { name: `${title} 메뉴` })
    .getByRole('link', { name: '매장 설정', exact: true });

const noAccess = (page: Page) => page.getByRole('heading', { name: '접근 권한이 없어요' });

test('매니저는 매장 설정에서 샵 정보와 사진·링크만 보고 저장하며, 사업자 정보·정산 계좌는 막힌다. 매니저를 빼면 매장 설정이 막힌다', async ({
  page,
  context,
  baseURL,
}) => {
  const { shopId, memberId } = await connectManager();
  original = await descriptionOf(shopId);
  await signInAs(context, MEMBER, baseURL!, { mode: 'owner' });

  // 1. 왼쪽 메뉴의 [매장 설정]에는 매니저가 여는 항목만 있다
  await page.goto('/owner');
  await settingsLink(page, '매니저').click();
  await expect(page.getByRole('heading', { level: 1, name: '매장 설정' })).toBeVisible();
  const main = page.getByRole('main');
  await expect(main.getByRole('link', { name: /^샵 정보/ })).toBeVisible();
  await expect(main.getByRole('link', { name: /^사진·링크/ })).toBeVisible();
  for (const name of [/^사업자 정보/, /^정산 계좌/]) {
    await expect(main.getByRole('link', { name })).toHaveCount(0);
  }

  // 2. 샵 소개를 고쳐 저장한다
  await main.getByRole('link', { name: /^샵 정보/ }).click();
  await page.getByLabel('고객에게 보여줄 샵 소개').fill(ABOUT);
  await page.getByRole('button', { name: '저장', exact: true }).click();
  await expect(page.getByText('저장했어요')).toBeVisible();
  expect(await descriptionOf(shopId)).toEqual({ description: ABOUT });

  // 3. 사진·링크도 열린다. 사업자 정보와 정산 계좌는 주소로 열어도 막힌다
  await page.goto('/owner/settings/images');
  await expect(page.getByRole('heading', { level: 1, name: '사진·링크' })).toBeVisible();
  await expect(page.getByLabel('인스타그램')).toBeVisible();
  for (const path of ['/owner/settings/business', '/owner/settings/payout']) {
    await page.goto(path);
    await expect(noAccess(page), path).toBeVisible();
  }

  // 4. 매니저를 빼면 다시 로그인하지 않아도 메뉴가 사라지고 매장 설정이 막힌다
  await withDb((sql) => sql`update shop_members set is_manager = false where id = ${memberId}`);
  await page.goto('/owner/settings/shop');
  await expect(noAccess(page)).toBeVisible();
  await page.goto('/owner');
  await expect(
    page
      .getByRole('complementary', { name: '디자이너 메뉴' })
      .getByRole('link', { name: '내 계정' }),
  ).toBeVisible();
  await expect(settingsLink(page, '디자이너')).toHaveCount(0);
});
