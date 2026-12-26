import { expect, type Locator, type Page, test } from './support/zz-dialog-measure';

import { withDb } from './support/seed';

// 고객 광고 칸(A-110, 연결 27 #751, AD-07·AD-08의 화면 쪽).
// 지금 보일 광고를 고르는 규칙·보인 수·누른 수·배너 돌리기는 src/server/ads와 src/components/ui의 테스트가 보고,
// 여기서는 손님 화면의 정한 자리에 칸이 있는지 본다: 홈 배너(PC 오른쪽 칸 맨 위, 폰 바로가기 아래), 매물 목록 사이 카드(6개마다).
// 광고는 운영자 화면(A-110 ②) 대신 DB에 바로 넣고 테스트가 끝나면 지운다. 순서 값을 0보다 작게 넣어 다른 광고가 있어도 맨 앞에 온다.
// 그림 파일은 올리지 않는다(그림이 비어도 칸·글자·주소는 그려진다)
const ADMIN_EMAIL = 'admin-a@seed.test';
const AREA = '안산시 단원구';

type AdSeed = {
  placement: 'home_banner' | 'list_card';
  title: string;
  description: string | null;
  sortOrder: number;
};

/** 지금부터 하루 동안 보일 고객 광고를 넣고 번호를 돌려준다. 등록한 운영자는 시드 운영자 A */
async function insertAds(list: AdSeed[]): Promise<string[]> {
  return withDb(async (sql) => {
    const [admin] = await sql<{ id: string }[]>`
      select p.id from profiles p join auth.users u on u.id = p.id where u.email = ${ADMIN_EMAIL}`;
    const ids: string[] = [];
    for (const ad of list) {
      const [row] = await sql<{ id: string }[]>`
        insert into ads (audience, placement, image_path, title, description, link_url,
          starts_at, ends_at, sort_order, created_by)
        values ('customer', ${ad.placement}, ${`e2e/${ad.placement}.png`}, ${ad.title}, ${ad.description},
          'https://example.com/toori-e2e-ad', now() - interval '1 minute', now() + interval '1 day',
          ${ad.sortOrder}, ${admin.id})
        returning id`;
      ids.push(row.id);
    }
    return ids;
  });
}

