import { expect, type Locator, type Page, test } from './support/zz-dialog-measure';

import { ownerShopId, signInAs, withDb } from './support/seed';

// 디자이너와 샵이 없는 계정의 [계정 탈퇴] (S-415 '탈퇴', MEMBER-15 화면, 함수는 #981).
// - 디자이너의 내 계정: 안내 창(샵 연결이 끝남, 디자이너와 매물·예약은 샵에 남음) → 탈퇴하면 로그아웃, 원장님에게 알림
// - 30일 안에 다시 들어오면 되살리기 화면: 샵 주인의 안내가 아니라 '계정만 돌아와요' → 되살리면 샵이 없는 화면
// - 샵이 없는 화면에서도 [계정 탈퇴]: 샵 이야기 없이 안내하고 탈퇴한다
// 입점이 승인된 시드 원장님 L(샘플 헤어 정왕)에 디자이너와 연결된 계정을 DB로 넣고 본다. 연결된 계정은 시드 고객 C의 로그인에
// 원장님 쪽 계정을 잠깐 만들어 붙인다(owner-member-leave.spec.ts와 같다)
const OWNER_EMAIL = 'owner-l@seed.test';
const MEMBER = 'customer-c';
const MEMBER_EMAIL = 'customer-c@seed.test';
// 지울 때 이 이름의 원장님 쪽 계정만 지운다(시드 데이터를 건드리지 않게)
const NAME = 'E2E 탈퇴 하늘';
const DESIGNER = 'E2E 탈퇴하는 하늘';

// 화면 문구(src/app/owner/(console)/account/withdrawal-steps.ts, src/app/owner/restore/restore-rules.ts)
const TEXT = {
  button: '계정 탈퇴',
  ownerButton: '원장님 탈퇴',
  next: '다음',
  cancel: '취소',
  confirmTitle: '정말 탈퇴할까요?',
  confirmDescription: '탈퇴하면 바로 로그아웃돼요.',
  confirm: '탈퇴하기',
  designerStays: `${DESIGNER} 디자이너와 매물·예약은 샵에 남고, 원장님이 이어서 관리해요`,
  linkGone: '계정을 되살려도 샵 연결은 돌아오지 않아요',
  ownerTold: '원장님에게 나갔다는 알림이 가요',
  customerKept: '고객 계정은 그대로예요',
  restore: '계정 되살리기',
  accountOnly: /계정만 돌아와요\. 예전 샵 연결은 돌아오지 않아서/,
  shopReturns: /샵은 탈퇴하기 전 상태로 돌아와요/,
  noShop: '연결된 샵이 없어요',
} as const;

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
    await sql`delete from account_withdrawals where owner_id in (${memberOwner()})`;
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

/** 연결·계정·디자이너와 탈퇴 기록(오래된 것부터) */
async function accountState(memberId: string) {
  return withDb(async (sql) => {
    const [row] = await sql<
      { endReason: string | null; withdrawn: boolean; designerHidden: boolean; ownerId: string }[]
    >`
      select m.end_reason as "endReason", o.withdrawn_at is not null as withdrawn,
        d.hidden_at is not null as "designerHidden", o.id as "ownerId"
      from shop_members m join owners o on o.id = m.owner_id join designers d on d.id = m.designer_id
      where m.id = ${memberId}`;
    const withdrawals = await sql<{ shopStatusBefore: string | null; restored: boolean }[]>`
      select shop_status_before as "shopStatusBefore", restored_at is not null as restored
      from account_withdrawals where owner_id = ${row.ownerId} order by withdrawn_at`;
    return {
      endReason: row.endReason,
      withdrawn: row.withdrawn,
      designerHidden: row.designerHidden,
      withdrawals: [...withdrawals],
    };
  });
}

