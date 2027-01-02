import { type BrowserContext, expect, type Page, test } from '@playwright/test';

import { DOC_WAITING_APPROVE_TEXT } from '@/app/admin/shops/doc-wait-format';

import { ownerShopId, signInAs, withDb } from './support/seed';

// 운영자 입점 심사(A-101, A-115, #1023 65번)를 눌러 본다.
//   - 등록증이 '가리기 대기'가 되면 승인을 막고 이유를 보여 준다(AIREVIEW-12)
//   - 반려한 신청을 고쳐 다시 보내면 승인 대기 목록에 다시 나온다(AIREVIEW-07)
//   - AI 심사가 도는 동안 운영자가 정하면 AI가 그 결과를 바꾸지 않는다(AIREVIEW-03)
// 서버가 무엇을 막는지는 review-store.test.ts와 ai-review-store.db.test.ts가 본다. 여기서는 화면이 이어지는지만 본다.
// 반려된 시드 샵 C를 쓰고, 끝나면 처음 값으로 되돌린다. 운영자 작업 기록은 지울 수 없어서(#372) 뒤에 찍는 매뉴얼 사진에
// 반려 한 줄이 보인다. 그래서 반려는 한 번만 하고 사유는 실제처럼 적는다
const OWNER = 'owner-c';
const OWNER_EMAIL = 'owner-c@seed.test';
const REASON = '사업자등록증 사진이 흐려서 확인하기 어려워요. 다시 올려 주세요.';

// 운영자 화면은 PC만 만든다(11/26 nnoinn, #592 3차 폰 크기 실행에서 건너뛴다)
test.skip(({ isMobile }) => isMobile, '운영자 화면은 PC만 만든다');

type SeedShop = {
  id: string;
  name: string;
  status: string;
  rejectionReason: string | null;
  businessName: string;
  /** 시각은 DB 글자 그대로 되돌린다. JS 날짜는 밀리초까지라 심사 기록의 신청 시각과 달라진다 */
  appliedAt: string;
  reviewedAt: string | null;
};

const seedShop = async () => {
  const [row] = await withDb(
    (sql) => sql<SeedShop[]>`
      select id, name, status, rejection_reason as "rejectionReason", business_name as "businessName",
        applied_at::text as "appliedAt", reviewed_at::text as "reviewedAt"
      from shops where id = (${ownerShopId(sql, OWNER_EMAIL)})`,
  );
  return row;
};

// 테스트 전 값. 폰 크기 실행처럼 건너뛰면 비어 있다
let before: SeedShop | undefined;

test.beforeEach(async () => {
  before = await seedShop();
  expect(before.status, '시드 샵 C는 반려된 샵이다').toBe('rejected');
});

test.afterEach(async () => {
  if (!before) return;
  const shop = before;
  before = undefined;
  await withDb(async (sql) => {
    await sql`
      update shops set status = ${shop.status}, rejection_reason = ${shop.rejectionReason},
        business_name = ${shop.businessName}, applied_at = ${shop.appliedAt}::timestamptz,
        reviewed_at = ${shop.reviewedAt}::timestamptz, reviewed_by = null
      where id = ${shop.id}`;
    await sql`delete from business_doc_waits where shop_id = ${shop.id}`;
    await sql`
      delete from shop_reviews where shop_id = ${shop.id} and applied_at <> ${shop.appliedAt}::timestamptz`;
    await sql`
      delete from notifications
      where event in ('shop.approved', 'shop.rejected') and dedupe_key like ${`%${shop.id}%`}`;
  });
});

/** 다시 신청해서 승인을 기다리는 샵으로 만든다 */
const makePending = () =>
  withDb(
    (sql) => sql`
      update shops set status = 'pending', rejection_reason = null, reviewed_at = null, applied_at = now()
      where id = ${before!.id}`,
  );

const main = (page: Page) => page.getByRole('main');
const approveButton = (page: Page) => main(page).getByRole('button', { name: '승인', exact: true });
const rejectButton = (page: Page) => main(page).getByRole('button', { name: '반려', exact: true });

/** 시드 운영자로 샵 C의 심사 화면을 연다 */
async function openReview(page: Page, context: BrowserContext, baseURL: string) {
  await signInAs(context, 'admin-a', baseURL);
  await page.goto(`/admin/shops/${before!.id}`);
  await expect(approveButton(page)).toBeEnabled();
}

/** [승인] → 확인 창의 [승인하기] */
async function approve(page: Page) {
  await approveButton(page).click();
  await page.getByRole('dialog').getByRole('button', { name: '승인하기', exact: true }).click();
}