/** 넣은 광고를 지운다. 날짜별 보인 수·누른 수 줄이 광고를 가리켜서 그 줄을 먼저 지운다 */
async function deleteAds(ids: string[]): Promise<void> {
  await withDb(async (sql) => {
    await sql`delete from ad_daily_stats where ad_id in ${sql(ids)}`;
    await sql`delete from ads where id in ${sql(ids)}`;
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

/** 로그인 없이 둘러보기로 들어와 동네를 고르기 전 첫 화면까지. [동네 고르기]가 보이면 첫 화면이 다 그려진 것이다 */
async function openFirstHome(page: Page): Promise<Locator> {
  await page.goto('/');
  await page.getByRole('link', { name: '로그인 없이 둘러보기' }).click();
  const pickButton = page.getByRole('button', { name: '동네 고르기' });
  await expect(pickButton).toBeVisible();
  return pickButton;
}

/** 첫 화면에서 동네를 고른다. 검색 칸은 동네가 정해진 홈에만 있어서, 보이면 동네가 저장된 것이다 */
async function pickArea(page: Page, pickButton: Locator): Promise<void> {
  await pickButton.click();
  await page
    .getByRole('region', { name: '지금 영업하는 동네' })
    .getByRole('button', { name: AREA })
    .click();
  await expect(
    page.getByRole('searchbox', { name: '샵·메뉴·디자이너 이름으로 매물 찾기' }),
  ).toBeVisible();
}

/** 동네를 고른 뒤 그 주소의 매물 목록. 목록 사이 카드는 제목으로 찾는다(같은 광고가 12번째 뒤에도 나올 수 있어 첫 카드) */
async function openList(page: Page, path: string, title: string): Promise<Locator> {
  await pickArea(page, await openFirstHome(page));
  await page.goto(path);
  const card = page
    .getByRole('region', { name: '매물 목록' })
    .getByRole('link', { name: title })
    .first();
  await expect(card).toBeVisible();
  return card;
}

/** 카드가 든 줄(li)이 바깥 목록에서 몇 번째 줄인지(0부터) */
function rowIndex(card: Locator): Promise<number> {
  return card.evaluate((element) => {
    const row = element.closest('li');
    return row?.parentElement ? Array.from(row.parentElement.children).indexOf(row) : -1;
  });
}

/** 샵 묶음 목록에서 카드 앞 묶음마다의 매물 수. 접힌 매물은 [매물 N개 더 보기]의 N을 더한다 */
function groupSizesBefore(card: Locator): Promise<number[]> {
  return card.evaluate((element) => {
    const row = element.closest('li');
    const rows = row?.parentElement ? Array.from(row.parentElement.children) : [];
    return rows.slice(0, row ? rows.indexOf(row) : 0).map((group) => {
      const shown = group.querySelectorAll('section > ul > li').length;
      const folded = group
        .querySelector('section > button[aria-expanded="false"]')
        ?.textContent?.match(/(\d+)개 더 보기/);
      return shown + (folded ? Number(folded[1]) : 0);
    });
  });
}

/** 홈 배너 광고 둘(테스트마다 이름이 다르다) */
function bannerAds(): AdSeed[] {
  const stamp = Date.now();
  return [
    {
      placement: 'home_banner',
      title: `E2E 홈 배너 첫째 ${stamp}`,
      description: null,
      sortOrder: -2,
    },
    {
      placement: 'home_banner',
      title: `E2E 홈 배너 둘째 ${stamp}`,
      description: null,
      sortOrder: -1,
    },
  ];
}

/** 목록 사이 카드 광고 하나(설명 있음) */
function listAd(): AdSeed {
  return {
    placement: 'list_card',
    title: `E2E 목록 카드 ${Date.now()}`,
    description: '새 할인 소식을 먼저 받아 보세요',
    sortOrder: -1,
  };
}

const banner = (page: Page) => page.getByRole('region', { name: '광고', exact: true });

test('동네를 고르기 전 첫 화면에는 홈 배너가 없고, 동네를 고르면 PC는 오른쪽 칸 맨 위, 폰은 바로가기 바로 아래에 하나만 보인다', async ({
  page,
  isMobile,
}) => {
  const ids = await insertAds(bannerAds());
  try {
    const pickButton = await openFirstHome(page);
    await expect(banner(page)).toHaveCount(0);

    // 화면 크기에 맞는 자리 하나에만 보인다(다른 자리는 숨어 있어 역할로 찾히지 않는다)
    await pickArea(page, pickButton);
    await expect(banner(page)).toHaveCount(1);
    const side = page.getByRole('complementary', { name: '지도·관심 동네·팔로우한 샵' });
    if (isMobile) {
      // 폰은 오른쪽 칸이 없고, 배너는 바로가기 바로 아래
      await expect(side).toBeHidden();
      const tiles = await page
        .getByRole('navigation', { name: '바로가기', exact: true })
        .boundingBox();
      const box = await banner(page).boundingBox();
      expect(box!.y).toBeGreaterThanOrEqual(tiles!.y + tiles!.height);
    } else {
      // PC는 오른쪽 칸 맨 위(지도 상자보다 먼저)
      await expect(side.locator(':scope > :first-child')).toHaveAttribute('aria-label', '광고');
    }
  } finally {
    await deleteAds(ids);
  }
});

test('홈 배너에는 그 자리 광고가 모두 들어가 돌아가며 보이고, 광고마다 누른 수를 세는 주소로 새 창에서 열린다', async ({
  page,
}) => {
  const ids = await insertAds(bannerAds());
  try {
    await pickArea(page, await openFirstHome(page));
    // 광고가 여럿이라 돌아가며 보이고 몇 번째인지 보인다(#751 12/6). 왼쪽 위 '광고' 표시.
    // 시드 광고(#824)도 같은 자리에 있어서 전체 개수는 2보다 클 수 있다. 넣은 두 광고가 모두 들어 있는지는 아래에서 본다
    await expect(banner(page).getByText(/^[1-9]\d* \/ ([2-9]|[1-9]\d+)$/)).toBeVisible();
    await expect(banner(page).getByText('광고', { exact: true })).toBeVisible();
    for (const id of ids) {
      const link = banner(page).locator(`a[href="/api/ads/${id}/click"]`);
      await expect(link).toHaveAttribute('target', '_blank');
      await expect(link).toHaveAttribute('rel', /\bsponsored\b/);
    }
  } finally {
    await deleteAds(ids);
  }
});

test('매물 목록 할인율순에서는 6번째 매물 바로 뒤에 광고 카드가 있고, 카드에는 제목 옆 광고 표시·설명·자세히 보기가 있다', async ({
  page,
}) => {
  const ad = listAd();
  const [adId] = await insertAds([ad]);
  try {
    const card = await openList(page, '/home/list?sort=discount', ad.title);
    // 한 줄씩 보는 목록: 0부터 세어 6번째 줄, 곧 6번째 매물 바로 뒤
    expect(await rowIndex(card)).toBe(6);
    await expect(card.getByText('광고', { exact: true })).toBeVisible();
    await expect(card).toContainText(ad.description!);
    await expect(card).toContainText('자세히 보기');
    // 누르면 누른 수를 세는 우리 주소로 새 창
    await expect(card).toHaveAttribute('href', `/api/ads/${adId}/click`);
    await expect(card).toHaveAttribute('target', '_blank');
    await expect(card).toHaveAttribute('rel', /\bsponsored\b/);
  } finally {
    await deleteAds([adId]);
  }
});

test('목록 광고 카드가 화면에 보이면 보인 수를 한 번 센다', async ({ page }) => {
  const ad = listAd();
  const [adId] = await insertAds([ad]);
  try {
    const card = await openList(page, '/home/list?sort=discount', ad.title);
    // 절반 이상 보이면 세고, 1초 모아 보낸다
    await card.scrollIntoViewIfNeeded();
    await expect.poll(() => impressionsOf(adId), { timeout: 10_000 }).toBe(1);
  } finally {
    await deleteAds([adId]);
  }
});

test('가까운순 샵 묶음 목록에서는 앞 묶음들의 매물 수를 더해 6개 이상이 된 묶음 바로 뒤에 광고 카드가 있다', async ({
  page,
}) => {
  const ad = listAd();
  const [adId] = await insertAds([ad]);
  try {
    // 가까운순(기본)은 샵 묶음 목록이다. 접힌 매물도 센다
    const card = await openList(page, '/home/list', ad.title);
    const sizes = await groupSizesBefore(card);
    const total = sizes.reduce((sum, size) => sum + size, 0);
    expect(total, `앞 묶음 매물 수 ${sizes.join(', ')}`).toBeGreaterThanOrEqual(6);
    expect(total - (sizes.at(-1) ?? 0), `앞 묶음 매물 수 ${sizes.join(', ')}`).toBeLessThan(6);
  } finally {
    await deleteAds([adId]);
  }
});
