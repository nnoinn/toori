import { expect, type Page, test } from '@playwright/test';

/** 로그인하지 않고 안산시 단원구를 고른다. 검색은 고른 동네 안에서만 찾는다 */
async function enterDanwon(page: Page) {
  await page.goto('/');
  await page.getByRole('link', { name: '로그인 없이 둘러보기' }).click();
  await page.getByRole('button', { name: '동네 고르기' }).click();
  await page
    .getByRole('region', { name: '지금 영업하는 동네' })
    .getByRole('button', { name: '안산시 단원구' })
    .click();
}

// 검색(C-210). 홈 동네 바의 검색 칸 → 매물 목록에서 맞는 매물만 → 결과가 없을 때 → 최근 검색어로 다시 찾기 → 검색어 지우기.
// 시드 샵(scripts/seed-data.mjs): 안산시 단원구에 "샘플 헤어 중앙역점"·"샘플 네일 중앙역점"과 이름이 다른 "샘플 헤어 초지"가 있다
test('홈 검색 칸에서 샵 이름으로 찾으면 매물 목록에 그 샵 매물만 나오고, 최근 검색어로 다시 찾을 수 있다', async ({
  page,
}) => {
  await enterDanwon(page);

  // 홈 검색 칸(PC는 동네 바 가운데, 폰은 바 아래. 화면 크기마다 하나만 보인다)
  const box = page.getByRole('searchbox', { name: '샵·메뉴·디자이너 이름으로 매물 찾기' });
  await box.fill('중앙역');
  await box.press('Enter');
  await expect(page).toHaveURL(/\/home\/list\?q=/);
  expect(new URL(page.url()).searchParams.get('q')).toBe('중앙역');

  const list = page.getByRole('region', { name: '매물 목록' });
  await expect(list.getByRole('heading', { level: 1 })).toContainText("'중앙역' 매물");
  await expect(list.getByText('샘플 헤어 중앙역점').first()).toBeVisible();
  // 같은 동네라도 이름이 맞지 않는 샵은 빠진다
  await expect(list.getByText('샘플 헤어 초지')).toHaveCount(0);

  // 결과가 없으면 빈 화면(C-208 모양)
  await box.fill('없는샵이름');
  await box.press('Enter');
  await expect(list.getByText("'없는샵이름'에 맞는 매물이 없어요")).toBeVisible();

  // 칸을 누르면 이 기기의 최근 검색어가 보이고, 누르면 다시 찾는다
  await box.click();
  await page
    .getByRole('list', { name: '최근 검색어' })
    .getByRole('button', { name: '중앙역', exact: true })
    .click();
  await expect.poll(() => new URL(page.url()).searchParams.get('q')).toBe('중앙역');
  await expect(list.getByText('샘플 헤어 중앙역점').first()).toBeVisible();

  // 검색어 지우기: 검색만 풀고 동네 매물 목록으로
  await list.getByRole('link', { name: '검색어 지우기' }).click();
  await expect(page).toHaveURL(/\/home\/list$/);
});

// 비슷한 결과(C-210, 12/22 nnoinn). 매물을 읽기만 한다. 다른 테스트가 시드 매물을 예약할 수 있어서 개수는 정해 두지 않는다.
// 단원구의 염색 매물은 "샘플 헤어 초지"의 '뿌리 염색'과 "샘플 헤어 중앙역점"의 '전체 염색'이고, 이름에 '볼륨매직'이 든 매물은 없다
test('딱 맞는 매물 아래에 비슷한 결과를 나눠 보여 주고, 딱 맞는 매물이 없으면 한 줄로 알려 준다', async ({
  page,
}) => {
  await enterDanwon(page);
  const box = page.getByRole('searchbox', { name: '샵·메뉴·디자이너 이름으로 매물 찾기' });
  const list = page.getByRole('region', { name: '매물 목록' });
  const similar = list.getByRole('region', { name: '비슷한 결과' });

  // '뿌염' = '뿌리 염색'이 위에, 이름에 뿌염이 없는 염색 매물은 아래 '비슷한 결과'에만 나온다
  await box.fill('뿌염');
  await box.press('Enter');
  await expect(list.getByRole('heading', { level: 1 })).toContainText("'뿌염' 매물");
  await expect(similar.getByText('전체 염색').first()).toBeVisible();
  await expect(similar.getByText('뿌리 염색')).toHaveCount(0);
  await expect(list.getByText('뿌리 염색').first()).toBeVisible();
  await expect(list.getByText('전체 염색')).toHaveCount(
    await similar.getByText('전체 염색').count(),
  );

  // 딱 맞는 매물이 없으면 빈 화면 대신 한 줄로 알려 주고, 같은 종류(펌)의 매물을 보여 준다
  await box.fill('볼륨매직');
  await box.press('Enter');
  await expect(list.getByText("'볼륨매직'에 딱 맞는 매물은 없어요.")).toBeVisible();
  await expect(similar.getByText(/펌/).first()).toBeVisible();
});
