import { expect, test } from '@playwright/test';

import { ownerShopId, signInAs, withDb } from './support/seed';

// 매장 설정 > 디자이너의 '계정' 칸(S-415, MEMBER-01 화면). 원장님이 디자이너 초대 링크와 매니저 초대 링크를 만들고 취소한다.
// - [링크 만들고 복사]를 누르면 링크가 만들어지고 창에 주소(/owner/invite/…)가 보인다. 주소는 만든 직후에만 볼 수 있다(#899)
// - 창을 닫으면 그 디자이너 줄에 "초대 링크 열림"이 보이고, [링크 취소]로 닫으면 다시 [초대 링크 만들기]가 보인다
// - 복사는 브라우저 권한에 달려 있어서 여기서는 보지 않는다(실패하면 안내 없이 [링크 복사]로 복사하게 둔다)
// 입점이 승인된 시드 원장님 L(샘플 헤어 정왕)에서 본다. 디자이너 E2E도 샵 L을 써서, 더한 디자이너·링크는 끝나면 지운다
const OWNER = 'owner-l';
const OWNER_EMAIL = 'owner-l@seed.test';
const DESIGNER = 'E2E 초대 지수';

test.skip(
  ({ isMobile }) => isMobile,
  '원장님 화면의 폰 배치는 사이클 5단계에서 만들어서, 그 전까지 PC에서만 본다',
);

// 링크가 디자이너를 가리키므로 링크부터 지운다. 이 테스트가 만든 매니저만 초대 링크도 지운다(샵 L에 다른 초대는 없다)
async function cleanUp() {
  await withDb(async (sql) => {
    const shop = () => sql`${ownerShopId(sql, OWNER_EMAIL)}`;
    await sql`
      delete from shop_invites
      where shop_id = (${shop()})
        and (designer_id is null
          or designer_id in (select id from designers where shop_id = (${shop()}) and name = ${DESIGNER}))`;
    await sql`delete from designers where shop_id = (${shop()}) and name = ${DESIGNER}`;
  });
}

test.beforeEach(cleanUp);
test.afterEach(cleanUp);

test('원장님이 디자이너·매니저 초대 링크를 만들면 주소가 보이고, 목록에 열린 링크로 남으며 취소할 수 있다', async ({
  page,
  context,
  baseURL,
}) => {
  await withDb(async (sql) => {
    await sql`
      insert into designers (shop_id, name, sort_order)
      values ((${ownerShopId(sql, OWNER_EMAIL)}), ${DESIGNER}, 99)`;
  });
  await signInAs(context, OWNER, baseURL!);

  // 1. 매장 설정 → 디자이너: '계정' 칸에 디자이너 줄과 매니저 줄이 있다
  await page.goto('/owner/settings/designers');
  const accounts = page.getByRole('list', { name: '디자이너별 계정' });
  await expect(accounts).toBeVisible();
  const row = accounts.getByRole('listitem').filter({ hasText: DESIGNER });

  // '계정' 칸의 [매니저·디자이너가 보는 메뉴]를 누르면 메뉴마다 누구에게 무엇이 보이는지 표로 보인다
  await page.getByRole('button', { name: '매니저·디자이너가 보는 메뉴' }).first().click();
  const roleMenus = page.getByRole('dialog', { name: '매니저·디자이너가 보는 메뉴' });
  await expect(roleMenus.getByRole('row', { name: '매물 등록' })).toContainText(
    '샵 전체샵 전체자기 것만',
  );
  await expect(roleMenus.getByRole('row', { name: '정산 계좌' })).toContainText(
    '샵 전체안 보여요안 보여요',
  );
  await page.keyboard.press('Escape');
  await expect(roleMenus).toBeHidden();

  // 2. [초대 링크 만들기] → '매니저 권한도 주기'를 켜고 [링크 만들고 복사] → 창에 링크 주소
  await row.getByRole('button', { name: `${DESIGNER} 초대 링크 만들기` }).click();
  const dialog = page.getByRole('dialog', { name: `${DESIGNER} 초대 링크` });
  await dialog.getByLabel('매니저 권한도 주기').check();
  // 옆의 물음표도 같은 표를 연다. 표를 닫아도 초대 창과 켜 둔 값은 그대로다.
  // 표가 나타난 지 5ms 안에 Esc를 누르면 아래 초대 창도 같이 닫힌다. 사람은 못 하지만 테스트는 할 수 있어서 [닫기]를 누른다
  await dialog.getByRole('button', { name: '매니저·디자이너가 보는 메뉴' }).click();
  await roleMenus.getByRole('button', { name: '닫기' }).click();
  await expect(roleMenus).toBeHidden();
  await expect(dialog.getByLabel('매니저 권한도 주기')).toBeChecked();
  await dialog.getByRole('button', { name: '링크 만들고 복사' }).click();
  await expect(dialog.getByRole('textbox', { name: '초대 링크' })).toHaveValue(
    /\/owner\/invite\/[A-Za-z0-9_-]+$/,
  );
  await expect(dialog.getByText('창을 닫으면 링크 주소는 다시 볼 수 없어요')).toBeVisible();

  // 3. 창을 닫으면 줄에 열린 링크(매니저 권한 포함)가 보인다
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(row).toContainText('초대 링크 열림 · 매니저 권한 포함');
  await expect(row.getByRole('button', { name: `${DESIGNER} 새 링크 만들기` })).toBeVisible();

  // 4. [링크 취소] → 다시 [초대 링크 만들기]. DB에도 취소로 남는다
  await row.getByRole('button', { name: '링크 취소' }).click();
  await expect(row.getByRole('button', { name: `${DESIGNER} 초대 링크 만들기` })).toBeVisible();
  await expect(row).not.toContainText('초대 링크 열림');
  const open = await withDb(
    (sql) => sql`
      select count(*)::int as n from shop_invites i join designers d on d.id = i.designer_id
      where d.name = ${DESIGNER} and i.canceled_at is null and i.used_at is null`,
  );
  expect(open[0].n).toBe(0);

  // 5. [매니저 초대] → 디자이너 없이 매니저만 초대하는 링크. 창을 닫으면 매니저 줄에 열린 링크
  const managerRow = accounts
    .getByRole('listitem')
    .filter({ hasText: '매니저(디자이너가 아닌 사람)' });
  await managerRow.getByRole('button', { name: /매니저 초대$/ }).click();
  const managerDialog = page.getByRole('dialog', { name: '매니저 초대 링크' });
  await expect(managerDialog.getByLabel('매니저 권한도 주기')).toHaveCount(0);
  await managerDialog.getByRole('button', { name: '링크 만들고 복사' }).click();
  await expect(managerDialog.getByRole('textbox', { name: '초대 링크' })).toHaveValue(
    /\/owner\/invite\//,
  );
  await page.keyboard.press('Escape');
  await expect(managerRow).toContainText('초대 링크 열림');
  await managerRow.getByRole('button', { name: '링크 취소' }).click();
  await expect(managerRow.getByRole('button', { name: /매니저 초대$/ })).toBeVisible();
});
