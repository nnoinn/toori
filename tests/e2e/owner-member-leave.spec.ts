import { expect, test } from '@playwright/test';

import { ownerShopId, signInAs, withDb } from './support/seed';

// [이 샵에서 나가기] (S-415, MEMBER-11 화면, 연결 34 leaveShop·listLeftDesigners).
// - 디자이너의 내 계정: 역할 표시, 원장님 것(계정 이력·원장님 탈퇴)은 없음 → 나가면 샵이 없는 계정 화면(/owner/start)
// - 원장님: 알림과 대시보드 '나갔어요. 디자이너를 숨길까요?' → [그대로 두기]는 이 브라우저에만, [숨기기]는 디자이너를 숨긴다
// 입점이 승인된 시드 원장님 L(샘플 헤어 정왕)에 디자이너와 연결된 계정을 DB로 넣고 본다. 연결된 계정은 시드 고객 C의 로그인에
// 원장님 쪽 계정을 잠깐 만들어 붙인다. 샵 연결과 이 계정이 남긴 샵 작업 기록은 그 계정을 지울 때 같이 지워진다
const OWNER = 'owner-l';
const OWNER_EMAIL = 'owner-l@seed.test';
const MEMBER = 'customer-c';
const MEMBER_EMAIL = 'customer-c@seed.test';
// 지울 때 이 이름의 원장님 쪽 계정만 지운다(시드 데이터를 건드리지 않게)
const NAME = 'E2E 나가기 하늘';
const DESIGNER = 'E2E 나가는 하늘';

test.skip(
  ({ isMobile }) => isMobile,
  '원장님 화면의 폰 배치는 사이클 5단계에서 만들어서, 그 전까지 PC에서만 본다',
);

async function cleanUp() {
  await withDb(async (sql) => {
    const memberOwner = () => sql`
      select o.id from owners o join auth.users u on u.id = o.user_id
      where u.email = ${MEMBER_EMAIL} and o.name = ${NAME}`;
    await sql`
      delete from notifications
      where dedupe_key in (
        select 'member.left:owner:' || id from shop_members where owner_id in (${memberOwner()}))`;
    await sql`delete from owners where id in (${memberOwner()})`;
    await sql`
      delete from designers
      where shop_id = (${ownerShopId(sql, OWNER_EMAIL)}) and name = ${DESIGNER}`;
  });
}

test.beforeEach(cleanUp);
test.afterEach(cleanUp);

/** 샵 L에 디자이너를 만들고 시드 고객 C의 로그인을 그 디자이너 계정으로 연결한다 */
async function connectDesigner(): Promise<{ memberId: string; shopName: string }> {
  return withDb(async (sql) => {
    const [shop] = await sql<{ id: string; name: string; ownerId: string }[]>`
      select id, name, owner_id as "ownerId" from shops
      where id = (${ownerShopId(sql, OWNER_EMAIL)})`;
    const [member] = await sql<{ id: string }[]>`
      with designer as (
        insert into designers (shop_id, name, sort_order) values (${shop.id}, ${DESIGNER}, 99)
        returning id
      ), account as (
        insert into owners (user_id, name, phone)
        values ((select id from auth.users where email = ${MEMBER_EMAIL}), ${NAME}, '01000000000')
        returning id
      )
      insert into shop_members (shop_id, owner_id, role, is_manager, designer_id, invited_by)
      select ${shop.id}, account.id, 'staff', false, designer.id, ${shop.ownerId}
      from designer, account
      returning id`;
    return { memberId: member.id, shopName: shop.name };
  });
}

async function designerHidden(): Promise<boolean> {
  const [row] = await withDb(
    (sql) => sql<{ hidden: boolean }[]>`
      select hidden_at is not null as hidden from designers
      where shop_id = (${ownerShopId(sql, OWNER_EMAIL)}) and name = ${DESIGNER}`,
  );
  return row.hidden;
}

