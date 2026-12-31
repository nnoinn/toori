import { expect, type Page, test } from '@playwright/test';

import { ownerShopId, signInAs, withDb } from './support/seed';

// 매니저의 매장 설정 (S-415 권한 표, MEMBER-08·09·22·25).
// 입점이 승인된 시드 원장님 L에 DB로 디자이너를 넣고, 시드 고객 C의 로그인에 잠깐 만든 원장님 쪽 계정을 매니저로 연결한다.
// 매니저는 왼쪽 메뉴의 [매장 설정]에서 샵 정보, 메뉴·가격표, 디자이너, 사진·링크를 보고 고친다. 업종은 누를 수 없고,
// 디자이너 화면에 초대와 원장님 프로필이 없고, 계정이 연결된 디자이너는 숨길 수 없다. 사업자 정보와 정산 계좌는 주소로 열어도 막힌다.
// 매니저를 빼면 메뉴가 사라지고 매장 설정도 막힌다
const OWNER_EMAIL = 'owner-l@seed.test';
const MEMBER = 'customer-c';
const MEMBER_EMAIL = 'customer-c@seed.test';
// 지울 때 이 이름으로 만든 것만 지운다(시드 데이터를 건드리지 않게)
const NAME = 'E2E 설정 하늘';
const DESIGNER = 'E2E 설정 디자이너';
/** 매니저가 화면에서 더하는 디자이너 */
const ADDED = 'E2E 설정 새 지수';
const ABOUT = 'E2E 매니저가 고친 샵 소개';
/** 매니저가 화면을 열어 둔 사이 다른 사람이 바꾸는 값 */
const OTHER_PHONE = '031-555-7777';
const OTHER_ABOUT = 'E2E 원장님이 먼저 고친 샵 소개';

test.skip(
  ({ isMobile }) => isMobile,
  '원장님 화면의 폰 배치는 사이클 5단계에서 만들어서, 그 전까지 PC에서만 본다',
);

type ShopInfo = { description: string | null; phone: string };

/** 시작할 때의 샵 소개와 전화번호. 끝나면 이 값으로 돌린다 */
let original: ShopInfo | null = null;

