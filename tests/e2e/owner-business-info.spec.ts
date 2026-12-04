import { expect, type Page, test } from '@playwright/test';
import type postgres from 'postgres';

import { signInAs, withDb } from './support/seed';

// 매장 설정 > 사업자 정보(#23 원장님 E2E 10번 흐름, S-101·S-102, #23 D3·D19).
// 같은 화면이 입점 상태에 따라 다르게 동작한다: 승인 뒤에는 읽기 전용(D19), 반려면 고쳐서 다시 신청(반려 → 승인 대기, #50).
// 시드 원장님 A는 승인된 샵이라, 반려 흐름은 테스트 안에서만 샵을 잠깐 반려로 바꿔서 본다.
// 뒤에 도는 원장님 테스트는 승인된 샵이 있어야 해서, 테스트마다 시작 전 값(상태·사유·심사·신청 시각·상호)을 기억했다가 끝나면 그대로 되돌린다
const OWNER = 'owner-a';
const OWNER_EMAIL = 'owner-a@seed.test';
const REJECTION_REASON = '사업자등록증 사진의 글자가 흐려요(E2E 시험 사유)';
const NEW_BUSINESS_NAME = '투리 시험 미용실';

// 원장님 화면의 폰 배치는 사이클 5단계에서 만들어서, 그 전까지 PC에서만 본다(#592 3차 폰 크기 실행에서 건너뛴다)
test.skip(
  ({ isMobile }) => isMobile,
  '원장님 화면의 폰 배치는 사이클 5단계에서 만들어서, 그 전까지 PC에서만 본다',
);

type ShopReview = {
  status: string;
  rejectionReason: string | null;
  reviewedAt: Date | null;
  reviewedBy: string | null;
  appliedAt: Date | null;
  businessName: string;
};

// 테스트 전 값. 폰 크기 실행처럼 테스트를 건너뛰면 beforeEach가 돌지 않아 비어 있다(그때는 되돌릴 것도 없다)
let before: ShopReview | undefined;

test.beforeEach(async () => {
  before = await shopReview();
  expect(before.status, '시드 원장님 A 샵은 승인된 샵이다').toBe('approved');
});

test.afterEach(async () => {
  if (!before) return;
  await restoreShopReview(before);
  before = undefined;
});

test('입점 승인 뒤에는 사업자 정보가 읽기 전용이고, 변경은 카카오톡 채널로 문의하라고 안내한다', async ({
  page,
  context,
  baseURL,
}) => {
  // 매장 설정 → 사업자 정보
  await signInAs(context, OWNER, baseURL!);
  await page.goto('/owner/settings');
  await page.getByRole('link', { name: /^사업자 정보/ }).click();
  await expect(page).toHaveURL(/\/owner\/settings\/business$/);

  // 안내 문구와 저장된 값(사업자등록번호는 000-00-00000 모양)이 글자로만 보인다
  await expect(
    page.getByText(
      '입점 승인 뒤에는 사업자 정보를 고칠 수 없어요. 변경은 투리 카카오톡 채널로 문의해 주세요.',
    ),
  ).toBeVisible();
  const info = await businessInfo();
  for (const [label, value] of [
    ['상호', info.businessName],
    ['대표자명', info.representativeName],
    ['사업자등록번호', formatBusinessNumber(info.businessRegistrationNumber)],
    ['개업일자', info.openedOn],
  ]) {
    await expect(readOnlyValue(page, label), label).toHaveText(value);
  }

  // 고칠 칸과 [저장]이 없다. 등록증은 [등록증 보기]로만 본다(누르면 새 탭이 열려서 누르지 않는다)
  for (const label of ['상호', '대표자명', '사업자등록번호', '개업일자']) {
    await expect(page.getByLabel(label, { exact: true }), `${label} 입력 칸`).toHaveCount(0);
  }
  await expect(page.getByRole('button', { name: '저장', exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: /등록증 보기/ })).toBeVisible();
});

