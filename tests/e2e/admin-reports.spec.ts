import { expect, test } from '@playwright/test';

import { signInAs, withDb } from './support/seed';

// 운영자 신고 처리(A-111, REPORT-07)와 3-1 점검 79번(#1023).
// 원장님이 탈퇴해 마감된 매물을 두 사람이 신고했다. 운영자가 화면을 열어 둔 사이에 한 사람이 더 신고하면,
// [조치함]은 화면에서 본 2건만 처리하고 새 신고는 확인 중으로 남는다. 대상 화면은 지금 상태를 보여 준다.
// 시드 샵을 건드리지 않게 이 테스트만의 샵·매물·고객을 넣고 끝나면 지운다
const SHOP_NAME = 'E2E신고처리샵';
const MENU_NAME = 'E2E신고된커트';
const REASON = 'E2E 탈퇴한 샵이라 더 조치할 것이 없음';

// 운영자 화면은 PC만 만든다(11/26 nnoinn, #592 3차 폰 크기 실행에서 건너뛴다)
test.skip(({ isMobile }) => isMobile, '운영자 화면은 PC만 만든다');

async function insertReported() {
  return withDb((sql) =>
    sql.begin(async (tx) => {
      const users = await tx<{ id: string }[]>`
        insert into profiles (id) select gen_random_uuid() from generate_series(1, 4) returning id`;
      const [ownerUser, ...customerUsers] = users.map(({ id }) => id);
      const [owner] = await tx<{ id: string }[]>`
        insert into owners (user_id, name, withdrawn_at) values (${ownerUser}, ${SHOP_NAME}, now())
        returning id`;
      // 위치와 주소는 시드 샵 하나에서 가져온다
      const [shop] = await tx<{ id: string }[]>`
        insert into shops (owner_id, name, category, phone, road_address, sido, sigungu, sigungu_code,
          location, business_name, representative_name, business_registration_number, opened_on, status)
        select ${owner.id}, ${SHOP_NAME}, 'hair', '000-0000-0000', s.road_address, s.sido, s.sigungu,
          s.sigungu_code, s.location, ${SHOP_NAME}, ${SHOP_NAME}, '000-00-00000', '2026-01-01', 'withdrawn'
        from shops s join owners o on o.id = s.owner_id join auth.users u on u.id = o.user_id
        where u.email = 'owner-a@seed.test' limit 1
        returning id`;
      const [menu] = await tx<{ id: string }[]>`
        insert into menus (shop_id, service_type, name, list_price, duration_minutes, sort_order)
        values (${shop.id}, 'cut', ${MENU_NAME}, 20000, 60, 0) returning id`;
      const [slot] = await tx<{ id: string }[]>`
        insert into slots (shop_id, menu_id, service_type, menu_name, list_price, duration_minutes,
          discount_rate, sale_price, start_at, end_at, publish_at, status, closed_at, close_reason, created_by)
        values (${shop.id}, ${menu.id}, 'cut', ${MENU_NAME}, 20000, 60, 30, 14000,
          now() + interval '20 hours', now() + interval '21 hours', now() - interval '2 hours',
          'closed', now() - interval '1 hour', 'account_withdrawal', ${ownerUser})
        returning id`;
      const customers = await tx<{ id: string }[]>`
        insert into customers ${tx(customerUsers.map((id) => ({ user_id: id, name: SHOP_NAME, nickname: SHOP_NAME })))}
        returning id`;
      const [first, second, late] = customers.map(({ id }) => id);
      await tx`
        insert into reports (customer_id, shop_id, slot_id, reason, memo, created_at) values
          (${first}, ${shop.id}, ${slot.id}, 'fake_info', null, now() - interval '3 hours'),
          (${second}, ${shop.id}, ${slot.id}, 'other', 'E2E 사진이 달라요', now() - interval '2 hours')`;
      return { userIds: users.map(({ id }) => id), shopId: shop.id, slotId: slot.id, late };
    }),
  );
}

test('마감된 매물의 신고: 화면을 연 뒤에 들어온 신고는 확인 중으로 남기고, 본 신고만 처리한다', async ({
  page,
  context,
  baseURL,
}) => {
  const { userIds, shopId, slotId, late } = await insertReported();

  try {
    await signInAs(context, 'admin-a', baseURL!);
    await page.goto(`/admin/reports?q=${encodeURIComponent(SHOP_NAME)}`);
    const main = page.getByRole('main');
    const row = main.getByRole('row').filter({ hasText: SHOP_NAME });
    await expect(row).toHaveCount(1);
    await expect(row).toContainText('2명');
    await expect(row.getByText('확인 중 2', { exact: true })).toBeVisible();

    // 화면을 열어 둔 사이에 새 신고가 들어온다
    await withDb(
      (sql) => sql`
        insert into reports (customer_id, shop_id, slot_id, reason)
        values (${late}, ${shopId}, ${slotId}, 'offensive')`,
    );
    await row.getByRole('button', { name: '조치함' }).click();
    const dialog = page.getByRole('dialog', { name: '조치함으로 처리할까요?' });
    await expect(dialog).toContainText('확인 중 2건');
    await dialog.getByRole('textbox', { name: '사유' }).fill(REASON);
    await dialog.getByRole('button', { name: '조치함' }).click();
    await expect(dialog.getByRole('status')).toHaveText(
      '신고 2건을 "조치함"으로 처리했어요. 그사이 새로 들어온 신고 1건은 확인 중으로 남겨 뒀어요.',
    );
    await dialog.getByRole('button', { name: '닫기' }).first().click();

    // 새 신고가 남아 있어서 확인 중 탭에 그대로 있다
    await expect(row.getByText('확인 중 1', { exact: true })).toBeVisible();
    await expect(row.getByText('조치함 2', { exact: true })).toBeVisible();
    const saved = await withDb(
      (sql) => sql<{ memo: string }[]>`
        select memo from admin_actions where target_type = 'slot' and target_id = ${slotId}`,
    );
    expect(saved.map(({ memo }) => memo)).toEqual([`신고 2건: ${REASON}`]);

    // 대상 화면은 지금 상태를 보여 준다(점검 79번)
    await row.getByRole('link', { name: new RegExp(MENU_NAME) }).click();
    await expect(main.getByText('마감', { exact: true })).toBeVisible();
    await expect(main.getByText('계정 탈퇴로 일괄 마감')).toBeVisible();
    await main.getByRole('link', { name: SHOP_NAME }).first().click();
    await expect(page).toHaveURL(new RegExp(`/admin/shops/${shopId}`));
    await expect(main.getByText('계정 탈퇴', { exact: true }).first()).toBeVisible();
  } finally {
    await withDb((sql) =>
      sql.begin(async (tx) => {
        await tx`delete from admin_actions where target_id = ${slotId}`;
        await tx`delete from reports where shop_id = ${shopId}`;
        await tx`delete from slots where shop_id = ${shopId}`;
        await tx`delete from menus where shop_id = ${shopId}`;
        await tx`delete from shops where id = ${shopId}`;
        await tx`delete from customers where user_id in ${tx(userIds)}`;
        await tx`delete from owners where user_id in ${tx(userIds)}`;
        await tx`delete from profiles where id in ${tx(userIds)}`;
      }),
    );
  }
});