async function cleanUp() {
  const before = original;
  await withDb(async (sql) => {
    if (before) {
      await sql`
        update shops set description = ${before.description}, phone = ${before.phone}
        where id = (${ownerShopId(sql, OWNER_EMAIL)})`;
    }
    await sql`
      delete from owners
      where name = ${NAME} and user_id = (select id from auth.users where email = ${MEMBER_EMAIL})`;
    // 매니저가 더한 디자이너의 메뉴(본떠 만든 것)를 먼저 지운다. 원래 메뉴는 바뀌지 않는다
    await sql`
      delete from menus
      where designer_id in (
        select id from designers
        where shop_id = (${ownerShopId(sql, OWNER_EMAIL)}) and name = ${ADDED})`;
    await sql`
      delete from designers
      where shop_id = (${ownerShopId(sql, OWNER_EMAIL)}) and name in (${DESIGNER}, ${ADDED})`;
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

async function infoOf(shopId: string): Promise<ShopInfo> {
  const [row] = await withDb(
    (sql) => sql<ShopInfo[]>`select description, phone from shops where id = ${shopId}`,
  );
  return row;
}

/** 그 샵의 커트 메뉴. 디자이너 이름과 숨겼는지 */
const cutMenus = (shopId: string) =>
  withDb(
    (sql) =>
      sql<{ designerName: string | null; hidden: boolean }[]>`
        select designer_name as "designerName", hidden_at is not null as hidden
        from menus where shop_id = ${shopId} and name = '커트' order by sort_order`,
  );

const settingsLink = (page: Page, title: string) =>
  page
    .getByRole('complementary', { name: `${title} 메뉴` })
    .getByRole('link', { name: '매장 설정', exact: true });

const noAccess = (page: Page) => page.getByRole('heading', { name: '접근 권한이 없어요' });

test('매니저는 매장 설정에서 샵 정보와 사진·링크를 저장하고 업종은 바꿀 수 없으며, 사업자 정보·정산 계좌는 막힌다. 매니저를 빼면 매장 설정이 막힌다', async ({
  page,
  context,
  baseURL,
}) => {
  const { shopId, memberId } = await connectManager();
  original = await infoOf(shopId);
  await signInAs(context, MEMBER, baseURL!, { mode: 'owner' });

  // 1. 왼쪽 메뉴의 [매장 설정]에는 매니저가 여는 항목만 있다
  await page.goto('/owner');
  await settingsLink(page, '매니저').click();
  await expect(page.getByRole('heading', { level: 1, name: '매장 설정' })).toBeVisible();
  const main = page.getByRole('main');
  for (const name of [/^샵 정보/, /^메뉴·가격표/, /^디자이너/, /^사진·링크/]) {
    await expect(main.getByRole('link', { name })).toBeVisible();
  }
  for (const name of [/^사업자 정보/, /^정산 계좌/]) {
    await expect(main.getByRole('link', { name })).toHaveCount(0);
  }

  // 2. 업종은 누를 수 없고 까닭이 보인다. 샵 소개는 고쳐 저장한다
  await main.getByRole('link', { name: /^샵 정보/ }).click();
  const category = page.getByRole('group', { name: '업종' });
  await expect(page.getByText('업종은 원장님만 바꿀 수 있어요')).toBeVisible();
  for (const name of ['미용실', '네일·속눈썹']) {
    await expect(category.getByRole('radio', { name })).toBeDisabled();
  }
  await page.getByLabel('고객에게 보여줄 샵 소개').fill(ABOUT);
  await page.getByRole('button', { name: '저장', exact: true }).click();
  await expect(page.getByText('저장했어요')).toBeVisible();
  expect(await infoOf(shopId)).toEqual({ ...original, description: ABOUT });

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

test('샵 정보를 열어 둔 사이 다른 사람이 다른 칸을 바꾸면 둘 다 남고, 같은 칸을 바꾸면 저장하지 않고 새로고침 아이콘으로 지금 값을 보여 준다', async ({
  page,
  context,
  baseURL,
}) => {
  const { shopId } = await connectManager();
  original = await infoOf(shopId);
  await signInAs(context, MEMBER, baseURL!, { mode: 'owner' });
  await page.goto('/owner/settings/shop');
  const about = page.getByLabel('고객에게 보여줄 샵 소개');
  const phone = page.getByLabel('전화번호', { exact: true });
  const save = page.getByRole('button', { name: '저장', exact: true });
  await expect(phone).toHaveValue(original.phone);

  // 1. 다른 사람이 전화번호를 바꿨다. 매니저가 소개만 고쳐 저장하면 둘 다 남고, 화면에도 새 전화번호가 보인다
  await withDb((sql) => sql`update shops set phone = ${OTHER_PHONE} where id = ${shopId}`);
  await about.fill(ABOUT);
  await save.click();
  await expect(page.getByText('저장했어요')).toBeVisible();
  expect(await infoOf(shopId)).toEqual({ description: ABOUT, phone: OTHER_PHONE });
  await expect(phone).toHaveValue(OTHER_PHONE);

  // 2. 다른 사람이 소개를 먼저 바꿨다. 매니저가 소개를 다르게 고쳐 저장하면 저장되지 않는다
  await withDb((sql) => sql`update shops set description = ${OTHER_ABOUT} where id = ${shopId}`);
  await about.fill('E2E 늦게 고친 샵 소개');
  await save.click();
  const blocked = page.getByText('새로고침한 뒤 다시 입력해 주세요');
  await expect(blocked).toBeVisible();
  expect(await infoOf(shopId)).toEqual({ description: OTHER_ABOUT, phone: OTHER_PHONE });

  // 3. 새로고침 아이콘을 누르면 소개 칸이 지금 값으로 바뀌고, 다시 고쳐 저장할 수 있다
  await page.getByRole('button', { name: '새로고침', exact: true }).click();
  await expect(about).toHaveValue(OTHER_ABOUT);
  await expect(blocked).toBeHidden();
  await about.fill(ABOUT);
  await save.click();
  await expect(page.getByText('저장했어요')).toBeVisible();
  expect(await infoOf(shopId)).toEqual({ description: ABOUT, phone: OTHER_PHONE });
});

test('매니저는 디자이너를 더해 서비스를 고르고 메뉴를 숨기지만, 초대와 원장님 프로필은 보이지 않고 계정이 연결된 디자이너는 숨길 수 없다', async ({
  page,
  context,
  baseURL,
}) => {
  const { shopId } = await connectManager();
  const before = await cutMenus(shopId);
  expect(before, '시드 원장님 L의 메뉴 커트').toEqual([{ designerName: null, hidden: false }]);
  await signInAs(context, MEMBER, baseURL!, { mode: 'owner' });

  // 1. 디자이너 화면에 초대·연결된 계정과 원장님 프로필 만들기가 없다('정하지 않음' 메뉴가 있어서 원장님에게는 보인다)
  await page.goto('/owner/settings/designers');
  await expect(page.getByRole('heading', { name: '디자이너 1명' })).toBeVisible();
  await expect(page.getByRole('button', { name: '원장님 프로필 만들기' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: /초대/ })).toHaveCount(0);
  await expect(page.getByRole('main').getByText(NAME)).toHaveCount(0);

  // 2. 계정이 연결된 디자이너(자기 자신)는 숨길 수 없다
  await page.getByRole('button', { name: `${DESIGNER} 숨기기` }).click();
  const hide = page.getByRole('dialog', { name: `${DESIGNER} 숨기기` });
  await expect(hide.getByRole('alert')).toHaveText('원장님만 할 수 있어요');
  await expect(hide.getByRole('button', { name: '숨기기', exact: true })).toBeDisabled();
  // 창 오른쪽 위 X도 이름이 "닫기"다. 먼저 나오는 창 아래 [닫기]를 누른다
  await hide.getByRole('button', { name: '닫기', exact: true }).first().click();
  await expect(hide).toBeHidden();

  // 3. 디자이너를 더하고 커트를 고르면 원래 커트는 그대로고 새 디자이너의 커트가 생긴다. 초대 단계에는 안내만 있다
  await page.getByRole('button', { name: '디자이너 추가' }).click();
  const dialog = page.getByRole('dialog', { name: '디자이너 추가' });
  await dialog.getByLabel('이름', { exact: true }).fill(ADDED);
  await dialog.getByRole('button', { name: '저장' }).click();
  const services = page.getByRole('dialog', { name: '서비스 고르기' });
  await services.getByLabel('커트 고르기').check();
  await services.getByRole('button', { name: '1개 저장' }).click();
  const invite = page.getByRole('dialog', { name: '계정 초대하기' });
  await expect(invite.getByText('계정 초대는 원장님이 할 수 있어요')).toBeVisible();
  await expect(invite.getByRole('button', { name: '계정 초대하기' })).toHaveCount(0);
  await invite.getByRole('button', { name: '다음' }).click();
  const done = page.getByRole('dialog', { name: `${ADDED} 디자이너를 더했어요` });
  await done.getByRole('button', { name: '완료' }).click();
  await expect(page.getByRole('heading', { name: '디자이너 2명' })).toBeVisible();
  expect(await cutMenus(shopId)).toEqual([...before, { designerName: ADDED, hidden: false }]);

  // 4. 메뉴·가격표에서 그 메뉴를 숨긴다
  await page.goto('/owner/settings/menu');
  await expect(page.getByRole('button', { name: '메뉴 추가', exact: true })).toBeVisible();
  await page
    .getByRole('listitem')
    .filter({ hasText: ADDED })
    .getByRole('button', { name: '숨기기' })
    .click();
  await expect(page.getByText('숨긴 메뉴 1개')).toBeVisible();
  expect(await cutMenus(shopId)).toEqual([...before, { designerName: ADDED, hidden: true }]);
});
