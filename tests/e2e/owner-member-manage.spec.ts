import { expect, type Page, test } from '@playwright/test';

import { ownerShopId, signInAs, withDb } from './support/seed';

// 매장 설정 > 디자이너 '계정' 칸의 매니저 스위치·[내보내기] (S-415, MEMBER-09·MEMBER-10 화면). 연결 34(#898 ③)의 함수를 원장님 화면에서 부른다.
// - 디자이너가 연결된 계정: '매니저' 스위치를 켜고 끄면 역할 표시가 바로 바뀌고 그 사람에게 알림이 간다
// - [내보내기] 창: '디자이너도 숨기기(샵을 그만둔 경우)'가 켜진 채 열리고, 켜 두면 같이 숨기는 메뉴와 판매 전 매물 고르기를 보여 준다.
//   내보내면 목록에서 빠지고 디자이너는 숨긴 디자이너로 가며, 판매 전 매물은 고른 대로([모두 마감]이면 사유 '디자이너 숨김') 된다
// - 디자이너가 없는 매니저: 스위치는 켜진 채 잠겨 있고 내보내기를 안내한다. 내보내기 창에 숨기기 칸이 없다
// 입점이 승인된 시드 원장님 L(샘플 헤어 정왕)에 디자이너·메뉴·판매 전 매물과 연결된 계정을 DB로 넣고 본다.
// 연결된 계정은 E2E가 쓰지 않는 시드 고객 D의 로그인에 원장님 쪽 계정을 잠깐 만들어 붙인다(원장님 쪽 계정은 로그인마다 하나).
// 샵 연결은 직접 지울 수 없어서(S-415) 그 원장님 쪽 계정을 지울 때 같이 지워진다. 샵 작업 기록은 지울 수 없어서 남긴다
const OWNER = 'owner-l';
const OWNER_EMAIL = 'owner-l@seed.test';
const MEMBER_LOGIN = 'customer-d';
const MEMBER_LOGIN_EMAIL = `${MEMBER_LOGIN}@seed.test`;
// 연결된 계정 이름. 지울 때 이 이름의 원장님 쪽 계정만 지운다(시드 데이터를 건드리지 않게)
const NAME = 'E2E 연결 하늘';
const DESIGNER = 'E2E 내보내기 하늘';
const MENU = 'E2E 내보내기 커트';
const HOUR_MS = 60 * 60 * 1000;

test.skip(
  ({ isMobile }) => isMobile,
  '원장님 화면의 폰 배치는 사이클 5단계에서 만들어서, 그 전까지 PC에서만 본다',
);

async function cleanUp() {
  await withDb(async (sql) => {
    const memberUser = () => sql`select id from auth.users where email = ${MEMBER_LOGIN_EMAIL}`;
    const shop = () => sql`${ownerShopId(sql, OWNER_EMAIL)}`;
    // 매니저 바뀜·내보냄 알림은 그 사람의 원장님 쪽 알림함에 간다. 고객 D는 원장님 쪽 계정이 없어서 이 테스트가 만든 것뿐이다
    await sql`
      delete from notifications
      where user_id = (${memberUser()}) and account_type = 'owner'`;
    await sql`delete from owners where user_id = (${memberUser()}) and name = ${NAME}`;
    await sql`delete from slots where shop_id = (${shop()}) and menu_name = ${MENU}`;
    await sql`delete from menus where shop_id = (${shop()}) and name = ${MENU}`;
    await sql`delete from designers where shop_id = (${shop()}) and name = ${DESIGNER}`;
  });
}

test.beforeEach(cleanUp);
test.afterEach(cleanUp);