test('디자이너가 계정을 탈퇴하면 샵 연결이 끝나고, 되살려도 샵이 없는 화면으로 가며, 거기서도 탈퇴할 수 있다', async ({
  page,
  context,
  baseURL,
}) => {
  const { memberId, shopName } = await connectDesigner();
  await signInAs(context, MEMBER, baseURL!, { mode: 'owner' });

  // 1. 디자이너의 내 계정: '원장님 탈퇴'가 아니라 '계정 탈퇴'. 안내 창을 [취소]하면 아무것도 바뀌지 않는다
  await page.goto('/owner/account');
  const button = page.getByRole('button', { name: TEXT.button });
  await expect(page.getByRole('button', { name: TEXT.ownerButton })).toHaveCount(0);
  await clickUntilDialog(page, button);
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('heading', { name: TEXT.button })).toBeVisible();
  await expect(dialog).toContainText(`${shopName} 연결이 끝나고`);
  await expect(dialog).toContainText(TEXT.designerStays);
  await expect(dialog).toContainText(TEXT.ownerTold);
  await expect(dialog).toContainText(TEXT.linkGone);
  await expect(dialog).toContainText(TEXT.customerKept);
  await dialog.getByRole('button', { name: TEXT.cancel }).click();
  await expect(dialog).toBeHidden();
  expect(await accountState(memberId), '취소하면 그대로다').toEqual({
    endReason: null,
    withdrawn: false,
    designerHidden: false,
    withdrawals: [],
  });

  // 2. 탈퇴하면 첫 화면으로 가고(로그아웃), 연결은 계정 탈퇴로 끝난다. 디자이너는 그대로이고 원장님에게 알림이 간다
  await withdrawFrom(page, button);
  await expect(page).toHaveURL(new URL('/', baseURL).href);
  expect(await accountState(memberId), '탈퇴한 뒤').toEqual({
    endReason: 'withdrawn',
    withdrawn: true,
    designerHidden: false,
    withdrawals: [{ shopStatusBefore: null, restored: false }],
  });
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
  await page.goto('/owner/account');
  await expect(page).toHaveURL(/\/login/);

  // 3. 30일 안에 다시 들어오면 되살리기 화면. 샵 주인에게 하는 '샵은 탈퇴하기 전 상태로' 안내는 나오지 않는다
  await signInAs(context, MEMBER, baseURL!, { mode: 'owner' });
  await page.goto('/owner');
  await expect(page).toHaveURL(/\/owner\/restore$/);
  await expect(page.getByText(TEXT.accountOnly)).toBeVisible();
  await expect(page.getByText(TEXT.shopReturns)).toHaveCount(0);

  // 4. 되살리면 샵이 없는 화면으로 간다. 끝난 연결은 끝난 채 그대로다
  await clickUntilUrl(page, page.getByRole('button', { name: TEXT.restore }), /\/owner\/start$/);
  await expect(page.getByRole('heading', { name: TEXT.noShop })).toBeVisible();
  expect(await accountState(memberId), '되살린 뒤').toEqual({
    endReason: 'withdrawn',
    withdrawn: false,
    designerHidden: false,
    withdrawals: [{ shopStatusBefore: null, restored: true }],
  });

  // 5. 샵이 없는 화면의 [계정 탈퇴]: 샵·디자이너 이야기 없이 안내하고, 탈퇴하면 로그아웃한다
  await clickUntilDialog(page, button);
  await expect(dialog.getByRole('heading', { name: TEXT.button })).toBeVisible();
  await expect(dialog).toContainText(TEXT.customerKept);
  await expect(dialog).not.toContainText(shopName);
  await expect(dialog).not.toContainText(TEXT.ownerTold);
  await dialog.getByRole('button', { name: TEXT.cancel }).click();
  await expect(dialog).toBeHidden();
  await withdrawFrom(page, button);
  await expect(page).toHaveURL(new URL('/', baseURL).href);
  expect(await accountState(memberId), '샵 없이 다시 탈퇴한 뒤').toEqual({
    endReason: 'withdrawn',
    withdrawn: true,
    designerHidden: false,
    withdrawals: [
      { shopStatusBefore: null, restored: true },
      { shopStatusBefore: null, restored: false },
    ],
  });
});

/** [계정 탈퇴] → [다음] → [탈퇴하기] */
async function withdrawFrom(page: Page, button: Locator) {
  await clickUntilDialog(page, button);
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('button', { name: TEXT.next }).click();
  await expect(dialog.getByRole('heading', { name: TEXT.confirmTitle })).toBeVisible();
  await expect(dialog).toContainText(TEXT.confirmDescription);
  await dialog.getByRole('button', { name: TEXT.confirm }).click();
}

/** 버튼을 눌러 창이 뜰 때까지 다시 누른다. 화면이 막 열려 버튼이 아직 동작하기 전에 누르면 클릭이 사라질 때가 있다(owner-withdraw.spec.ts와 같다) */
async function clickUntilDialog(page: Page, button: Locator) {
  const dialog = page.getByRole('dialog');
  await expect(async () => {
    if (!(await dialog.isVisible())) await button.click({ timeout: 2_000 });
    await expect(dialog).toBeVisible({ timeout: 2_000 });
  }).toPass({ timeout: 15_000 });
}

/** 버튼을 눌러 그 주소로 갈 때까지 다시 누른다(위와 같은 이유) */
async function clickUntilUrl(page: Page, button: Locator, url: RegExp) {
  await expect(async () => {
    if (!url.test(page.url())) await button.click({ timeout: 2_000 });
    await expect(page).toHaveURL(url, { timeout: 2_000 });
  }).toPass({ timeout: 15_000 });
}