test('디자이너가 샵에서 나가면 샵이 없는 화면으로 가고, 원장님은 대시보드에서 디자이너를 숨길지 정한다', async ({
  browser,
  page,
  context,
  baseURL,
}) => {
  const { memberId, shopName } = await connectDesigner();
  await signInAs(context, MEMBER, baseURL!, { mode: 'owner' });

  // 1. 디자이너의 내 계정: 역할과 내 프로필이 보이고, 원장님만 쓰는 것은 없다
  await page.goto('/owner/account');
  await expect(page.getByText(`${shopName}에 디자이너로 들어와 있어요`)).toBeVisible();
  await expect(page.getByRole('link', { name: '내 프로필 고치기' })).toBeVisible();
  await expect(page.getByRole('link', { name: '계정 이력 보기' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: '원장님 탈퇴' })).toHaveCount(0);

  // 2. 나가기 창: [닫기]면 그대로, [나가기]면 샵이 없는 계정 화면
  const leaveButton = page.getByRole('button', { name: '이 샵에서 나가기' });
  await leaveButton.click();
  const dialog = page.getByRole('dialog', { name: `${shopName}에서 나갈까요?` });
  await expect(dialog).toContainText(`${DESIGNER} 디자이너와 매물·예약은 샵에 남고`);
  await dialog.getByRole('button', { name: '닫기', exact: true }).last().click();
  await expect(dialog).toBeHidden();
  await leaveButton.click();
  await dialog.getByRole('button', { name: '나가기', exact: true }).click();
  await expect(page).toHaveURL(/\/owner\/start$/);
  await expect(page.getByRole('heading', { name: '연결된 샵이 없어요' })).toBeVisible();
  await expect(page.getByText('초대 링크가 있으면 링크를 열어 주세요.')).toBeVisible();

  // 3. 샵 화면을 다시 열어도 들어갈 수 없다
  await page.goto('/owner/account');
  await expect(page).toHaveURL(/\/owner\/start$/);

  // DB: 스스로 나간 것으로 끝났고 디자이너는 그대로다. 원장님에게 알림이 간다(응답 뒤에 보내서 잠깐 기다린다)
  const [member] = await withDb(
    (sql) => sql<{ endReason: string | null }[]>`
      select end_reason as "endReason" from shop_members where id = ${memberId}`,
  );
  expect(member.endReason).toBe('left');
  expect(await designerHidden()).toBe(false);
  await expect
    .poll(async () => {
      const rows = await withDb(
        (sql) => sql<{ title: string }[]>`
          select payload->>'title' as title from notifications
          where dedupe_key = ${`member.left:owner:${memberId}`}`,
      );
      return rows.map((row) => row.title);
    })
    .toEqual([`${NAME}님이 나갔어요`]);

  // 4. 원장님 대시보드의 안내 → [그대로 두기]를 누르면 이 브라우저에서는 다시 열어도 묻지 않는다
  const question = `${DESIGNER}님이 나갔어요. 디자이너를 숨길까요?`;
  const keepContext = await browser.newContext();
  await signInAs(keepContext, OWNER, baseURL!);
  const keepPage = await keepContext.newPage();
  await keepPage.goto('/owner');
  const keepNotice = keepPage.getByRole('region', { name: question });
  await keepNotice.getByRole('button', { name: '그대로 두기' }).click();
  await expect(keepNotice).toHaveCount(0);
  await keepPage.reload();
  // 이 브라우저의 기록을 읽은 뒤에야 보이는 체크 목록(S-412)이 나온 다음에 본다. 안내도 같은 때 그려진다
  await expect(keepPage.getByRole('region', { name: /투리 시작하기/ })).toBeVisible();
  await expect(keepNotice).toHaveCount(0);
  // 원장님의 내 계정에는 나가기가 없다(탈퇴만 있다)
  await keepPage.goto('/owner/account');
  await expect(keepPage.getByRole('button', { name: '원장님 탈퇴' })).toBeVisible();
  await expect(keepPage.getByRole('button', { name: '이 샵에서 나가기' })).toHaveCount(0);
  await keepContext.close();

  // 5. 다른 브라우저에서는 다시 묻고, [숨기기]를 하면 디자이너가 숨겨지고 안내가 사라진다
  const hideContext = await browser.newContext();
  await signInAs(hideContext, OWNER, baseURL!);
  const hidePage = await hideContext.newPage();
  await hidePage.goto('/owner');
  const hideNotice = hidePage.getByRole('region', { name: question });
  await hideNotice.getByRole('button', { name: '숨기기' }).click();
  const hideDialog = hidePage.getByRole('dialog', { name: `${DESIGNER} 숨기기` });
  await hideDialog.getByRole('button', { name: '숨기기', exact: true }).click();
  await expect(hideDialog).toBeHidden();
  await expect(
    hidePage.getByRole('status').filter({ hasText: `${DESIGNER} 디자이너를 숨겼어요` }),
  ).toBeVisible();
  await expect(hideNotice).toHaveCount(0);
  expect(await designerHidden()).toBe(true);
  await hideContext.close();
});
