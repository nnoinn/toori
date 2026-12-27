import { type BrowserContext, expect, type Page, test } from '@playwright/test';

import { LOST_REPLY, loseNextReply } from './support/lost-reply';
import { ownerShopId, signInAs, withDb } from './support/seed';

// 매장 설정 > 디자이너에서 연결이 끊긴 경우(ERR-05, S-414·S-415). 적던 값과 창은 그대로 두고 다시 누르라고 안내하고,
// 서버에서는 끝났는데 답만 끊겼으면 목록을 새로 읽어 답을 받은 때처럼 이어 간다.
// 디자이너가 없는 시드 원장님 L에 디자이너와 연결된 계정을 넣고, 끝나면 지운다(원장님 쪽 계정을 지우면 샵 연결도 같이 지워진다)
const PATH = '/owner/settings/designers';
const OWNER = 'owner-l';
const OWNER_EMAIL = 'owner-l@seed.test';
const MEMBER_LOGIN_EMAIL = 'customer-d@seed.test';
const MEMBER = 'E2E 끊김 계정';
const PREFIX = 'E2E 끊김 ';
const ADDED = `${PREFIX}민지`;
const SUA = `${PREFIX}수아`;
const HANEUL = `${PREFIX}하늘`;

test.skip(
  ({ isMobile }) => isMobile,
  '원장님 화면의 폰 배치는 사이클 5단계에서 만들어서, 그 전까지 PC에서만 본다',
);

async function cleanUp() {
  await withDb(async (sql) => {
    const shop = () => sql`${ownerShopId(sql, OWNER_EMAIL)}`;
    const mine = () =>
      sql`select id from designers where shop_id = (${shop()}) and name like ${`${PREFIX}%`}`;
    const memberUser = () => sql`select id from auth.users where email = ${MEMBER_LOGIN_EMAIL}`;
    await sql`delete from notifications where user_id = (${memberUser()}) and account_type = 'owner'`;
    await sql`delete from owners where user_id = (${memberUser()}) and name = ${MEMBER}`;
    await sql`delete from shop_invites where shop_id = (${shop()}) and designer_id in (${mine()})`;
    await sql`delete from designers where id in (${mine()})`;
  });
}

test.beforeEach(cleanUp);
test.afterEach(cleanUp);

test('디자이너를 더하다 연결이 끊기면 적던 값을 두고 안내하고, 더해졌는데 답만 끊겼으면 서비스 고르기로 이어진다', async ({
  page,
  context,
  baseURL,
}) => {
  await signInAs(context, OWNER, baseURL!);
  await page.goto(PATH);
  await page.getByRole('button', { name: '디자이너 추가' }).first().click();
  const adding = page.getByRole('dialog', { name: '디자이너 추가' });
  const save = adding.getByRole('button', { name: '저장', exact: true });
  await adding.getByLabel('이름', { exact: true }).fill(ADDED);
  await adding.getByLabel('직급 (선택)').fill('실장');

  // 1. 연결이 끊긴 채: 창과 적은 값은 그대로다. 다시 연결돼 목록을 새로 읽어도 더해지지 않았으니 창이 남는다
  await loseConnection(context, () => save.click());
  await expect(adding.getByRole('alert')).toHaveText(LOST_REPLY);
  await expect(adding.getByLabel('이름', { exact: true })).toHaveValue(ADDED);
  await expect(adding.getByLabel('직급 (선택)')).toHaveValue('실장');
  await reconnect(page, context);
  await expect(save).toBeEnabled();
  expect(await designerTitles()).toEqual([]);

  // 2. 답만 끊긴 때: 다시 누르지 않아도 서비스 고르기로 이어지고, 디자이너는 한 명만 생긴다
  await loseNextReply(page, PATH);
  await save.click();
  const services = page.getByRole('dialog', { name: '서비스 고르기' });
  await expect(services).toBeVisible();
  await expect(adding).toBeHidden();
  expect(await designerTitles()).toEqual(['실장']);
  await page.keyboard.press('Escape');
  await expect(services).toBeHidden();

  // 3. 고친 것도 답만 끊기면 창이 닫히고 바뀐 값이 보인다. 다시 열면 앞의 안내가 없다
  const edit = page
    .getByRole('listitem')
    .filter({ has: page.getByRole('button', { name: `${ADDED} 순서 바꾸기` }) })
    .getByRole('button', { name: '수정' });
  await edit.click();
  const editing = page.getByRole('dialog', { name: '디자이너 수정' });
  await editing.getByLabel('직급 (선택)').fill('원장');
  await loseNextReply(page, PATH);
  await editing.getByRole('button', { name: '저장', exact: true }).click();
  await expect(editing).toBeHidden();
  await expect(page.getByText(`${ADDED} · 원장`)).toBeVisible();
  await edit.click();
  await expect(editing.getByLabel('직급 (선택)')).toHaveValue('원장');
  await expect(editing.getByRole('alert')).toHaveCount(0);
});

