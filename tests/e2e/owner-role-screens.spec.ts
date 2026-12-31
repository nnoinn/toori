import { expect, type Page, test } from '@playwright/test';

import { ownerShopId, signInAs, withDb } from './support/seed';

// 역할에 맞춘 메뉴와 보는 화면 (S-415 권한 표, MEMBER-07·08)과 매니저의 예약 취소 창(MEMBER-23).
// 시드 원장님 A(샘플 헤어 중앙역점)에 디자이너와 연결된 계정을 DB로 넣고, 시작이 지났는데 처리하지 않은 시드 예약 하나를
// 다른 디자이너의 예약일 때와 내 예약일 때로 바꿔 가며 본다. 연결된 계정은 시드 고객 C의 로그인에 원장님 쪽 계정을 잠깐 만들어 붙인다.
// 샵 연결과 이 계정이 남긴 샵 작업 기록은 그 계정을 지울 때 같이 지워진다.
// 매니저는 시작 전 시드 예약에서 취소 확인 창까지만 연다. 환불까지 가는 흐름은 tests/flows/manager-cancel.db.test.ts가 본다
const OWNER_EMAIL = 'owner-a@seed.test';
const MEMBER = 'customer-c';
const MEMBER_EMAIL = 'customer-c@seed.test';
// 지울 때 이 이름의 원장님 쪽 계정만 지운다(시드 데이터를 건드리지 않게)
const NAME = 'E2E 역할 하늘';
const DESIGNER = 'E2E 역할 디자이너';

test.skip(
  ({ isMobile }) => isMobile,
  '원장님 화면의 폰 배치는 사이클 5단계에서 만들어서, 그 전까지 PC에서만 본다',
);

type PendingReservation = {
  id: string;
  code: string;
  slotId: string;
  customerName: string;
  designerId: string | null;
  designerName: string | null;
};

/** 디자이너를 바꿔 본 시드 예약. 끝나면 처음 값으로 되돌린다 */
let pending: PendingReservation | null = null;

async function cleanUp() {
  const changed = pending;
  pending = null;
  await withDb(async (sql) => {
    if (changed) {
      await sql`
        update reservations
        set status = 'confirmed', visit_result = null, visit_recorded_at = null,
          visit_recorded_by = null
        where id = ${changed.id}`;
      await sql`
        update slots
        set status = 'reserved', designer_id = ${changed.designerId},
          designer_name = ${changed.designerName}
        where id = ${changed.slotId}`;
    }
    await sql`
      delete from owners
      where name = ${NAME} and user_id = (select id from auth.users where email = ${MEMBER_EMAIL})`;
    await sql`
      delete from designers
      where shop_id = (${ownerShopId(sql, OWNER_EMAIL)}) and name = ${DESIGNER}`;
  });
}

test.beforeEach(cleanUp);
test.afterEach(cleanUp);

/** 샵 A에 디자이너를 만들고 시드 고객 C의 로그인을 그 디자이너 계정으로 연결한다 */
async function connectDesigner(): Promise<{ designerId: string; memberId: string }> {
  return withDb(async (sql) => {
    const [shop] = await sql<{ id: string; ownerId: string }[]>`
      select id, owner_id as "ownerId" from shops
      where id = (${ownerShopId(sql, OWNER_EMAIL)})`;
    const [row] = await sql<{ designerId: string; memberId: string }[]>`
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
      returning id as "memberId", designer_id as "designerId"`;
    return row;
  });
}

/** 원장님 A 샵에서 시작이 지났는데 방문·노쇼를 처리하지 않은 예약. 시드에는 하나만 있다 */
async function pendingReservation(): Promise<PendingReservation> {
  const rows = await withDb(
    (sql) => sql<PendingReservation[]>`
      select r.id, r.code, r.slot_id as "slotId", c.name as "customerName",
        s.designer_id as "designerId", s.designer_name as "designerName"
      from reservations r
      join slots s on s.id = r.slot_id
      join customers c on c.id = r.customer_id
      where s.shop_id = (${ownerShopId(sql, OWNER_EMAIL)})
        and r.status = 'confirmed' and r.visit_result is null and s.start_at < now()`,
  );
  expect(rows, '시드의 시작이 지난 처리 전 예약').toHaveLength(1);
  return rows[0];
}

/** 원장님 A 샵에서 아직 시작하지 않은 예정 예약. 시드에는 하나만 있다 */
async function upcomingReservationId(): Promise<string> {
  const rows = await withDb(
    (sql) => sql<{ id: string }[]>`
      select r.id
      from reservations r
      join slots s on s.id = r.slot_id
      where s.shop_id = (${ownerShopId(sql, OWNER_EMAIL)})
        and r.status = 'confirmed' and r.visit_result is null and s.start_at > now()`,
  );
  expect(rows, '시드의 시작 전 예정 예약').toHaveLength(1);
  return rows[0].id;
}

const sideMenu = (page: Page, title: string) =>
  page.getByRole('complementary', { name: `${title} 메뉴` });

const needsVisitTitle = (page: Page) =>
  page.locator('[data-slot=card-title]', { hasText: /^처리 필요 \d+건$/ });

