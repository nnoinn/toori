import { expect, type Page, test } from '@playwright/test';

import { ALREADY_RESUBMITTED_MESSAGE } from '@/app/owner/(console)/settings/business/save-status';
import { BUSINESS_DOC_PHOTO_TIP, REVIEW_RESULT_NOTICE } from '@/app/owner/business-fields';

import { openFileChooser } from './support/file-chooser';
import { LOST_REPLY, loseNextReply } from './support/lost-reply';
import { ownerShopId, signInAs, withDb } from './support/seed';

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
  // 다시 신청하면 AI 입점 심사가 그 신청의 기록을 남긴다(A-115 ②). 테스트 전 신청 시각이 아닌 기록은 이 테스트가 만든 것이다
  await deleteAiReviewsExcept(before.appliedAt);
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
  // 등록증 칸 아래 찍는 법 안내가 있고, 원장님 화면에는 AI가 본다는 말이 없다(12/15)
  await expect(page.getByText(BUSINESS_DOC_PHOTO_TIP, { exact: true })).toBeVisible();
  await expect(page.getByText(REVIEW_RESULT_NOTICE, { exact: true })).toBeVisible();
  await expect(page.getByText(/AI가/)).toHaveCount(0);
  await expect(notice).toContainText(`사유: ${REJECTION_REASON}`);
  // 업종·주소는 이 화면에 칸이 없어서 샵 정보로 가는 길을 알려 준다
  await expect(notice.getByRole('link', { name: '샵 정보', exact: true })).toHaveAttribute(
    'href',
    '/owner/settings/shop',
  );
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

  // 4-1. 다시 신청하면 가입 때처럼 AI 입점 심사를 응답 뒤에 한다(A-115 ②, AIREVIEW-07). 다시 신청한 샵은 늘 운영자 확인이고,
  //      E2E에는 AI 키가 없어서 'AI 확인 실패'가 걸린다(tests/e2e/setup/local-supabase.mjs BLANK_KEYS). 상태는 승인 대기 그대로다
  await expect
    .poll(async () => (await currentAiReviews()).map((row) => row.result))
    .toEqual(['needs_admin']);
  const [aiReview] = await currentAiReviews();
  expect(aiReview.issueCodes).toContain('ai_failed');
  expect((await shopReview()).status).toBe('pending');

  // 5. 새로 열면 반려 안내는 없고, 승인 대기라 [저장]으로 고칠 수 있다
  await page.reload();
  await expect(name).toHaveValue(NEW_BUSINESS_NAME);
  await expect(page.getByText('입점 신청이 반려됐어요')).toHaveCount(0);
  await expect(page.getByRole('button', { name: '저장', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: '고쳐서 다시 신청하기' })).toHaveCount(0);
});

test('다시 신청하다가 답을 받지 못하면 화면을 새로 읽어 승인 대기를 보여 주고, 등록증을 올리다 끊겨도 다시 올릴 수 있다', async ({
  page,
  context,
  baseURL,
}) => {
  await rejectShop(REJECTION_REASON);
  await signInAs(context, OWNER, baseURL!);
  await page.goto('/owner/settings/business');
  const resubmit = page.getByRole('button', { name: '고쳐서 다시 신청하기', exact: true });

  // 1. 연결이 끊긴 채 등록증을 고르면 그 칸에 안내하고, 올리는 중에서 멈추지 않는다
  // 버튼의 화면 읽기용 이름은 옆 제목(사업자등록증)이라 버튼 글자로 찾는다
  const upload = page.getByRole('button').filter({ hasText: '다시 올리기' });
  const chooser = await openFileChooser(page, upload);
  await context.setOffline(true);
  await chooser.setFiles({
    name: 'e2e.pdf',
    mimeType: 'application/pdf',
    buffer: Buffer.from('%PDF-1.4'),
  });
  await expect(
    page.getByText('결과를 받지 못했어요. 연결을 확인하고 다시 눌러 주세요'),
  ).toBeVisible();
  await expect(resubmit).toBeEnabled();
  await context.setOffline(false);

  // 2. 서버는 처리했는데 답만 끊긴 때: 반려 안내가 사라지고 승인 대기가 보인다. 다시 누르라는 안내는 남지 않는다
  await page.getByLabel('상호', { exact: true }).fill(NEW_BUSINESS_NAME);
  let lost = false;
  await page.route('**/owner/settings/business*', async (route) => {
    if (lost || route.request().method() !== 'POST') return route.fallback();
    lost = true;
    await route.fetch();
    await route.abort();
  });
  await resubmit.click();
  await expect(page.getByText('승인 대기 중이에요.')).toBeVisible();
  await expect(page.getByText('다시 신청했어요. 운영팀이 다시 확인해요')).toBeVisible();
  await expect(page.getByText('입점 신청이 반려됐어요')).toHaveCount(0);
  await expect(page.getByText('결과를 받지 못했어요')).toHaveCount(0);
  await expect(page.getByLabel('상호', { exact: true })).toHaveValue(NEW_BUSINESS_NAME);
  expect(await shopReview()).toMatchObject({
    status: 'pending',
    businessName: NEW_BUSINESS_NAME,
  });
});

