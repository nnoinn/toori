import { expect, test } from '@playwright/test';

import { signInAs, withDb } from './support/seed';

// 운영자가 입점 심사 화면을 열어 둔 사이 원장님이 신청 내용을 고치면, 보지 않은 값으로 승인·반려하지 않는다(A-101, AIREVIEW-14).
// 어떤 값을 견주는지는 src/server/shops/seen-values-rules.test.ts, 잠근 뒤 견주는지는 review-store.test.ts가 실제 DB로 본다.
// 여기서는 안내와 [새로 보기]가 이어지고, 새로 본 값이 다음 승인·반려에 쓰이는지 본다.
// 끝까지 승인하지는 않는다: 운영자 작업 기록은 지울 수 없어서(#372) 뒤에 찍는 매뉴얼 사진에 남는다
const OWNER_EMAIL = 'owner-b@seed.test';
const NEW_BUSINESS_NAME = '투리 시험 상호';
const REASON = '등록증 글자가 흐려요(E2E 시험 사유)';

// 운영자 화면은 PC만 만든다(11/26 nnoinn, #592 3차 폰 크기 실행에서 건너뛴다)
test.skip(({ isMobile }) => isMobile, '운영자 화면은 PC만 만든다');

type Application = {
  id: string;
  status: string;
  category: string;
  businessName: string;
  businessDocPath: string | null;
  rejectionReason: string | null;
};

/** 승인을 기다리는 시드 원장님 B의 신청 */
async function application(): Promise<Application> {
  const [row] = await withDb(
    (sql) => sql<Application[]>`
      select s.id, s.status, s.category, s.business_name as "businessName",
        s.business_doc_path as "businessDocPath", s.rejection_reason as "rejectionReason"
      from shops s join owners o on o.id = s.owner_id join auth.users u on u.id = o.user_id
      where u.email = ${OWNER_EMAIL}`,
  );
  expect(row, `시드 원장님 ${OWNER_EMAIL}의 샵`).toBeDefined();
  return row;
}

test('심사 화면을 연 사이 원장님이 신청을 고치면 승인·반려하지 않고, [새로 보기]로 고친 값을 보여 준다', async ({
  page,
  context,
  baseURL,
}) => {
  const before = await application();
  expect(before).toMatchObject({ status: 'pending', category: 'hair' });

  try {
    await signInAs(context, 'admin-a', baseURL!);
    await page.goto(`/admin/shops/${before.id}`);
    const main = page.getByRole('main');
    const dialog = page.getByRole('dialog');

    // 승인 창을 연 사이 원장님이 업종을 바꿨다
    await main.getByRole('button', { name: '승인', exact: true }).click();
    await withDb((sql) => sql`update shops set category = 'nail_lash' where id = ${before.id}`);
    await dialog.getByRole('button', { name: '승인하기' }).click();
    await expect(dialog.getByRole('alert')).toHaveText(
      '그사이 바뀐 값이 있어요: 업종. 새로 보고 다시 해 주세요',
    );
    await expect(dialog.getByRole('button', { name: '승인하기' })).toBeDisabled();
    await expect(dialog.getByRole('button', { name: '취소' })).toHaveCount(0);
    await dialog.getByRole('button', { name: '새로 보기' }).click();
    await expect(dialog).toHaveCount(0);
    await expect(main.getByText('네일·속눈썹', { exact: true })).toBeVisible();

    // 반려 창에서 사유를 적는 사이 상호도 바꿨다. 업종은 이미 새로 봤으므로 상호만 알린다
    await main.getByRole('button', { name: '반려', exact: true }).click();
    await dialog.getByLabel('반려 사유').fill(REASON);
    await dialog.getByRole('checkbox').check();
    await withDb(
      (sql) => sql`update shops set business_name = ${NEW_BUSINESS_NAME} where id = ${before.id}`,
    );
    await dialog.getByRole('button', { name: '반려하기' }).click();
    await expect(dialog.getByRole('alert')).toHaveText(
      '그사이 바뀐 값이 있어요: 상호. 새로 보고 다시 해 주세요',
    );
    await expect(dialog.getByRole('button', { name: '반려하기' })).toBeDisabled();
    await dialog.getByRole('button', { name: '새로 보기' }).click();
    await expect(main.getByText(NEW_BUSINESS_NAME, { exact: true }).first()).toBeVisible();

    // 적던 사유는 남고, 등록증 지우기는 새로 본 등록증을 보고 다시 고르게 풀려 있다. 안내도 사라진다
    await main.getByRole('button', { name: '반려', exact: true }).click();
    await expect(dialog.getByLabel('반려 사유')).toHaveValue(REASON);
    await expect(dialog.getByRole('checkbox')).not.toBeChecked();
    await expect(dialog.getByRole('alert')).toHaveCount(0);
    await expect(dialog.getByRole('button', { name: '반려하기' })).toBeEnabled();
    await dialog.getByRole('button', { name: '취소' }).click();
    await expect(dialog).toHaveCount(0);

    // 두 번 모두 처리되지 않았고 등록증 파일도 그대로다
    expect(await application()).toEqual({
      ...before,
      category: 'nail_lash',
      businessName: NEW_BUSINESS_NAME,
    });
  } finally {
    await withDb(
      (sql) => sql`
        update shops set category = ${before.category}, business_name = ${before.businessName}
        where id = ${before.id}`,
    );
  }
});