test("심사 화면을 연 뒤 등록증이 '가리기 대기'가 되면 승인을 막고, 새로 열면 [승인]이 잠기고 이유가 보인다", async ({
  page,
  context,
  baseURL,
}) => {
  await makePending();
  await openReview(page, context, baseURL!);
  await withDb(
    (sql) => sql`
      insert into business_doc_waits (shop_id, path, reason, uploaded_at, next_try_at)
      select id, business_doc_path, 'ai_unavailable', now(), now() + interval '1 hour'
      from shops where id = ${before!.id}`,
  );

  // 1. 열어 둔 화면의 [승인]은 아직 열려 있지만 서버가 막는다
  await approve(page);
  await expect(page.getByRole('dialog').getByRole('alert')).toHaveText(
    '새 등록증을 확인하고 있어요. 확인이 끝나면 승인할 수 있어요',
  );
  expect((await seedShop()).status).toBe('pending');

  // 2. 새로 열면 [승인]이 잠겨 있고 이유가 보인다
  await page.reload();
  await expect(main(page).getByText(DOC_WAITING_APPROVE_TEXT)).toBeVisible();
  await expect(approveButton(page)).toBeDisabled();
  // 등록증을 보지 못했어도 반려는 할 수 있다
  await expect(rejectButton(page)).toBeEnabled();
});

test('반려한 신청을 원장님이 고쳐 다시 보내면 승인 대기 목록에 다시 나오고, AI 심사가 도는 동안 운영자가 반려하면 AI가 그 결과를 바꾸지 않는다', async ({
  page,
  context,
  baseURL,
  browser,
}) => {
  await signInAs(context, 'admin-a', baseURL!);
  const inList = main(page).getByRole('link', { name: `${before!.name} 심사 화면` });
  await page.goto('/admin/shops');
  await expect(main(page).getByRole('navigation', { name: '입점 상태' })).toBeVisible();
  await expect(inList).toHaveCount(0);

  await withDb((sql) =>
    sql.begin(async (tx) => {
      // AI 심사는 결과를 남기기 전에 이 표를 본다(holdReviewedDoc). 표를 잠가 두면 이 트랜잭션이 끝날 때까지 심사가 끝나지 않는다.
      // 읽기는 막지 않아서 운영자·원장님 화면은 그대로 열린다
      await tx`lock table business_doc_waits in exclusive mode`;

      // 1. 원장님이 상호를 고쳐 다시 신청한다
      const ownerContext = await browser.newContext();
      try {
        await signInAs(ownerContext, OWNER, baseURL!);
        const ownerPage = await ownerContext.newPage();
        await ownerPage.goto(`${baseURL}/owner/settings/business`);
        await ownerPage.getByLabel('상호', { exact: true }).fill('투리 시험 네일');
        await ownerPage.getByRole('button', { name: '고쳐서 다시 신청하기', exact: true }).click();
        await expect(ownerPage.getByText('다시 신청했어요. 운영팀이 다시 확인해요')).toBeVisible();
      } finally {
        await ownerContext.close();
      }

      // 2. 승인 대기 목록에 다시 나온다. AI 심사는 아직 끝나지 않았다
      await page.goto('/admin/shops');
      await inList.click();
      await expect(
        main(page).getByText('이 신청은 AI가 확인하지 않았어요', { exact: false }),
      ).toBeVisible();
      expect(await currentAiIssues()).toEqual([]);

      // 3. 그사이 운영자가 반려한다
      await rejectButton(page).click();
      const dialog = page.getByRole('dialog');
      await dialog.getByLabel('반려 사유').fill(REASON);
      await dialog.getByRole('button', { name: '반려하기', exact: true }).click();
      // 창이 떠 있는 동안에는 뒤 화면의 버튼이 세어지지 않는다. 창이 닫힌 것(반려가 저장됨)부터 보고 표를 풀어 준다
      await expect(dialog).toHaveCount(0);
      await expect(rejectButton(page)).toHaveCount(0);
      expect((await seedShop()).status).toBe('rejected');
    }),
  );

  // 4. AI 심사가 뒤늦게 끝나면 기록만 남기고, 반려와 사유는 그대로다
  await expect.poll(currentAiIssues).toEqual([expect.arrayContaining(['reviewed_before_ai'])]);
  expect(await seedShop()).toMatchObject({ status: 'rejected', rejectionReason: REASON });
  await page.reload();
  // 사유는 '심사 기록'에도 보인다. 여기서는 지금 '반려 사유' 칸을 본다
  await expect(main(page).getByRole('definition').filter({ hasText: REASON })).toBeVisible();
  await expect(
    main(page).getByText('AI 확인이 끝나기 전에 운영자가 처리했거나 다시 신청했어요'),
  ).toBeVisible();
});

/** 샵 C의 지금 신청에 남은 AI 심사 기록마다 걸린 이유 코드. 아직 끝나지 않았으면 빈 배열 */
async function currentAiIssues() {
  const rows = await withDb(
    (sql) => sql<{ codes: string[] }[]>`
      select (select coalesce(array_agg(issue->>'code'), '{}') from jsonb_array_elements(r.issues) issue) as codes
      from shop_reviews r join shops s on s.id = r.shop_id and s.applied_at = r.applied_at
      where s.id = ${before!.id}`,
  );
  return rows.map((row) => row.codes);
}
