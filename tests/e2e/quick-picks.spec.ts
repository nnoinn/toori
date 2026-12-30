import { expect, type Page, test } from '@playwright/test';

// 매물 목록에서 여러 가지를 빠르게 이어서 고르기(C-203·C-205·C-210, #1012 손-7). 로그인 없이 안산시 단원구 목록으로 본다(읽기만 한다).
// 고른 값은 서버의 새 화면이 온 뒤에야 주소창에 적힌다. 느린 인터넷에서 그 전에 하나를 더 고르면 앞에 고른 것이 풀렸다.
// 새 화면을 붙잡아 두고 이어서 누른 뒤, 새 화면이 왔을 때 모두 남는지 본다
const LIST = '/home/list?region=41273';

async function openList(page: Page, address = LIST) {
  await page.goto(address);
  // 목록을 불러왔으면 화면이 준비된 것이라 눌러도 된다
  await expect(
    page
      .getByRole('region', { name: '매물 목록' })
      .getByRole('heading', { level: 1, name: /매물 \d+개/ }),
  ).toBeVisible();
}

/** 지금부터 매물 목록의 새 화면을 붙잡아 둔다. release()를 부르면 온다 */
async function holdNewScreens(page: Page) {
  let release: () => void = () => {};
  const released = new Promise<void>((resolve) => {
    release = resolve;
  });
  let held = 0;
  await page.route(
    (url) => url.pathname === '/home/list',
    async (route) => {
      const headers = route.request().headers();
      const prefetch =
        'next-router-prefetch' in headers || 'next-router-segment-prefetch' in headers;
      if ('rsc' in headers && !('next-action' in headers) && !prefetch) {
        held += 1;
        await released;
      }
      await route.fallback();
    },
  );
  return {
    /** 새 화면을 부르기 시작할 때까지 기다린다. 이 뒤에 누르는 것은 새 화면이 오기 전에 누른 것이다 */
    asked: () => expect.poll(() => held, { message: '새 화면을 부름' }).toBeGreaterThan(0),
    release,
  };
}

const chip = (page: Page, name: string) =>
  page.getByRole('group', { name: '빠른 고르기' }).getByRole('button', { name });
const tab = (page: Page, name: string) =>
  page.getByRole('tablist', { name: '정렬' }).getByRole('tab', { name, exact: true });

/** 주소창 ? 뒤 값 */
const expectPicked = (page: Page, picked: Record<string, string>) =>
  expect
    .poll(() => Object.fromEntries(new URL(page.url()).searchParams))
    .toEqual({ region: '41273', ...picked });

test('새 화면이 오기 전에 업종·30% 이상·정렬을 이어서 골라도 모두 남는다', async ({ page }) => {
  await openList(page);
  const screens = await holdNewScreens(page);

  await chip(page, '미용실').click();
  await screens.asked();
  // 새 화면을 기다리지 않고 바로 눌린 모양이 된다
  await expect(chip(page, '미용실')).toHaveAttribute('aria-pressed', 'true');
  await chip(page, '30% 이상').click();
  await tab(page, '할인율순').click();
  screens.release();

  await expectPicked(page, { category: 'hair', discount: '30', sort: 'discount' });
  await expect(chip(page, '미용실')).toHaveAttribute('aria-pressed', 'true');
  await expect(chip(page, '30% 이상')).toHaveAttribute('aria-pressed', 'true');
  await expect(tab(page, '할인율순')).toHaveAttribute('aria-selected', 'true');
});

test('검색하고 바로 업종을 골라도 검색어가 남고, 뒤로 가면 검색하기 전 목록이 나온다', async ({
  page,
}) => {
  await openList(page);
  const screens = await holdNewScreens(page);

  const box = page.getByRole('searchbox', { name: '샵·메뉴·디자이너 이름으로 매물 찾기' });
  await box.fill('중앙역');
  await box.press('Enter');
  await screens.asked();
  await chip(page, '미용실').click();
  screens.release();
  await expectPicked(page, { q: '중앙역', category: 'hair' });

  // 고치기 전에는 검색한 기록이 남지 않아서 뒤로 가면 투리 밖으로 나갔다
  await page.goBack();
  await expectPicked(page, {});
});

test('바로 이어서 골라도 지운 검색어는 되살아나지 않고, 두 번 누른 것은 꺼진다', async ({
  page,
}) => {
  await openList(page, `${LIST}&q=${encodeURIComponent('중앙역')}`);
  const screens = await holdNewScreens(page);

  await page.getByRole('link', { name: '검색어 지우기' }).click();
  await screens.asked();
  await chip(page, '미용실').click();
  await chip(page, '30% 이상').click();
  await expect(chip(page, '30% 이상')).toHaveAttribute('aria-pressed', 'true');
  await chip(page, '30% 이상').click();
  screens.release();

  await expectPicked(page, { category: 'hair' });
  await expect(chip(page, '30% 이상')).toHaveAttribute('aria-pressed', 'false');
});
