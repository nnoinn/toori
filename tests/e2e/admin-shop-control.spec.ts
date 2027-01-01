import { expect, test } from '@playwright/test';

import { RESULT_UNKNOWN_MESSAGE } from '@/app/admin/result-unknown';
import { MEMBER_ERRORS } from '@/server/members/errors';
import { ADMIN_SLOT_ERRORS } from '@/server/slots/admin-errors';

import { adminActionsOn } from './support/money-booking';
import {
  holdAs,
  holderOf,
  insertOwnSlots,
  ownerShopId,
  releaseHoldsOf,
  removeOwnSlots,
  signInAs,
  withDb,
} from './support/seed';
import { loseNextReply } from './support/server-calls';

// 운영자가 샵에 하는 일을 창을 연 사이 상황이 바뀐 채로 눌러 본다(3-1 점검, docs/manual-check.md 68·70번).
// - 강제 마감: 창을 연 사이 손님이 결제를 시작하면 막고 이유를 보여 준다. 답만 끊기면 이미 처리됐을 수 있다고 알린다(OPS-11, OPS-34)
// - 게시 멈추기: 결제 중인 매물은 그대로다(OPS-10)
// - 연결 끊기: 화면을 열어 둔 디자이너는 다음에 누르는 버튼부터 막히고, 알림에 운영자 메모가 들어가지 않는다(MEMBER-19)
// 매물·시간대·예약의 나머지 경우는 src/server/slots/admin-store.db.test.ts가 본다.
// 입점이 승인된 시드 원장님 L(샘플 헤어 정왕)에 매물과 디자이너 계정을 DB로 넣고 끝나면 지운다. 디자이너 계정은 시드 고객 C의 로그인에
// 원장님 쪽 계정을 잠깐 만들어 붙인다. 운영자 기록은 지울 수 없어서 남는다
const OWNER_EMAIL = 'owner-l@seed.test';
const CUSTOMER = 'customer-a';
const MEMBER = 'customer-c';
const MEMBER_EMAIL = 'customer-c@seed.test';
// 지울 때 이 이름으로 만든 것만 지운다(시드 데이터를 건드리지 않게)
const NAME = 'E2E 끊기 하늘';
const DESIGNER = 'E2E 끊기 디자이너';
const MENU = 'E2E 끊기 커트';
const CLOSE_SLOT = 'E2E 강제 마감 커트';
const KEEP_SLOT = 'E2E 게시 멈춤 커트';
const MEMO = '신고 확인 E2E 메모';

// 운영자 화면은 PC만 만든다(11/26 nnoinn, #592 3차 폰 크기 실행에서 건너뛴다)
test.skip(({ isMobile }) => isMobile, '운영자 화면은 PC만 만든다');

async function cleanUp() {
  await releaseHoldsOf(CUSTOMER);
  await removeOwnSlots([CLOSE_SLOT, KEEP_SLOT, MENU]);
  await withDb(async (sql) => {
    const [shop] = await sql<{ id: string }[]>`${ownerShopId(sql, OWNER_EMAIL)}`;
    await sql`
      update shops set publish_paused_at = null, publish_paused_reason = null, publish_paused_code = null
      where id = ${shop.id}`;
    const account = () => sql`
      select o.id from owners o join auth.users u on u.id = o.user_id
      where u.email = ${MEMBER_EMAIL} and o.name = ${NAME}`;
    await sql`
      delete from notifications
      where split_part(dedupe_key, ':', 3) in (
        select id::text from shop_members where owner_id in (${account()}))`;
    await sql`
      delete from notifications
      where event in ('slot.force_closed', 'shop.publish_paused')
        and user_id = (select id from auth.users where email = ${OWNER_EMAIL})`;
    await sql`delete from owners where id in (${account()})`;
    await sql`delete from menus where shop_id = ${shop.id} and name = ${MENU}`;
    await sql`delete from designers where shop_id = ${shop.id} and name = ${DESIGNER}`;
  });
}

test.beforeEach(cleanUp);
test.afterEach(cleanUp);

async function seedShop() {
  const [shop] = await withDb(
    (sql) => sql<{ id: string; name: string }[]>`
      select id, name from shops where id = (${ownerShopId(sql, OWNER_EMAIL)})`,
  );
  return shop;
}

async function slotState(slotId: string) {
  const [row] = await withDb(
    (sql) => sql<{ status: string; closeReason: string | null }[]>`
      select status, close_reason as "closeReason" from slots where id = ${slotId}`,
  );
  return { ...row };
}

