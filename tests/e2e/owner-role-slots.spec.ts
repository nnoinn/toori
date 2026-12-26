import { expect, type Page, test } from './support/zz-dialog-measure';

import { tutorialMemoryKey } from '@/app/owner/(console)/tutorial/tutorial-memory';

import { dateLabel, firstOpenDateKey, shortDate } from './support/dates';
import { ownerShopId, signInAs, withDb } from './support/seed';

// 디자이너 계정의 매물 다루기 (S-415 권한 표, MEMBER-06·07).
// 시드 원장님 A(샘플 헤어 중앙역점)에 디자이너와 그 메뉴를 DB로 넣고, 시드 고객 C의 로그인에 원장님 쪽 계정을 잠깐 만들어 연결한다.
// 디자이너가 자기 메뉴로 매물을 올리고 마감하고, 남의 매물은 열지 못하고, 취소된 자기 매물의 다시 올리기 화면을 연다
const OWNER_EMAIL = 'owner-a@seed.test';
const MEMBER = 'customer-c';
const MEMBER_EMAIL = 'customer-c@seed.test';
// 지울 때 이 이름으로 만든 것만 지운다(시드 데이터를 건드리지 않게)
const NAME = 'E2E 매물 하늘';
const DESIGNER = 'E2E 매물 디자이너';
const MENU = 'E2E 매물 커트';
/** 시드 메뉴(이 디자이너 것이 아니다) */
const OTHER_MENU = '여성 커트';

test.skip(
  ({ isMobile }) => isMobile,
  '원장님 화면의 폰 배치는 사이클 5단계에서 만들어서, 그 전까지 PC에서만 본다',
);

/** 이 메뉴로 올린 매물 → 메뉴 → 계정(샵 연결도 같이 지워진다) → 디자이너 순서로 지운다 */
async function cleanUp() {
  await withDb(async (sql) => {
    const [shop] = await sql<{ id: string }[]>`${ownerShopId(sql, OWNER_EMAIL)}`;
    await sql`
      delete from slots
      where shop_id = ${shop.id}
        and menu_id in (select id from menus where shop_id = ${shop.id} and name = ${MENU})`;
    await sql`delete from menus where shop_id = ${shop.id} and name = ${MENU}`;
    await sql`
      delete from owners
      where name = ${NAME} and user_id = (select id from auth.users where email = ${MEMBER_EMAIL})`;
    await sql`delete from designers where shop_id = ${shop.id} and name = ${DESIGNER}`;
  });
}

test.beforeEach(cleanUp);
test.afterEach(cleanUp);

/** 디자이너와 그 메뉴(60분, 20,000원), 그 디자이너로 연결된 계정을 만든다 */
async function connectDesigner(): Promise<string> {
  return withDb(async (sql) => {
    const [shop] = await sql<{ id: string; ownerId: string }[]>`
      select id, owner_id as "ownerId" from shops
      where id = (${ownerShopId(sql, OWNER_EMAIL)})`;
    const [designer] = await sql<{ id: string }[]>`
      insert into designers (shop_id, name, sort_order) values (${shop.id}, ${DESIGNER}, 99)
      returning id`;
    await sql`
      insert into menus
        (shop_id, service_type, name, list_price, duration_minutes, sort_order, designer_id, designer_name)
      values (${shop.id}, 'cut', ${MENU}, 20000, 60, 99, ${designer.id}, ${DESIGNER})`;
    await sql`
      with account as (
        insert into owners (user_id, name, phone)
        values ((select id from auth.users where email = ${MEMBER_EMAIL}), ${NAME}, '01000000000')
        returning id
      )
      insert into shop_members (shop_id, owner_id, role, is_manager, designer_id, invited_by)
      select ${shop.id}, account.id, 'staff', false, ${designer.id}, ${shop.ownerId} from account`;
    return shop.id;
  });
}

/** 이 디자이너 것이 아닌 판매 전 매물 하나 */
async function othersSlotId(shopId: string): Promise<string> {
  const [row] = await withDb(
    (sql) => sql<{ id: string }[]>`
      select id from slots
      where shop_id = ${shopId} and window_id is null and start_at > now()
        and status in ('scheduled', 'published') and designer_name is distinct from ${DESIGNER}
      order by start_at desc
      limit 1`,
  );
  expect(row, '시드의 다른 판매 전 매물').toBeTruthy();
  return row.id;
}

async function mySlot(shopId: string) {
  const rows = await withDb(
    (sql) => sql<{ id: string; status: string; designerName: string | null }[]>`
      select id, status, designer_name as "designerName" from slots
      where shop_id = ${shopId} and menu_name = ${MENU}`,
  );
  expect(rows, '디자이너가 올린 매물').toHaveLength(1);
  return rows[0];
}

/** ① 서비스 고르는 카드 */
const menuCard = (page: Page) =>
  page.locator('[data-slot=card]').filter({ hasText: '① 어떤 서비스를 올릴까요?' });