/** 샵 L에 연결된 계정을 만든다. designer가 true면 디자이너·메뉴·30시간 뒤 판매 전 매물 하나도 같이 만들어 그 디자이너에 붙인다 */
async function connectMember({ designer }: { designer: boolean }): Promise<string> {
  return withDb(async (sql) => {
    const [shop] = await sql<{ id: string; ownerId: string; ownerUserId: string }[]>`
      select s.id, o.id as "ownerId", o.user_id as "ownerUserId"
      from shops s join owners o on o.id = s.owner_id
      where s.id = (${ownerShopId(sql, OWNER_EMAIL)})`;
    let designerId: string | null = null;
    if (designer) {
      const [row] = await sql<{ id: string }[]>`
        insert into designers (shop_id, name, sort_order) values (${shop.id}, ${DESIGNER}, 99)
        returning id`;
      designerId = row.id;
      const [menu] = await sql<
        { id: string; serviceType: string; listPrice: number; durationMinutes: number }[]
      >`
        insert into menus (shop_id, service_type, name, designer_name, designer_id, list_price, duration_minutes, sort_order)
        select shop_id, service_type, ${MENU}, ${DESIGNER}, ${designerId}, list_price, duration_minutes, 99
        from menus where shop_id = ${shop.id} and name = '커트'
        returning id, service_type as "serviceType", list_price as "listPrice", duration_minutes as "durationMinutes"`;
      const now = Date.now();
      const startAt = new Date(Math.ceil((now + 30 * HOUR_MS) / HOUR_MS) * HOUR_MS);
      await sql`
        insert into slots ${sql({
          id: crypto.randomUUID(),
          shop_id: shop.id,
          menu_id: menu.id,
          service_type: menu.serviceType,
          menu_name: MENU,
          designer_name: DESIGNER,
          designer_id: designerId,
          list_price: menu.listPrice,
          duration_minutes: menu.durationMinutes,
          discount_rate: 30,
          sale_price: Math.floor((menu.listPrice * 70) / 100),
          new_customer_only: false,
          start_at: startAt,
          end_at: new Date(startAt.getTime() + menu.durationMinutes * 60 * 1000),
          publish_at: new Date(now - HOUR_MS),
          status: 'published',
          created_by: shop.ownerUserId,
        })}`;
    }
    // 디자이너가 없는 연결은 매니저만이다(디자이너도 매니저도 아닌 연결은 DB가 막는다)
    const [member] = await sql<{ id: string }[]>`
      with account as (
        insert into owners (user_id, name, phone)
        values ((select id from auth.users where email = ${MEMBER_LOGIN_EMAIL}), ${NAME}, '01000000000')
        returning id
      )
      insert into shop_members (shop_id, owner_id, role, is_manager, designer_id, invited_by)
      select ${shop.id}, account.id, 'staff', ${!designer}, ${designerId}, ${shop.ownerId} from account
      returning id`;
    return member.id;
  });
}

/** dedupe_key가 맞는 알림 제목(먼저 보낸 순서). like 무늬를 받는다 */
async function notificationTitles(dedupeKey: string): Promise<string[]> {
  const rows = await withDb(
    (sql) => sql<{ title: string }[]>`
      select payload->>'title' as title from notifications
      where dedupe_key like ${dedupeKey}
      order by created_at`,
  );
  return rows.map((row) => row.title);
}

function memberRow(page: Page) {
  return page
    .getByRole('list', { name: '연결된 계정' })
    .getByRole('listitem')
    .filter({ hasText: NAME });
}

test('원장님이 디자이너 계정에 매니저를 주고 빼면 역할이 바로 바뀌고 알림이 가며, 디자이너도 숨기며 내보낼 수 있다', async ({
  page,
  context,
  baseURL,
}) => {
  const memberId = await connectMember({ designer: true });
  await signInAs(context, OWNER, baseURL!);

  // 1. 매장 설정 → 디자이너: 연결된 계정 줄에 역할과 꺼진 매니저 스위치
  await page.goto('/owner/settings/designers');
  const row = memberRow(page);
  await expect(row).toContainText(`디자이너 · ${DESIGNER}`);
  const managerSwitch = row.getByRole('switch', { name: `${NAME} 매니저` });
  await expect(managerSwitch).not.toBeChecked();

  // 2. 매니저 켜기 → 안내, 역할에 '매니저', 그 사람에게 '매니저가 됐어요'
  await managerSwitch.click();
  await expect(
    page.getByRole('status').filter({ hasText: `${NAME}님에게 매니저를 줬어요` }),
  ).toBeVisible();
  await expect(managerSwitch).toBeChecked();
  await expect(row).toContainText(`디자이너 · ${DESIGNER} · 매니저`);

  // 3. 다시 끄기 → 안내, 역할에서 '매니저'가 빠진다
  await managerSwitch.click();
  await expect(
    page.getByRole('status').filter({ hasText: `${NAME}님의 매니저를 뺐어요` }),
  ).toBeVisible();
  await expect(managerSwitch).not.toBeChecked();
  await expect(row).not.toContainText('· 매니저');

  // 알림은 응답 뒤에 보내서(sendAfterResponse) 잠깐 기다린다. 제목은 payload에 있다
  await expect
    .poll(() => notificationTitles(`member.manager_changed:owner:${memberId}:%`))
    .toEqual(['매니저가 됐어요', '매니저에서 빠졌어요']);

  // 4. [내보내기] → '디자이너도 숨기기'가 켜진 채, 같이 숨기는 메뉴와 판매 전 매물 고르기([모두 마감] 기본)
  await row.getByRole('button', { name: `${NAME} 내보내기` }).click();
  const dialog = page.getByRole('dialog', { name: `${NAME}님 내보내기` });
  const hideDesigner = dialog.getByRole('checkbox', {
    name: `${DESIGNER} 디자이너도 숨기기(샵을 그만둔 경우)`,
  });
  await expect(hideDesigner).toBeChecked();
  await expect(dialog).toContainText('이 디자이너의 메뉴 1개도 같이 숨겨요');
  await expect(dialog.getByRole('group', { name: '판매 전 매물' })).toBeVisible();
  await expect(dialog.getByRole('radio', { name: /모두 마감/ })).toBeChecked();

  // 숨기기를 끄면 메뉴 줄과 매물 고르기가 빠진다. 다시 켜고 내보낸다
  await hideDesigner.uncheck();
  await expect(dialog).not.toContainText('이 디자이너의 메뉴 1개도 같이 숨겨요');
  await expect(dialog.getByRole('group', { name: '판매 전 매물' })).toHaveCount(0);
  await hideDesigner.check();
  await dialog.getByRole('button', { name: '내보내기', exact: true }).click();

  // 5. 목록에서 빠지고 안내가 남는다. 디자이너는 숨긴 디자이너로 간다
  await expect(dialog).toBeHidden();
  await expect(
    page.getByRole('status').filter({ hasText: `${NAME}님을 내보냈어요` }),
  ).toContainText(`${DESIGNER} 디자이너도 숨겼어요`);
  await expect(memberRow(page)).toHaveCount(0);
  await expect(page.getByRole('heading', { name: '숨긴 디자이너 1명' })).toBeVisible();

  // DB: 연결은 원장님이 내보냄으로 끝났고, 디자이너·메뉴는 숨김, 판매 전 매물은 '디자이너 숨김'으로 마감, 그 사람에게 알림
  const after = await withDb(
    (sql) => sql<
      {
        endReason: string | null;
        designerHidden: boolean;
        menuHidden: boolean;
        closed: string[];
      }[]
    >`
      select
        (select end_reason from shop_members where id = ${memberId}) as "endReason",
        (select hidden_at is not null from designers where name = ${DESIGNER}) as "designerHidden",
        (select hidden_at is not null from menus where name = ${MENU}) as "menuHidden",
        array(select close_reason from slots where menu_name = ${MENU} and status = 'closed') as closed`,
  );
  expect(after[0]).toEqual({
    endReason: 'removed',
    designerHidden: true,
    menuHidden: true,
    closed: ['designer_hidden'],
  });
  await expect
    .poll(() => notificationTitles(`member.removed:owner:${memberId}`))
    .toEqual([expect.stringContaining('연결이 끝났어요')]);
});