/** 샵 L에 디자이너·그 메뉴·판매 전 매물 하나와, 그 디자이너로 연결된 계정을 만든다 */
async function connectDesigner(shopId: string) {
  const [slotId] = await insertOwnSlots(OWNER_EMAIL, [{ name: MENU, hoursLeft: 30 }]);
  return withDb(async (sql) => {
    const [designer] = await sql<{ id: string }[]>`
      insert into designers (shop_id, name, sort_order) values (${shopId}, ${DESIGNER}, 99)
      returning id`;
    const [menu] = await sql<{ id: string }[]>`
      insert into menus
        (shop_id, service_type, name, list_price, duration_minutes, sort_order, designer_id, designer_name)
      select shop_id, service_type, ${MENU}, list_price, duration_minutes, 99, ${designer.id}, ${DESIGNER}
      from slots where id = ${slotId}
      returning id`;
    await sql`
      update slots set menu_id = ${menu.id}, designer_id = ${designer.id}, designer_name = ${DESIGNER}
      where id = ${slotId}`;
    const [member] = await sql<{ id: string }[]>`
      with account as (
        insert into owners (user_id, name, phone)
        values ((select id from auth.users where email = ${MEMBER_EMAIL}), ${NAME}, '01000000000')
        returning id
      )
      insert into shop_members (shop_id, owner_id, role, is_manager, designer_id, invited_by)
      select s.id, account.id, 'staff', false, ${designer.id}, s.owner_id
      from shops s, account where s.id = ${shopId}
      returning id`;
    return { slotId, memberId: member.id };
  });
}

/** 연결을 끊은 뒤 그 사람과 원장님에게 간 알림 */
async function disconnectAlerts(memberId: string) {
  const rows = await withDb(
    (sql) => sql<{ event: string; title: string; body: string }[]>`
      select event, payload->>'title' as title, payload->>'body' as body from notifications
      where split_part(dedupe_key, ':', 3) = ${memberId}
      order by event`,
  );
  return rows.map((row) => ({ ...row }));
}

test('강제 마감 창을 연 사이 손님이 결제를 시작하면 막고, 마감됐는데 답만 끊기면 이미 처리됐을 수 있다고 알린다', async ({
  page,
  context,
  baseURL,
}) => {
  const [slotId] = await insertOwnSlots(OWNER_EMAIL, [{ name: CLOSE_SLOT, hoursLeft: 30 }]);
  await signInAs(context, 'admin-a', baseURL!);
  await page.goto(`/admin/reservations/slots/${slotId}`);
  await page.getByRole('button', { name: '강제 마감', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: '이 매물을 운영자 마감으로 닫을까요?' });
  const memo = dialog.getByLabel('운영자 메모');
  const submit = dialog.getByRole('button', { name: '강제 마감', exact: true });
  await dialog.getByLabel('원장님에게 보여 줄 사유').selectOption('listing_mismatch');
  await memo.fill(MEMO);

  // 1. 그 사이 손님이 결제를 시작했다: 마감하지 않고 이유를 보여 준다
  await holdAs(CUSTOMER, slotId);
  await submit.click();
  await expect(dialog.getByRole('alert')).toHaveText(ADMIN_SLOT_ERRORS.SLOT_ON_HOLD);
  expect(await slotState(slotId)).toEqual({ status: 'published', closeReason: null });
  expect(await holderOf(slotId)).toBe(CUSTOMER);
  await releaseHoldsOf(CUSTOMER);

  // 2. 마감은 됐는데 답만 끊겼다: 실패했다고 하지 않고, 적던 메모는 그대로다
  const reply = await loseNextReply(page, slotId);
  await submit.click();
  await expect(dialog.getByRole('alert')).toHaveText(RESULT_UNKNOWN_MESSAGE);
  expect(reply.lost()).toBe(1);
  await expect(memo).toHaveValue(MEMO);
  expect(await slotState(slotId)).toEqual({ status: 'closed', closeReason: 'admin' });

  // 3. 다시 눌러도 기록은 한 줄이다
  await submit.click();
  await expect(dialog.getByRole('alert')).toHaveText(ADMIN_SLOT_ERRORS.SLOT_NOT_OPEN);
  expect(await adminActionsOn(slotId)).toEqual([{ action: 'slot.force_close', memo: MEMO }]);
});