test('승인 대기 중에 저장했는데 답만 끊기면 화면을 새로 읽어 저장했다고 알린다', async ({
  page,
  context,
  baseURL,
}) => {
  await waitForReview();
  await signInAs(context, OWNER, baseURL!);
  await page.goto('/owner/settings/business');
  const name = page.getByLabel('상호', { exact: true });
  await expect(name).toHaveValue(before!.businessName);

  await name.fill(NEW_BUSINESS_NAME);
  await loseNextReply(page, '/owner/settings/business');
  await page.getByRole('button', { name: '저장', exact: true }).click();
  await expect(page.getByText('저장했어요', { exact: true })).toBeVisible();
  await expect(page.getByText(LOST_REPLY)).toHaveCount(0);
  await expect(name).toHaveValue(NEW_BUSINESS_NAME);
  expect(await shopReview()).toMatchObject({ status: 'pending', businessName: NEW_BUSINESS_NAME });
});

test('이 창을 연 사이 다시 신청했거나 승인됐으면 저장하지 않고 지금 상태로 바꿔 보여 준다', async ({
  page,
  context,
  baseURL,
}) => {
  await rejectShop(REJECTION_REASON);
  await signInAs(context, OWNER, baseURL!);
  await page.goto('/owner/settings/business');
  const name = page.getByLabel('상호', { exact: true });
  await expect(name).toHaveValue(before!.businessName);

  // 1. 다른 창에서 먼저 다시 신청했다 → 반려 안내가 승인 대기로 바뀌고, 방금 고친 상호는 저장하지 않았다고 알린다
  await name.fill(NEW_BUSINESS_NAME);
  await waitForReview();
  await page.getByRole('button', { name: '고쳐서 다시 신청하기', exact: true }).click();
  await expect(page.getByText('승인 대기 중이에요.')).toBeVisible();
  await expect(page.getByText(ALREADY_RESUBMITTED_MESSAGE)).toBeVisible();
  await expect(page.getByText('입점 신청이 반려됐어요')).toHaveCount(0);
  await expect(name).toHaveValue(before!.businessName);

  // 2. 그사이 승인됐다 → 읽기 전용 화면으로 바뀐다
  await name.fill(NEW_BUSINESS_NAME);
  await restoreShopReview(before!);
  await page.getByRole('button', { name: '저장', exact: true }).click();
  await expect(page.getByText('변경은 투리 카카오톡 채널로 문의해 주세요.')).toBeVisible();
  await expect(name).toHaveCount(0);
  await expect(readOnlyValue(page, '상호')).toHaveText(before!.businessName);
  expect(await shopReview()).toMatchObject({
    status: 'approved',
    businessName: before!.businessName,
  });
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
      from shops where id = (${ownerShopId(sql, OWNER_EMAIL)})`,
  );
  return row;
}

/** 원장님 A 샵의 입점 상태와 상호 */
async function shopReview(): Promise<ShopReview> {
  const [row] = await withDb(
    (sql) => sql<ShopReview[]>`
      select status, rejection_reason as "rejectionReason", reviewed_at as "reviewedAt",
        reviewed_by as "reviewedBy", applied_at as "appliedAt", business_name as "businessName"
      from shops where id = (${ownerShopId(sql, OWNER_EMAIL)})`,
  );
  return row;
}

/**
 * 원장님 A 샵의 지금 신청(shops.applied_at)에 남은 AI 입점 심사 기록(결과와 걸린 이유 코드).
 * 신청 시각은 DB 안에서 비교한다(JS 날짜는 밀리초까지라 DB의 마이크로초와 맞지 않는다)
 */
async function currentAiReviews() {
  return withDb(
    (sql) => sql<{ result: string; issueCodes: string[] }[]>`
      select r.result,
        (select coalesce(array_agg(issue->>'code'), '{}') from jsonb_array_elements(r.issues) issue)
          as "issueCodes"
      from shop_reviews r join shops s on s.id = r.shop_id and s.applied_at = r.applied_at
      where s.id = (${ownerShopId(sql, OWNER_EMAIL)})`,
  );
}

/** 원장님 A 샵의 AI 입점 심사 기록 중 테스트 전 신청 시각이 아닌 것(이 테스트가 다시 신청해서 생긴 것)을 지운다 */
async function deleteAiReviewsExcept(appliedAt: Date | null) {
  await withDb(
    (sql) => sql`
      delete from shop_reviews
      where shop_id = (${ownerShopId(sql, OWNER_EMAIL)})
        and date_trunc('milliseconds', applied_at) is distinct from ${appliedAt}`,
  );
}

/** 원장님 A 샵을 반려로 바꾼다 */
async function rejectShop(reason: string) {
  await withDb(
    (sql) => sql`
      update shops set status = 'rejected', rejection_reason = ${reason}, reviewed_at = now()
      where id = (${ownerShopId(sql, OWNER_EMAIL)})`,
  );
}

/** 원장님 A 샵을 승인 대기로 바꾼다 */
async function waitForReview() {
  await withDb(
    (sql) => sql`
      update shops set status = 'pending', rejection_reason = null, reviewed_at = null, reviewed_by = null
      where id = (${ownerShopId(sql, OWNER_EMAIL)})`,
  );
}

/** 원장님 A 샵의 입점 상태·사유·심사·신청 시각·상호를 테스트 전 값으로 되돌린다 */
async function restoreShopReview(review: ShopReview) {
  await withDb(
    (sql) => sql`
      update shops set status = ${review.status}, rejection_reason = ${review.rejectionReason},
        reviewed_at = ${review.reviewedAt}, reviewed_by = ${review.reviewedBy},
        applied_at = ${review.appliedAt}, business_name = ${review.businessName}
      where id = (${ownerShopId(sql, OWNER_EMAIL)})`,
  );
}