test('디자이너를 숨기거나 다시 보이게 했는데 답만 끊기면, 창을 닫고 바뀐 목록과 안내를 보여 준다', async ({
  page,
  context,
  baseURL,
}) => {
  await addDesigner(SUA);
  await signInAs(context, OWNER, baseURL!);
  await page.goto(PATH);
  const hide = page.getByRole('button', { name: `${SUA} 숨기기` });
  await expect(hide).toBeEnabled();

  // 1. 숨기면 바뀌는 것을 읽지 못하면 창을 닫고 다시 열라고 안내한다(모르는 채로 숨길 수 없다)
  await loseConnection(context, () => hide.click());
  const dialog = page.getByRole('dialog', { name: new RegExp(SUA) });
  const confirm = dialog.getByRole('button', { name: '숨기기', exact: true });
  await expect(dialog.getByRole('alert')).toHaveText(
    '숨기면 바뀌는 것을 불러오지 못했어요. 창을 닫고 다시 열어 주세요',
  );
  await expect(confirm).toBeDisabled();
  await context.setOffline(false);
  await dialog.getByRole('button', { name: '닫기' }).first().click();
  await expect(dialog).toBeHidden();

  // 2. 숨겼는데 답만 끊긴 때
  await hide.click();
  await expect(confirm).toBeEnabled();
  await loseNextReply(page, PATH);
  await confirm.click();
  await expect(dialog).toBeHidden();
  await expect(
    page.getByRole('status').filter({ hasText: `${SUA} 디자이너를 숨겼어요` }),
  ).toBeVisible();
  await expect(page.getByRole('heading', { name: '숨긴 디자이너 1명' })).toBeVisible();

  // 3. 다시 보이게 했는데 답만 끊긴 때
  await loseNextReply(page, PATH);
  await page.getByRole('button', { name: `${SUA} 다시 보이게` }).click();
  await expect(
    page.getByRole('status').filter({ hasText: `${SUA} 디자이너를 다시 보이게 했어요` }),
  ).toBeVisible();
  await expect(hide).toBeVisible();
  await expect(page.getByText(LOST_REPLY)).toHaveCount(0);
});