test('새 매물 게시를 멈춰도 손님이 결제 중인 매물은 그대로다', async ({
  page,
  context,
  baseURL,
}) => {
  const shop = await seedShop();
  const [slotId] = await insertOwnSlots(OWNER_EMAIL, [{ name: KEEP_SLOT, hoursLeft: 30 }]);
  await holdAs(CUSTOMER, slotId);
  await signInAs(context, 'admin-a', baseURL!);
  await page.goto(`/admin/shops/${shop.id}`);
  await page.getByRole('button', { name: '게시 멈추기', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: '이 샵의 새 매물 게시를 멈출까요?' });
  await dialog.getByLabel('원장님에게 보여 줄 사유').selectOption('user_inquiry');
  await dialog.getByLabel('운영자 메모').fill(MEMO);
  await dialog.getByRole('button', { name: '게시 멈추기', exact: true }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByText('새 매물 등록: 멈춤')).toBeVisible();
  expect(await slotState(slotId)).toEqual({ status: 'published', closeReason: null });
  expect(await holderOf(slotId)).toBe(CUSTOMER);
});

test('디자이너가 화면을 열어 둔 채 연결을 끊으면 다음에 누르는 버튼부터 막히고, 알림에는 이유 없이 문의할 곳만 나온다', async ({
  browser,
  page,
  context,
  baseURL,
}) => {
  const shop = await seedShop();
  const { slotId, memberId } = await connectDesigner(shop.id);

  // 1. 디자이너가 자기 매물의 마감 창을 열어 둔다
  const designerContext = await browser.newContext();
  await signInAs(designerContext, MEMBER, baseURL!, { mode: 'owner' });
  const designerPage = await designerContext.newPage();
  await designerPage.goto('/owner');
  await designerPage
    .getByRole('listitem')
    .filter({ hasText: MENU })
    .getByRole('button', { name: '마감', exact: true })
    .click();
  const closing = designerPage.getByRole('dialog', { name: '매물을 마감할까요?' });
  await closing.getByText('잘못 올림', { exact: true }).click();

  // 2. 그 사이 운영자가 연결을 끊는다. 답이 끊겨 다시 눌러도 한 번만 끊긴다
  await signInAs(context, 'admin-a', baseURL!);
  await page.goto(`/admin/shops/${shop.id}`);
  await page.getByRole('button', { name: `${NAME} 연결 끊기`, exact: true }).click();
  const dialog = page.getByRole('dialog', {
    name: `${NAME}님(디자이너 · ${DESIGNER})의 연결을 끊을까요?`,
  });
  await dialog.getByLabel('운영자 메모').fill(MEMO);
  const submit = dialog.getByRole('button', { name: '연결 끊기', exact: true });
  const reply = await loseNextReply(page, memberId);
  await submit.click();
  await expect(dialog.getByRole('alert')).toHaveText(RESULT_UNKNOWN_MESSAGE);
  expect(reply.lost()).toBe(1);
  await submit.click();
  await expect(dialog.getByRole('alert')).toHaveText(MEMBER_ERRORS.MEMBER_NOT_FOUND);
  expect((await adminActionsOn(memberId)).map(({ memo }) => memo)).toEqual([MEMO]);
  await page.reload();
  await expect(page.getByRole('table', { name: '끝난 연결' })).toContainText(NAME);

  // 3. 열어 둔 창에서 눌러도 마감되지 않고, 다른 화면은 샵이 없는 화면으로 간다
  await closing.getByRole('button', { name: '마감하기', exact: true }).click();
  await expect(closing.getByRole('alert')).toHaveText('연결된 샵이 없어요');
  expect(await slotState(slotId)).toEqual({ status: 'published', closeReason: null });
  await designerPage.goto('/owner/slots/new');
  await expect(designerPage).toHaveURL(/\/owner\/start$/);
  await designerContext.close();

  // 4. 두 사람의 알림에는 문의할 곳만 있고 운영자 메모는 없다
  await expect
    .poll(async () => (await disconnectAlerts(memberId)).map(({ event, title }) => [event, title]))
    .toEqual([
      ['member.disconnected', `${shop.name} 연결이 끝났어요`],
      ['member.staff_disconnected', `운영자가 ${NAME}님의 연결을 끝냈어요`],
    ]);
  for (const { body } of await disconnectAlerts(memberId)) {
    expect(body).toContain('문의는 투리 카카오톡 채널로 해 주세요');
    expect(body).not.toContain(MEMO);
  }
});
