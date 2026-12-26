import { expect, test } from './support/zz-dialog-measure';

import { openSeedSlotIds } from './support/seed';

// 로그인 없이 둘러보기(#215, C-102·C-301). 첫 화면 → 둘러보기 → 동네 고르기 → 홈 매물 → 매물 상세 → [예약하기]는 로그인 화면으로
test('로그인 없이 둘러보다가 [예약하기]를 누르면 고객 로그인 화면으로 가고, 로그인 뒤 돌아올 곳은 그 매물이다', async ({
  page,
}) => {
  await page.goto('/');
  await page.getByRole('link', { name: '로그인 없이 둘러보기' }).click();
  await expect(page).toHaveURL(/\/home$/);

  // 처음 들어온 고객은 동네부터 고른다(C-102). 시드 샵이 있는 안산시 단원구
  await page.getByRole('button', { name: '동네 고르기' }).click();
  await page
    .getByRole('region', { name: '지금 영업하는 동네' })
    .getByRole('button', { name: '안산시 단원구' })
    .click();

  // 홈의 매물 중 지금 누구도 결제하고 있지 않은 매물 하나를 연다
  const cards = page.locator('main a[href^="/slots/"]');
  await expect(cards.first()).toBeVisible();
  const open = new Set(await openSeedSlotIds());
  const hrefs = await cards.evaluateAll((links) => links.map((link) => link.getAttribute('href')));
  const slotId = hrefs
    .map((href) => href?.match(/^\/slots\/([0-9a-f-]{36})/)?.[1])
    .find((id) => id !== undefined && open.has(id));
  expect(slotId, '홈에 결제 중이 아닌 시드 매물').toBeDefined();

  await cards
    .and(page.locator(`[href^="/slots/${slotId}"]`))
    .first()
    .click();
  await expect(page).toHaveURL(new RegExp(`/slots/${slotId}`));

  await page.getByRole('button', { name: '예약하기', exact: true }).click();
  await expect(page).toHaveURL(/\/login\?/);
  const params = new URL(page.url()).searchParams;
  expect(params.get('mode')).toBe('customer');
  expect(params.get('next')).toBe(`/slots/${slotId}`);
});

// 없는 주소(#763). 화면 읽기 프로그램이 제목으로 건너뛸 수 있게 화면 제목(h1)이 있고, 고객 홈과 원장님 화면 둘 다로 돌아갈 수 있다.
// 로고 링크는 첫 화면(/)이라 이름이 로고 이름이다. 가는 곳이 다른 [홈으로]와 이름이 겹치지 않는다
test('없는 주소는 제목(h1)이 있는 404 화면이고, 고객 홈과 원장님 화면으로 돌아갈 수 있다', async ({
  page,
}) => {
  await page.goto('/no-such-page');
  await expect(
    page.getByRole('heading', { level: 1, name: '페이지를 찾을 수 없어요' }),
  ).toBeVisible();
  await expect(page.getByRole('link', { name: '홈으로', exact: true })).toHaveAttribute(
    'href',
    '/home',
  );
  await expect(page.getByRole('link', { name: '원장님 화면으로' })).toHaveAttribute(
    'href',
    '/owner',
  );
});

// 첫 화면의 "로그인 없이 둘러보기"는 고객 화면으로 가서, 토글에서 원장님을 고르면 숨는다(12/6 nnoinn)
test('첫 화면에서 원장님을 고르면 로그인 없이 둘러보기가 숨고, 고객으로 돌아오면 다시 보인다', async ({
  page,
}) => {
  await page.goto('/');
  const browse = page.getByRole('link', { name: '로그인 없이 둘러보기' });
  await expect(browse).toBeVisible();

  const owner = page.getByRole('radio', { name: '원장님', exact: true });
  await owner.click();
  await expect(owner).toBeChecked();
  await expect(browse).toBeHidden();

  await page.getByRole('radio', { name: '고객', exact: true }).click();
  await expect(browse).toBeVisible();
});