test('디자이너가 없는 매니저는 스위치가 켜진 채 잠겨 있고, 내보내기 창에 숨기기 칸 없이 내보내면 그 매니저가 열어 둔 화면도 닫힌다', async ({
  page,
  context,
  browser,
  baseURL,
}) => {
  const memberId = await connectMember({ designer: false });
  await signInAs(context, OWNER, baseURL!);

  // 매니저는 다른 기기에서 예약 현황을 열어 두었다. 손님 이름이 보이는 화면이다
  const memberContext = await browser.newContext({ baseURL });
  await signInAs(memberContext, MEMBER_LOGIN, baseURL!, { mode: 'owner' });
  const memberPage = await memberContext.newPage();
  await memberPage.goto('/owner/schedule');
  await expect(memberPage.getByRole('heading', { name: '예약 현황' })).toBeVisible();

  await page.goto('/owner/settings/designers');
  const row = memberRow(page);
  await expect(row).toContainText(`${NAME} · 매니저`);
  await expect(row).toContainText('디자이너가 연결되지 않은 매니저예요. 그만두면 내보내 주세요');
  const managerSwitch = row.getByRole('switch', { name: `${NAME} 매니저` });
  await expect(managerSwitch).toBeChecked();
  await expect(managerSwitch).toBeDisabled();

  await row.getByRole('button', { name: `${NAME} 내보내기` }).click();
  const dialog = page.getByRole('dialog', { name: `${NAME}님 내보내기` });
  await expect(dialog).toContainText('같은 사람을 새 초대 링크로 다시 초대할 수 있어요');
  await expect(dialog.getByRole('checkbox')).toHaveCount(0);
  await dialog.getByRole('button', { name: '내보내기', exact: true }).click();

  await expect(dialog).toBeHidden();
  await expect(page.getByRole('status').filter({ hasText: `${NAME}님을 내보냈어요.` })).toHaveText(
    `${NAME}님을 내보냈어요.`,
  );
  await expect(memberRow(page)).toHaveCount(0);
  const [member] = await withDb(
    (sql) => sql<{ endReason: string | null }[]>`
      select end_reason as "endReason" from shop_members where id = ${memberId}`,
  );
  expect(member.endReason).toBe('removed');

  // 그 화면은 아무것도 누르지 않아도 다음에 새 알림을 물을 때 샵이 없는 화면으로 간다(MEMBER-28).
  // 1분을 기다리지 않게, 다른 탭에 갔다가 돌아온 것처럼 해서 바로 묻게 한다
  for (const state of ['hidden', 'visible']) {
    await memberPage.evaluate((value) => {
      Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => value });
      document.dispatchEvent(new Event('visibilitychange'));
    }, state);
  }
  await expect(memberPage).toHaveURL(/\/owner\/start$/);
  await expect(memberPage.getByRole('heading', { name: '연결된 샵이 없어요' })).toBeVisible();
  await expect(memberPage.getByRole('heading', { name: '예약 현황' })).toHaveCount(0);
  await memberContext.close();
});
