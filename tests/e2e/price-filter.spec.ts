import { expect, type Page, test } from './support/zz-dialog-measure';

// 매물 목록 필터의 가격 직접 적기(C-206, 12/19 회의). 로그인 없이 안산시 단원구 시드 매물로 본다(읽기만 한다).
// 적는 대로 [매물 N개 보기]의 숫자가 바뀌고, 누르면 목록이 그 수만큼 나온다. 최저가가 최고가보다 크면 저장하지 않는다

/** 매물 목록을 열고 제목(매물 N개)이 뜰 때까지 기다린다. 목록을 불러왔으면 화면이 준비된 것이라 [필터]를 눌러도 된다 */
async function openList(page: Page, query: string) {
  await page.goto(`/home/list?${query}`);
  const title = page
    .getByRole('region', { name: '매물 목록' })
    .getByRole('heading', { level: 1, name: /매물 \d+개/ });
  await expect(title).toBeVisible();
  return title;
}

test('가격을 직접 적으면 맞는 매물 수가 버튼에 보이고, 최저가가 최고가보다 크면 저장하지 않는다', async ({
  page,
}) => {
  const title = await openList(page, 'region=41273');
  const allTitle = (await title.textContent())!;
  const allCount = allTitle.match(/매물 \d+개/)![0];

  const openFilter = page.getByRole('button', { name: /^필터/ });
  const filter = page.getByRole('dialog', { name: '필터' });
  const minPrice = filter.getByRole('textbox', { name: '최저가' });
  const maxPrice = filter.getByRole('textbox', { name: '최고가' });
  const view = filter.getByRole('button', { name: /^매물( \d+개)? 보기$/ });
  const chips = page.getByRole('group', { name: '빠른 고르기' });

  // 열면 지금 목록과 같은 수
  await openFilter.click();
  await expect(view).toHaveText(`${allCount} 보기`);

  // 최저가 > 최고가: 칸을 떠나면 한 줄로 알리고, 버튼을 눌러도 창이 닫히지 않고 주소도 그대로다
  await minPrice.fill('50000');
  await expect(minPrice).toHaveValue('50,000');
  await maxPrice.fill('20000');
  await expect(filter.getByRole('alert')).toHaveCount(0);
  await view.click();
  await expect(filter.getByRole('alert')).toHaveText('최저가가 최고가보다 커요. 다시 적어 주세요.');
  await expect(minPrice).toBeFocused();
  expect(new URL(page.url()).searchParams.has('price')).toBe(false);

  // 바르게 고치면 알림이 사라지고, 센 수만큼 목록에 나온다
  await minPrice.fill('10000');
  await expect(filter.getByRole('alert')).toHaveCount(0);
  await expect(view).toHaveText(/^매물 \d+개 보기$/);
  const pricedCount = (await view.textContent())!.replace(' 보기', '');
  expect(pricedCount).not.toBe(allCount);
  await view.click();
  await expect(page).toHaveURL(/price=10000-20000/);
  await expect(title).toHaveText(allTitle.replace(allCount, pricedCount));

  // 빠른 필터 줄에 짧게 보이고, 누르면 가격만 지운다
  await chips.getByRole('button', { name: /1만~2만 원/ }).click();
  await expect(page).not.toHaveURL(/price=/);
  await expect(title).toHaveText(allTitle);
});

test('버튼으로 고르던 때의 가격 주소도 열리고, 필터 칸에 그 범위가 적혀 있다', async ({ page }) => {
  await openList(page, 'region=41273&price=30k_50k');
  await expect(
    page.getByRole('group', { name: '빠른 고르기' }).getByRole('button', { name: /3만~5만 원/ }),
  ).toBeVisible();
  await page.getByRole('button', { name: /^필터/ }).click();
  const filter = page.getByRole('dialog', { name: '필터' });
  await expect(filter.getByRole('textbox', { name: '최저가' })).toHaveValue('30,000');
  await expect(filter.getByRole('textbox', { name: '최고가' })).toHaveValue('50,000');
});
