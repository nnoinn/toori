import { expect, type Locator, type Page, test } from '@playwright/test';

import { insertOwnSlots, ownerShopId, removeOwnSlots, signInAs, withDb } from './support/seed';

// 원장님 화면의 목록 줄은 창이 좁아도 글자가 잘리거나 겹치지 않는다(ERR-11, #1034 100번).
// 화면마다 좁은 창으로 열어 줄 안의 글자 자리를 잰다. 좁으면 '기준 금액' 칸은 숨고 펼친 곳에만 보인다
const OWNER = 'owner-a';
const OWNER_EMAIL = 'owner-a@seed.test';
const SCHEDULED_SLOT = 'E2E 좁은 창 게시예정';

/** 1280×800을 200%로 확대, 태블릿 세로, 가장 작은 노트북 */
const SIZES = [
  { width: 640, height: 400 },
  { width: 768, height: 1024 },
  { width: 1024, height: 768 },
];

// 원장님 화면의 폰 배치는 사이클 5단계에서 만들어서, 그 전까지 PC에서만 본다
test.skip(
  ({ isMobile }) => isMobile,
  '원장님 화면의 폰 배치는 사이클 5단계에서 만들어서, 그 전까지 PC에서만 본다',
);

test.beforeEach(() => removeOwnSlots([SCHEDULED_SLOT]));
test.afterEach(() => removeOwnSlots([SCHEDULED_SLOT]));

test('대시보드의 매물 줄과 처리 필요 줄은 창이 좁아도 글자가 겹치거나 잘리지 않는다', async ({
  page,
  context,
  baseURL,
}) => {
  const [slotId] = await insertOwnSlots(OWNER_EMAIL, [{ name: SCHEDULED_SLOT, hoursLeft: 60 }]);
  await withDb(
    (sql) => sql`
      update slots set status = 'scheduled', publish_at = start_at - interval '48 hours'
      where id = ${slotId}`,
  );
  await signInAs(context, OWNER, baseURL!);
  await page.goto('/owner');
  // [전체] 탭은 구역마다 7개까지만 보여서, 시드 매물이 앞에 많은 시간대에는 60시간 뒤 매물이 [더보기] 뒤로 간다
  await page.getByRole('tab', { name: /^예정 \d+$/ }).click();
  const row = page.getByRole('listitem').filter({ hasText: SCHEDULED_SLOT });
  await expect(row).toContainText('게시예정');
  await expect(row).toContainText(/\d원.* 게시/);
  await expectFits(page, row);

  // 맨 위 "처리 필요"의 줄(시드 예약 하나). 예약번호와 버튼 두 개가 같이 있다
  const toConfirm = page
    .getByRole('listitem')
    .filter({ has: page.getByRole('button', { name: '노쇼', exact: true }) });
  await expect(toConfirm).toContainText('예약번호');
  await expectFits(page, toConfirm);
});

test('정산 내역의 정산서와 거래 줄은 창이 좁아도 상태까지 보인다', async ({
  page,
  context,
  baseURL,
}) => {
  await signInAs(context, OWNER, baseURL!);
  const { from, to } = await seedPeriod();

  await page.goto(`/owner/settlements?from=${from}&to=${to}&payout=${to}`);
  const statements = page.getByRole('main').locator('a[aria-expanded]');
  await expect(statements).toHaveCount(2);
  await expect(statements.first()).toContainText('지급 준비 중');
  await expectFits(page, statements);
  // 펼친 정산서 안의 거래 줄은 폭이 더 좁다
  await expectFits(page, page.getByRole('main').locator('summary'));

  await page.goto(`/owner/settlements?view=items&from=${from}&to=${to}`);
  const items = page.getByRole('main').locator('summary');
  await expect(items.first()).toContainText('지급 준비 중');
  await expectFits(page, items);
});

/** 시드 정산 두 장의 지급일. 그 사이를 보면 두 장이 모두 나온다 */
async function seedPeriod(): Promise<{ from: string; to: string }> {
  return withDb(async (sql) => {
    const [period] = await sql<{ from: string; to: string }[]>`
      select min(period_end)::text as "from", max(period_end)::text as "to"
      from settlements where shop_id = (${ownerShopId(sql, OWNER_EMAIL)})`;
    expect(period?.from, '원장님 A 샵의 시드 정산').toBeTruthy();
    return period;
  });
}

async function expectFits(page: Page, rows: Locator) {
  await expect(rows.first()).toBeVisible();
  for (const size of SIZES) {
    await page.setViewportSize(size);
    // 창 크기를 바꾼 뒤 그려질 때까지 다시 잰다
    await expect
      .poll(() => rows.evaluateAll(misplacedTexts), { message: `너비 ${size.width}px` })
      .toEqual([]);
  }
}

/** 줄마다 줄 밖으로 나간 글자, 서로 겹친 글자, 칸이 없어져 안 보이는 글자를 찾는다. 말줄임(…)한 글자는 보이는 칸까지만 본다 */
function misplacedTexts(rows: (HTMLElement | SVGElement)[]): string[] {
  const found: string[] = [];
  for (const row of rows) {
    const edge = row.getBoundingClientRect().right - parseFloat(getComputedStyle(row).paddingRight);
    const texts = [...row.querySelectorAll('*')]
      .filter(
        (element) =>
          !element.matches('.sr-only') &&
          element.checkVisibility() &&
          [...element.childNodes].some((node) => node.nodeType === 3 && node.textContent?.trim()),
      )
      .map((element) => {
        const range = document.createRange();
        range.selectNodeContents(element);
        const cut = getComputedStyle(element).textOverflow === 'ellipsis';
        const box = element.getBoundingClientRect();
        const end = cut ? box.right : Infinity;
        // 말줄임한 칸이 두 글자도 못 보일 만큼 좁으면 없어진 것과 같다
        const gone = cut && box.width < 24;
        // 두 줄로 넘어간 글자는 줄마다 따로 잰다
        const lines = [...range.getClientRects()].map(({ left, right, top, bottom }) => ({
          left,
          right: Math.min(right, end),
          top,
          bottom,
        }));
        return { element, name: element.textContent?.trim(), lines, gone };
      });
    for (const [index, a] of texts.entries()) {
      if (a.gone) found.push(`안 보임: ${a.name}`);
      if (a.lines.some((line) => line.right > edge + 1)) found.push(`줄 밖: ${a.name}`);
      for (const b of texts.slice(index + 1)) {
        if (a.element.contains(b.element) || b.element.contains(a.element)) continue;
        const overlaps = a.lines.some((x) =>
          b.lines.some(
            (y) =>
              Math.min(x.right, y.right) - Math.max(x.left, y.left) > 2 &&
              Math.min(x.bottom, y.bottom) - Math.max(x.top, y.top) > 4,
          ),
        );
        if (overlaps) found.push(`겹침: ${a.name} × ${b.name}`);
      }
    }
  }
  return found;
}
