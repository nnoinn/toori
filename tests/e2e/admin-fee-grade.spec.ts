import { expect, test } from '@playwright/test';

import { signInAs, withDb } from './support/seed';

// 운영자의 수수료 등급 바꾸기(A-118, #1204, OPS-57): 원장님 상세에서 우수를 주고 끝낸다.
// 막는 경우와 저장하는 값은 src/server/fee-grades/의 테스트가 본다. 여기서는 창 두 단계와 저장한 뒤 화면·알림·운영자 기록이 이어지는지 본다
// 승인된 샵이어야 등급 카드가 있다(시드 원장님 B의 샵은 승인 대기)
const OWNER_EMAIL = 'owner-l@seed.test';
const REASON = '등급 E2E 이벤트';

// 운영자 화면은 PC만 만든다(11/26 nnoinn, #592 3차 폰 크기 실행에서 건너뛴다)
test.skip(({ isMobile }) => isMobile, '운영자 화면은 PC만 만든다');

test('원장님 상세에서 우수를 주고 끝내면 등급과 기록이 바뀌고, 원장님 알림과 운영자 기록이 남는다', async ({
  page,
  context,
  baseURL,
}) => {
  const [owner] = await withDb(
    (sql) => sql<{ id: string; userId: string; shopId: string }[]>`
      select o.id, o.user_id as "userId", s.id as "shopId"
      from owners o join auth.users u on u.id = o.user_id join shops s on s.owner_id = o.id
      where u.email = ${OWNER_EMAIL} and o.withdrawn_at is null`,
  );
  // 다른 테스트의 예약 작업이 이 샵을 파트너로 만들었을 수 있어서, 일반에서 시작하게 거둔다(기록은 지울 수 없다)
  const startAsStandard = () =>
    withDb(
      (sql) => sql`
        update shop_fee_grades set revoked_at = now(), revoke_reason = '등급 E2E 정리'
        where shop_id = ${owner.shopId} and revoked_at is null`,
    );
  await startAsStandard();

  try {
    await signInAs(context, 'admin-a', baseURL!);
    await page.goto(`/admin/users/owners/${owner.id}`);
    await expect(page.getByText('플랫폼 수수료 할인율별 6~10%')).toBeVisible();

    // 우수: 마지막 날과 사유를 적어야 다음으로 간다
    await page.getByRole('button', { name: '등급 바꾸기' }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByRole('radio', { name: /^우수/ }).check();
    await dialog.getByLabel('마지막 날').fill('2099-01-31');
    await expect(dialog.getByRole('button', { name: '다음' })).toBeDisabled();
    await dialog.getByLabel('사유').fill(REASON);
    await dialog.getByRole('button', { name: '다음' }).click();
    await expect(dialog.getByText('일반 → 우수(2099-01-31까지)')).toBeVisible();
    await expect(dialog.getByText('이미 확정된 예약에는 적용되지 않아요')).toBeVisible();
    await dialog.getByRole('button', { name: '바꾸기' }).click();
    await expect(dialog).toBeHidden();
    await expect(page.getByText('우수(2099-01-31까지)')).toBeVisible();
    const records = page.getByRole('table', { name: '수수료 등급 기록' });
    await expect(records.getByRole('row').nth(1)).toContainText(REASON);

    // 끝내기: 원장님에게 보여 줄 사유도 골라야 한다
    await page.getByRole('button', { name: '등급 바꾸기' }).click();
    await dialog.getByRole('radio', { name: /^일반/ }).check();
    await dialog.getByLabel('사유', { exact: true }).fill(REASON);
    await expect(dialog.getByRole('button', { name: '다음' })).toBeDisabled();
    await dialog.getByRole('combobox').selectOption('wrong_grade');
    await dialog.getByRole('button', { name: '다음' }).click();
    await dialog.getByRole('button', { name: '끝내기' }).click();
    await expect(dialog).toBeHidden();
    await expect(page.getByText('플랫폼 수수료 할인율별 6~10%')).toBeVisible();
    await expect(records.getByRole('row').nth(1)).toContainText(
      '등급이 잘못 들어가서 바로잡았어요',
    );

    // 원장님 알림은 응답을 보낸 뒤에 저장된다
    await expect
      .poll(() =>
        withDb(async (sql) =>
          (
            await sql<{ title: string }[]>`
              select payload->>'title' as title from notifications
              where user_id = ${owner.userId} and event = 'fee_grade.changed' order by created_at`
          ).map((row) => row.title),
        ),
      )
      .toEqual(['우수 혜택을 받게 됐어요', '우수 혜택이 끝났어요']);

    await page.goto('/admin/logs');
    await expect(page.getByRole('table').getByText('수수료 등급 바꿈').first()).toBeVisible();
  } finally {
    await startAsStandard();
    await withDb(
      (sql) => sql`
        delete from notifications where user_id = ${owner.userId} and event = 'fee_grade.changed'`,
    );
  }
});