/** ① 내 메뉴 → ② 날짜와 첫 시각 → ③ 30% → [등록하기]. 고른 시각을 돌려준다 */
async function postSlot(page: Page, dateKey: string): Promise<string> {
  await menuCard(page)
    .getByRole('button', { name: new RegExp(MENU) })
    .click();
  await page.getByRole('button', { name: '다음', exact: true }).click();
  await page
    .getByRole('group', { name: '날짜' })
    .getByRole('button', { name: dateLabel(dateKey), exact: true })
    .click();
  const first = page.getByRole('region', { name: '시작 시각' }).locator('button:enabled').first();
  const time = (await first.textContent())?.trim() ?? '';
  expect(time, '고를 수 있는 시작 시각').toMatch(/^\d{2}:\d{2}$/);
  await first.click();
  await page.getByRole('button', { name: '다음', exact: true }).click();
  await page
    .getByRole('radiogroup', { name: '할인율' })
    .getByRole('radio', { name: '30%' })
    .click();
  await page.getByRole('button', { name: '등록하기', exact: true }).click();
  await expect(page.getByText('매물을 올렸어요')).toBeVisible();
  return time;
}

test('디자이너는 자기 메뉴로 매물을 올리고 마감하며, 다른 디자이너의 매물은 고칠 수 없다', async ({
  page,
  context,
  baseURL,
}) => {
  const shopId = await connectDesigner();
  // 등록 화면의 말풍선(S-412)은 이미 본 것으로 둔다(말풍선의 [다음]과 섞이지 않게, owner-slot.spec.ts와 같다)
  await context.addInitScript(({ key, value }) => localStorage.setItem(key, value), {
    key: tutorialMemoryKey(shopId),
    value: JSON.stringify({ checklistHidden: false, seenTours: ['slot_single', 'slot_window'] }),
  });
  await signInAs(context, MEMBER, baseURL!, { mode: 'owner' });
  const dateKey = firstOpenDateKey(4);

  // 1. 왼쪽 메뉴의 [매물 등록]을 누르면 내 메뉴만 고를 수 있다
  await page.goto('/owner');
  await page
    .getByRole('complementary', { name: '디자이너 메뉴' })
    .getByRole('link', { name: '매물 등록', exact: true })
    .click();
  await expect(menuCard(page).getByRole('button', { name: new RegExp(MENU) })).toBeVisible();
  await expect(menuCard(page).getByRole('button', { name: new RegExp(OTHER_MENU) })).toHaveCount(0);

  // 자기 메뉴뿐이라 디자이너 고르기 칸이 없다
  await expect(menuCard(page).getByRole('button', { name: /^디자이너 고르기/ })).toHaveCount(0);

  // 2. 올리면 내 디자이너의 매물로 저장되고, 대시보드에 [수정]·[마감]과 함께 보인다
  const time = await postSlot(page, dateKey);
  const saved = await mySlot(shopId);
  expect(saved).toMatchObject({ status: 'scheduled', designerName: DESIGNER });
  await page.getByRole('link', { name: '대시보드로' }).click();
  const row = page
    .getByRole('listitem')
    .filter({ hasText: `${shortDate(dateKey)} ${time}` })
    .filter({ hasText: MENU });
  await expect(row.getByRole('link', { name: '수정', exact: true })).toBeVisible();

  // 3. 다른 디자이너 매물의 수정 화면 주소를 직접 열면 없는 매물과 같다. 내 매물은 열린다
  await page.goto(`/owner/slots/${await othersSlotId(shopId)}/edit`);
  await expect(page.getByText('매물을 찾을 수 없어요')).toBeVisible();
  await page.goto(`/owner/slots/${saved.id}/edit`);
  await expect(page.getByText('③ 얼마나 할인할까요?')).toBeVisible();

  // 4. 부분 마감에는 디자이너를 고르는 칸이 없고, 내 것만 마감한다고 알려 준다
  await page.goto('/owner/slots/partial-close');
  await page
    .getByRole('group', { name: '날짜' })
    .getByRole('button', { name: dateLabel(dateKey), exact: true })
    .click();
  await expect(page.getByText(/^내 매물과 서비스만 마감해요\./)).toBeVisible();
  await expect(page.getByRole('region', { name: '디자이너', exact: true })).toHaveCount(0);

  // 5. 대시보드에서 내 매물을 마감한다
  await page.goto('/owner');
  await row.getByRole('button', { name: '마감', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: '매물을 마감할까요?' });
  await dialog
    .getByRole('group', { name: '마감 사유' })
    .getByText('잘못 올림', { exact: true })
    .click();
  await dialog.getByRole('button', { name: '마감하기', exact: true }).click();
  await expect(dialog).toBeHidden();
  expect(await mySlot(shopId)).toMatchObject({ id: saved.id, status: 'closed' });

  // 6. 손님이 취소한 내 매물은 재등록 안내(S-400)가 여는 주소에서 다시 올릴 수 있다
  await withDb(
    (sql) => sql`
      update slots set status = 'cancelled', closed_at = null, close_reason = null
      where id = ${saved.id}`,
  );
  await page.goto(`/owner/slots/${saved.id}/relist`);
  await expect(page.getByRole('button', { name: '예, 다시 올리기' })).toBeVisible();
});