test('초대 링크 취소, 매니저 주기, 내보내기에서 연결이 끊겨도 안내하고, 답만 끊겼으면 바뀐 계정 목록을 보여 준다', async ({
  page,
  context,
  baseURL,
}) => {
  await addDesigner(SUA);
  await connectMember(await addDesigner(HANEUL));
  await signInAs(context, OWNER, baseURL!);
  await page.goto(PATH);

  // 1. 링크 취소: 연결이 끊긴 채면 안내하고 링크는 그대로, 답만 끊기면 링크가 사라진다
  const account = page
    .getByRole('list', { name: '디자이너별 계정' })
    .getByRole('listitem')
    .filter({ hasText: SUA });
  await account.getByRole('button', { name: `${SUA} 초대 링크 만들기` }).click();
  const invite = page.getByRole('dialog', { name: `${SUA} 초대 링크` });
  await invite.getByRole('button', { name: '링크 만들고 복사' }).click();
  await expect(invite.getByRole('textbox', { name: '초대 링크' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(invite).toBeHidden();
  const cancel = account.getByRole('button', { name: '링크 취소' });
  await expect(cancel).toBeEnabled();
  await loseConnection(context, () => cancel.click());
  await expect(page.getByText(LOST_REPLY)).toBeVisible();
  await reconnect(page, context);
  await expect(cancel).toBeEnabled();
  await loseNextReply(page, PATH);
  await cancel.click();
  await expect(cancel).toHaveCount(0);
  await expect(page.getByText(LOST_REPLY)).toHaveCount(0);

  // 2. 매니저 주기
  const member = page
    .getByRole('list', { name: '연결된 계정' })
    .getByRole('listitem')
    .filter({ hasText: MEMBER });
  const manager = member.getByRole('switch', { name: `${MEMBER} 매니저` });
  await loseNextReply(page, PATH);
  await manager.click();
  await expect(
    page.getByRole('status').filter({ hasText: `${MEMBER}님에게 매니저를 줬어요` }),
  ).toBeVisible();
  await expect(manager).toBeChecked();

  // 3. 내보내기: 창이 닫히고 계정이 목록에서 빠지며, 같이 숨긴 디자이너도 안내한다
  await member.getByRole('button', { name: `${MEMBER} 내보내기` }).click();
  const removing = page.getByRole('dialog', { name: `${MEMBER}님 내보내기` });
  const remove = removing.getByRole('button', { name: '내보내기', exact: true });
  await expect(remove).toBeEnabled();
  await loseNextReply(page, PATH);
  await remove.click();
  await expect(removing).toBeHidden();
  await expect(member).toHaveCount(0);
  await expect(
    page.getByRole('status').filter({ hasText: `${MEMBER}님을 내보냈어요` }),
  ).toContainText(`${HANEUL} 디자이너도 숨겼어요`);
});

async function loseConnection(context: BrowserContext, press: () => Promise<void>) {
  await context.setOffline(true);
  await press();
}

/** 다시 연결하고, 화면이 목록을 새로 읽을 때까지 기다린다 */
async function reconnect(page: Page, context: BrowserContext) {
  const reread = page.waitForResponse(
    (response) =>
      response.request().method() === 'GET' && new URL(response.url()).pathname === PATH,
  );
  await context.setOffline(false);
  await reread;
}

/** 이 테스트의 디자이너들의 직급 */
async function designerTitles(): Promise<(string | null)[]> {
  const rows = await withDb(
    (sql) => sql<{ title: string | null }[]>`
      select title from designers
      where shop_id = (${ownerShopId(sql, OWNER_EMAIL)}) and name like ${`${PREFIX}%`}`,
  );
  return rows.map((row) => row.title);
}

async function addDesigner(name: string): Promise<string> {
  const [row] = await withDb(
    (sql) => sql<{ id: string }[]>`
      insert into designers (shop_id, name, sort_order)
      values ((${ownerShopId(sql, OWNER_EMAIL)}), ${name}, 99)
      returning id`,
  );
  return row.id;
}

/** 샵 L의 그 디자이너에 계정을 연결한다 */
async function connectMember(designerId: string): Promise<void> {
  await withDb(
    (sql) => sql`
      with account as (
        insert into owners (user_id, name, phone)
        values ((select id from auth.users where email = ${MEMBER_LOGIN_EMAIL}), ${MEMBER}, '01000000000')
        returning id
      )
      insert into shop_members (shop_id, owner_id, role, is_manager, designer_id, invited_by)
      select s.id, account.id, 'staff', false, ${designerId}, s.owner_id
      from account, shops s
      where s.id = (${ownerShopId(sql, OWNER_EMAIL)})`,
  );
}