test('디자이너는 자기 예약만 보고 처리하며, 메뉴에는 쓸 수 있는 화면만 있다. 매니저가 되면 샵 전체를 보고 예약 취소 창을 연다', async ({
  page,
  context,
  baseURL,
}) => {
  const { designerId, memberId } = await connectDesigner();
  pending = await pendingReservation();
  const reservation = pending;
  await signInAs(context, MEMBER, baseURL!, { mode: 'owner' });

  // 1. 디자이너의 메뉴: 정산·통계·매장 설정이 없다
  await page.goto('/owner');
  const menu = sideMenu(page, '디자이너');
  await expect(menu.getByRole('link', { name: '예약 현황' })).toBeVisible();
  await expect(menu.getByRole('link', { name: '문의하기' })).toBeVisible();
  await expect(menu.getByRole('link', { name: '매물 등록', exact: true })).toBeVisible();
  for (const name of ['매장 설정', '정산', '통계']) {
    await expect(menu.getByRole('link', { name, exact: true })).toHaveCount(0);
  }

  // 2. 대시보드: 샵에는 매물과 예약이 있지만 내 디자이너 것이 없어서 비어 있다
  await expect(page.getByRole('tab', { name: '전체 0' })).toBeVisible();
  await expect(needsVisitTitle(page)).toHaveCount(0);

  // 3. 내 것이 아닌 예약의 주소를 직접 열면 없는 예약과 같고 손님 이름이 보이지 않는다. 정산은 볼 수 없다
  await page.goto(`/owner/reservations/${reservation.id}`);
  await expect(page.getByText('예약을 찾을 수 없어요')).toBeVisible();
  await expect(page.getByText(reservation.customerName)).toHaveCount(0);
  await page.goto('/owner/settlements');
  await expect(page.getByRole('heading', { name: '접근 권한이 없어요' })).toBeVisible();

  // 4. 그 예약이 내 디자이너 것이 되면 대시보드와 예약 상세에 보인다. 취소는 원장님·매니저만 해서 [예약 취소]가 없다
  await withDb(
    (sql) => sql`
      update slots set designer_id = ${designerId}, designer_name = ${DESIGNER}
      where id = ${reservation.slotId}`,
  );
  await page.goto('/owner');
  await expect(needsVisitTitle(page)).toHaveText('처리 필요 1건');
  await page.goto(`/owner/reservations/${reservation.id}`);
  await expect(page.getByText(reservation.customerName).first()).toBeVisible();
  const visitButton = page.getByRole('button', { name: '방문 완료', exact: true });
  await expect(visitButton).toBeVisible();
  await expect(page.getByRole('button', { name: '예약 취소' })).toHaveCount(0);

  // 5. 디자이너가 방문 완료로 처리한다
  await visitButton.click();
  const dialog = page.getByRole('dialog', { name: '방문 완료로 처리할까요?' });
  await dialog.getByRole('button', { name: '방문 완료로 처리', exact: true }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByText('처리한 예약은 바꿀 수 없어요')).toBeVisible();

  // 6. 알림함·예약 현황·문의하기도 열린다
  for (const [path, title] of [
    ['/owner/schedule', '예약 현황'],
    ['/owner/notifications', '알림'],
    ['/owner/inquiries', '문의하기'],
  ]) {
    await page.goto(path);
    await expect(page.getByRole('heading', { level: 1, name: title })).toBeVisible();
  }

  // 7. 매니저가 되면 다시 로그인하지 않아도 샵 전체 매물을 본다. 정산은 그대로 볼 수 없다
  await withDb((sql) => sql`update shop_members set is_manager = true where id = ${memberId}`);
  await page.goto('/owner');
  await expect(sideMenu(page, '매니저')).toBeVisible();
  await expect(page.getByRole('tab', { name: /^전체 [1-9]\d*$/ })).toBeVisible();
  await page.goto('/owner/settlements');
  await expect(page.getByRole('heading', { name: '접근 권한이 없어요' })).toBeVisible();

  // 8. 매니저는 예약 상세에서 원장님과 같은 취소 확인 창을 연다. 패널티도 그대로 보인다(MEMBER-23)
  const upcomingId = await upcomingReservationId();
  await page.goto(`/owner/reservations/${upcomingId}`);
  await page.getByRole('button', { name: '예약 취소', exact: true }).click();
  const chooser = page.getByRole('dialog', { name: '어떻게 취소할까요?' });
  await expect(chooser.getByRole('button', { name: /^손님과 합의 후 취소/ })).toBeVisible();
  await chooser.getByRole('button', { name: /^원장님 사정으로 취소/ }).click();
  const confirm = page.getByRole('dialog', { name: '원장님 사정으로 취소' });
  await expect(confirm).toContainText(
    '원장님: 패널티 5,000원을 아직 지급하지 않은 정산금에서 먼저 빼고, 모자라면 다음 정산에서 빼요',
  );
  await confirm
    .getByRole('checkbox', { name: '손님 전액 환불과 패널티 5,000원을 확인했어요' })
    .check();
  await expect(
    confirm.getByRole('button', { name: '원장님 사정으로 취소하기', exact: true }),
  ).toBeEnabled();
  // 취소하지 않고 닫으면 예약은 그대로다
  await page.keyboard.press('Escape');
  await expect(confirm).toBeHidden();
  await expect(page.getByRole('button', { name: '예약 취소', exact: true })).toBeVisible();
});