test('입점 신청이 반려되면 사유를 보여 주고, 고쳐서 다시 신청하면 승인 대기로 돌아간다', async ({
  page,
  context,
  baseURL,
}) => {
  // 1. 원장님 A 샵을 반려로 바꾼다(운영자 반려와 같은 칸: 상태·사유·심사 시각)
  await rejectShop(REJECTION_REASON);

  // 2. 사업자 정보: 반려 안내와 사유, 입력 칸이 열려 있다
  await signInAs(context, OWNER, baseURL!);
  await page.goto('/owner/settings/business');
  const notice = page.getByRole('alert').filter({ hasText: '입점 신청이 반려됐어요' });
  await expect(notice).toBeVisible();
  await expect(notice).toContainText(`사유: ${REJECTION_REASON}`);
  const name = page.getByLabel('상호', { exact: true });
  await expect(name).toHaveValue(before!.businessName);

  // 3. 상호를 고치고 [고쳐서 다시 신청하기] → 다시 신청 문구
  await name.fill(NEW_BUSINESS_NAME);
  await page.getByRole('button', { name: '고쳐서 다시 신청하기', exact: true }).click();
  await expect(page.getByText('다시 신청했어요. 운영팀이 다시 확인해요')).toBeVisible();

  // 4. DB: 승인 대기로 돌아가고 지난 반려 사유·심사 시각은 지워지며, 고친 상호가 저장된다(resubmitShop)
  expect(await shopReview()).toMatchObject({
    status: 'pending',
    rejectionReason: null,
    reviewedAt: null,
    businessName: NEW_BUSINESS_NAME,
  });

  // 5. 새로 열면 반려 안내는 없고, 승인 대기라 [저장]으로 고칠 수 있다
  await page.reload();
  await expect(name).toHaveValue(NEW_BUSINESS_NAME);
  await expect(page.getByText('입점 신청이 반려됐어요')).toHaveCount(0);
  await expect(page.getByRole('button', { name: '저장', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: '고쳐서 다시 신청하기' })).toHaveCount(0);
});

/** 읽기 전용 표에서 그 항목의 값 칸 */
function readOnlyValue(page: Page, label: string) {
  return page
    .locator('dt', { hasText: new RegExp(`^${label}$`) })
    .locator('xpath=following-sibling::dd[1]');
}

/** 화면의 사업자등록번호 모양(src/lib/business-number.ts formatBusinessNumber와 같다) */
function formatBusinessNumber(digits: string) {
  return `${digits.slice(0, 3)}-${digits.slice(3, 5)}-${digits.slice(5)}`;
}

/** 원장님 A 샵 id(조각) */
function ownerShopId(sql: postgres.Sql) {
  return sql`
    select s.id from shops s
    join owners o on o.id = s.owner_id
    join auth.users u on u.id = o.user_id
    where u.email = ${OWNER_EMAIL}`;
}

/** 원장님 A 샵의 사업자 정보(개업일은 화면과 같은 YYYY-MM-DD 글자로) */
async function businessInfo() {
  const [row] = await withDb(
    (sql) => sql<
      {
        businessName: string;
        representativeName: string;
        businessRegistrationNumber: string;
        openedOn: string;
      }[]
    >`
      select business_name as "businessName", representative_name as "representativeName",
        business_registration_number as "businessRegistrationNumber", opened_on::text as "openedOn"
      from shops where id = (${ownerShopId(sql)})`,
  );
  return row;
}

/** 원장님 A 샵의 입점 상태와 상호 */
async function shopReview(): Promise<ShopReview> {
  const [row] = await withDb(
    (sql) => sql<ShopReview[]>`
      select status, rejection_reason as "rejectionReason", reviewed_at as "reviewedAt",
        reviewed_by as "reviewedBy", applied_at as "appliedAt", business_name as "businessName"
      from shops where id = (${ownerShopId(sql)})`,
  );
  return row;
}

/** 원장님 A 샵을 반려로 바꾼다 */
async function rejectShop(reason: string) {
  await withDb(
    (sql) => sql`
      update shops set status = 'rejected', rejection_reason = ${reason}, reviewed_at = now()
      where id = (${ownerShopId(sql)})`,
  );
}

/** 원장님 A 샵의 입점 상태·사유·심사·신청 시각·상호를 테스트 전 값으로 되돌린다 */
async function restoreShopReview(review: ShopReview) {
  await withDb(
    (sql) => sql`
      update shops set status = ${review.status}, rejection_reason = ${review.rejectionReason},
        reviewed_at = ${review.reviewedAt}, reviewed_by = ${review.reviewedBy},
        applied_at = ${review.appliedAt}, business_name = ${review.businessName}
      where id = (${ownerShopId(sql)})`,
  );
}
