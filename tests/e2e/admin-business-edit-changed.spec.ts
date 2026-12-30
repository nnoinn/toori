import { expect, test } from '@playwright/test';

import { signInAs, withDb } from './support/seed';

// 운영자가 [사업자 정보 수정] 창을 열어 둔 사이 다른 운영자가 고친 값을 예전 값으로 되돌리지 않는다(#50 4장, OPS-59).
// 저장이 막히는지와 새로 보고 저장하면 둘 다 남는지는 src/server/shops/business-info.db.test.ts가 실제 DB로 본다.
// 여기서는 안내와 [새로 보기]가 이어지고, 적던 값이 남고, 새로 본 값이 다음 저장에 쓰이는지 본다.
// 끝까지 저장하지는 않는다: 운영자 작업 기록은 지울 수 없어서(#372) 뒤에 찍는 매뉴얼 사진에 남는다
const OWNER_EMAIL = 'owner-a@seed.test';
const NEW_BUSINESS_NAME = '투리 시험 상호';
const NEW_OPENED_ON = '2021-04-05';
const NEW_NAME = '바뀐대표';
const TYPED_NAME = '적던대표';
const REASON = '카카오톡 문의(E2E 시험 사유)';

// 운영자 화면은 PC만 만든다(11/26 nnoinn, #592 3차 폰 크기 실행에서 건너뛴다)
test.skip(({ isMobile }) => isMobile, '운영자 화면은 PC만 만든다');

type Business = {
  id: string;
  status: string;
  businessName: string;
  representativeName: string;
  openedOn: string;
};

/** 승인된 시드 원장님 A 샵의 사업자 정보 */
async function business(): Promise<Business> {
  const [row] = await withDb(
    (sql) => sql<Business[]>`
      select s.id, s.status, s.business_name as "businessName",
        s.representative_name as "representativeName", s.opened_on::text as "openedOn"
      from shops s join owners o on o.id = s.owner_id join auth.users u on u.id = o.user_id
      where u.email = ${OWNER_EMAIL}`,
  );
  expect(row, `시드 원장님 ${OWNER_EMAIL}의 샵`).toBeDefined();
  return row;
}

test('수정 창을 연 사이 다른 운영자가 고친 칸은 되돌리지 않고 알리고, [새로 보기]를 누르면 적던 칸은 남는다', async ({
  page,
  context,
  baseURL,
}) => {
  const before = await business();
  expect(before.status).toBe('approved');

  try {
    await signInAs(context, 'admin-a', baseURL!);
    await page.goto(`/admin/shops/${before.id}`);
    const edit = page.getByRole('button', { name: '사업자 정보 수정' });
    const dialog = page.getByRole('dialog');
    const save = dialog.getByRole('button', { name: '저장하기' });
    const alert = dialog.getByRole('alert');

    // 대표자명과 사유를 적는 사이 다른 운영자가 상호를 고쳤다
    await edit.click();
    await dialog.getByLabel('대표자명').fill(TYPED_NAME);
    await dialog.getByLabel('변경 사유').fill(REASON);
    await withDb(
      (sql) => sql`update shops set business_name = ${NEW_BUSINESS_NAME} where id = ${before.id}`,
    );
    await save.click();
    await expect(alert).toHaveText('그사이 바뀐 값이 있어요: 상호. 새로 보고 다시 해 주세요');
    await expect(save).toBeDisabled();
    await expect(dialog.getByRole('button', { name: '취소' })).toHaveCount(0);

    // 안내를 읽는 사이 개업일자도 바뀌었다. [새로 보기]는 창을 닫지 않고, 알려 준 상호만 새 값으로 바꾼다. 적던 것은 남는다
    await withDb(
      (sql) => sql`update shops set opened_on = ${NEW_OPENED_ON} where id = ${before.id}`,
    );
    await dialog.getByRole('button', { name: '새로 보기' }).click();
    await expect(dialog.getByLabel('상호')).toHaveValue(NEW_BUSINESS_NAME);
    await expect(dialog.getByLabel('대표자명')).toHaveValue(TYPED_NAME);
    await expect(dialog.getByLabel('변경 사유')).toHaveValue(REASON);
    await expect(alert).toHaveCount(0);
    await expect(dialog.getByRole('button', { name: '취소' })).toBeEnabled();

    // 창 뒤의 화면이 새 개업일자까지 읽었어도 창의 칸은 예전 날짜다. 창에서 본 값으로 견줘서 되돌리지 않는다.
    // 이미 새로 본 상호는 다시 알리지 않는다(창이 떠 있는 동안 뒤의 화면은 역할로 찾을 수 없다)
    await expect(page.locator('main').getByText(NEW_OPENED_ON, { exact: true })).toBeAttached();
    await withDb(
      (sql) => sql`update shops set representative_name = ${NEW_NAME} where id = ${before.id}`,
    );
    await save.click();
    await expect(alert).toHaveText(
      '그사이 바뀐 값이 있어요: 대표자명, 개업일자. 새로 보고 다시 해 주세요',
    );

    // 막힌 채 창을 닫아도 화면을 새로 읽는다. 다 읽을 때까지 버튼이 잠겨서, 바로 다시 눌러도 지금 값이 채워진다
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    await edit.click();
    await expect(dialog.getByLabel('상호')).toHaveValue(NEW_BUSINESS_NAME);
    await expect(dialog.getByLabel('대표자명')).toHaveValue(NEW_NAME);
    await expect(dialog.getByLabel('개업일자')).toHaveValue(NEW_OPENED_ON);
    await expect(dialog.getByLabel('변경 사유')).toHaveValue('');
    await expect(alert).toHaveCount(0);

    // 한 번도 저장되지 않았다
    expect(await business()).toEqual({
      ...before,
      businessName: NEW_BUSINESS_NAME,
      representativeName: NEW_NAME,
      openedOn: NEW_OPENED_ON,
    });
  } finally {
    await withDb(
      (sql) => sql`
        update shops set business_name = ${before.businessName},
          representative_name = ${before.representativeName}, opened_on = ${before.openedOn}
        where id = ${before.id}`,
    );
  }
});
