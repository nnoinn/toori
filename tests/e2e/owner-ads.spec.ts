import { expect, type Locator, type Page, test } from './support/zz-dialog-measure';

import { signInAs, withDb } from './support/seed';

// 원장님 광고 칸(A-110, AD-13의 화면 쪽, #722).
// 지금 보일 광고를 고르는 규칙·보인 수·누른 수·배너 돌리기는 src/server/ads와 src/components/ui의 테스트가 보고,
// 여기서는 원장님 화면의 정한 자리에 칸이 있는지 본다: 대시보드 맨 아래 배너, 통계·정산 내역 화면 맨 아래 '사장님 혜택'.
// 자리마다 그 자리 광고만 보이고, 대시보드 배너가 화면에 보이면 보인 수가 하나 오른다.
// 광고는 운영자 화면(A-110 ②) 대신 DB에 바로 넣고 테스트가 끝나면 지운다. 순서 값을 0보다 작게 넣어 다른 광고가 있어도 맨 앞에 온다.
// 다른 광고가 있으면 배너가 돌아가며 보여서 내 광고가 가려질 수 있으므로 '동작 줄이기'를 켜 저절로 넘기지 않게 한다.
// 그림 파일은 올리지 않는다(그림이 비어도 칸·대체 글자·주소는 그려진다)
const OWNER = 'owner-a';
const ADMIN_EMAIL = 'admin-a@seed.test';

// 원장님 화면의 폰 배치는 사이클 5단계에서 만들어서, 그 전까지 PC에서만 본다(#592 3차 폰 크기 실행에서 건너뛴다)
test.skip(
  ({ isMobile }) => isMobile,
  '원장님 화면의 폰 배치는 사이클 5단계에서 만들어서, 그 전까지 PC에서만 본다',
);

type OwnerAd = { id: string; title: string };
let ads: { dashboard: OwnerAd; benefit: OwnerAd } | null = null;

/** 지금부터 하루 동안 보일 원장님 광고를 자리마다 하나씩 넣는다. 등록한 운영자는 시드 운영자 A */
async function insertOwnerAds(): Promise<{ dashboard: OwnerAd; benefit: OwnerAd }> {
  const stamp = Date.now();
  return withDb(async (sql) => {
    const [admin] = await sql<{ id: string }[]>`
      select p.id from profiles p join auth.users u on u.id = p.id where u.email = ${ADMIN_EMAIL}`;
    const insert = async (placement: 'dashboard_banner' | 'owner_benefit', title: string) => {
      const [row] = await sql<{ id: string }[]>`
        insert into ads (audience, placement, image_path, title, description, link_url,
          starts_at, ends_at, sort_order, created_by)
        values ('owner', ${placement}, ${`e2e/${placement}.png`}, ${title}, null,
          'https://example.com/toori-e2e-owner-ad', now() - interval '1 minute', now() + interval '1 day',
          -1000, ${admin.id})
        returning id`;
      return { id: row.id, title };
    };
    return {
      dashboard: await insert('dashboard_banner', `E2E 대시보드 광고 ${stamp}`),
      benefit: await insert('owner_benefit', `E2E 사장님 혜택 광고 ${stamp}`),
    };
  });
}

/** 그 광고의 보인 수(날짜 줄을 모두 더한 값) */
async function impressionsOf(adId: string): Promise<number> {
  return withDb(async (sql) => {
    const [row] = await sql<{ count: number }[]>`
      select coalesce(sum(impressions), 0)::int as count from ad_daily_stats where ad_id = ${adId}`;
    return row.count;
  });
}

/** 그 광고로 가는 링크. 누른 수를 세는 주소를 거친다 */
function adLink(scope: Page | Locator, ad: OwnerAd): Locator {
  return scope.getByRole('link', { name: ad.title });
}

/** a가 문서에서 b보다 뒤에 있으면 true */
async function isAfter(a: Locator, b: Locator): Promise<boolean> {
  const other = await b.elementHandle();
  return a.evaluate(
    (node, before) =>
      Boolean(before && before.compareDocumentPosition(node) & Node.DOCUMENT_POSITION_FOLLOWING),
    other,
  );
}

/** 칸이 화면 본문(main)의 맨 마지막 요소면 true */
function isLastInMain(section: Locator): Promise<boolean> {
  return section.evaluate(
    (node) =>
      node.parentElement?.tagName === 'MAIN' && node.parentElement.lastElementChild === node,
  );
}

test.beforeEach(async ({ page }) => {
  ads = await insertOwnerAds();
  await page.emulateMedia({ reducedMotion: 'reduce' });
});

// 날짜별 보인 수·누른 수 줄이 광고를 가리켜서 그 줄을 먼저 지운다
test.afterEach(async () => {
  const inserted = ads;
  ads = null;
  if (!inserted) return;
  const ids = [inserted.dashboard.id, inserted.benefit.id];
  await withDb(async (sql) => {
    await sql`delete from ad_daily_stats where ad_id in ${sql(ids)}`;
    await sql`delete from ads where id in ${sql(ids)}`;
  });
});

test('대시보드 맨 아래에 대시보드 배너 광고가 보이고 보인 수가 오르며, 통계·정산 내역 맨 아래에는 사장님 혜택 광고가 보인다', async ({
  page,
  context,
  baseURL,
}) => {
  const { dashboard, benefit } = ads!;
  await signInAs(context, OWNER, baseURL!);

  // 1. 대시보드: 매물 목록 뒤(맨 아래)에 '광고' 배너. 누르면 누른 수를 세는 주소를 거쳐 새 창으로 연다
  await page.goto('/owner');
  const tabs = page.getByRole('tablist', { name: '날짜' });
  await expect(tabs).toBeVisible();
  const banner = page.getByRole('region', { name: '광고', exact: true });
  const link = adLink(banner, dashboard);
  await expect(link).toHaveAttribute('href', `/api/ads/${dashboard.id}/click`);
  await expect(link).toHaveAttribute('target', '_blank');
  await expect(banner.getByText('광고', { exact: true })).toBeVisible();
  expect(await isAfter(banner, tabs), '배너는 날짜 탭·매물 목록 뒤에 있다').toBe(true);
  // 사장님 혜택 광고는 대시보드에 나오지 않는다
  await expect(adLink(page, benefit)).toHaveCount(0);
  await expect(page.getByRole('heading', { name: '사장님 혜택' })).toHaveCount(0);

  // 배너가 화면에 보이면 보인 수가 하나 오른다(1초 동안 모아 보낸다)
  await banner.scrollIntoViewIfNeeded();
  await expect.poll(() => impressionsOf(dashboard.id), { timeout: 15_000 }).toBe(1);

  // 2. 통계·정산 내역: 맨 아래 '사장님 혜택' 칸에 사장님 혜택 광고만
  for (const path of ['/owner/stats', '/owner/settlements']) {
    await page.goto(path);
    const section = page.getByRole('region', { name: '사장님 혜택' });
    await expect(section.getByRole('heading', { name: '사장님 혜택' })).toBeVisible();
    await expect(adLink(section, benefit)).toHaveAttribute('href', `/api/ads/${benefit.id}/click`);
    await expect(adLink(page, dashboard)).toHaveCount(0);
    expect(await isLastInMain(section), `${path}의 사장님 혜택은 화면 맨 아래에 있다`).toBe(true);
  }
});
