import { expect, type Locator, test } from './support/zz-dialog-measure';

// 매물 목록의 정렬 줄(C-205, 12/19 회의). 로그인 없이 안산시 단원구 목록으로 본다(읽기만 한다).
// 정렬이 다섯 개라 폰에서는 한 줄에 다 들어가지 않는다. 고른 정렬이 화면 끝에서 잘려 있으면 무엇을 골랐는지 읽기 어렵다

/**
 * 버튼에서 지금 화면에 보이는 자리를 손가락처럼 누른다.
 * Playwright의 click()은 누르기 전에 버튼을 화면 안으로 밀어 버려서, 잘린 버튼을 누를 때를 볼 수 없다
 */
async function tapVisiblePart(button: Locator) {
  const page = button.page();
  const box = (await button.boundingBox())!;
  const left = Math.max(box.x, 0);
  const right = Math.min(box.x + box.width, page.viewportSize()!.width);
  await page.mouse.click((left + right) / 2, box.y + box.height / 2);
}

test('고른 정렬은 처음 열 때도 바꿀 때도 화면 끝에서 잘리지 않고 다 보인다', async ({ page }) => {
  const tab = (name: string) =>
    page.getByRole('tablist', { name: '정렬' }).getByRole('tab', { name, exact: true });

  // 맨 끝 정렬로 바로 연다. 목록을 불러왔으면 화면이 준비된 것이라 눌러도 된다
  await page.goto('/home/list?region=41273&sort=cheapest');
  await expect(
    page
      .getByRole('region', { name: '매물 목록' })
      .getByRole('heading', { level: 1, name: /매물 \d+개/ }),
  ).toBeVisible();
  await expect(tab('낮은 가격순')).toHaveAttribute('aria-selected', 'true');
  await expect(tab('낮은 가격순')).toBeInViewport({ ratio: 1 });

  // 폰에서는 이때 맨 앞 정렬이 왼쪽에서 잘려 있고, 그것을 고르면 맨 끝 정렬이 오른쪽에서 잘린다
  for (const name of ['거리순', '낮은 가격순']) {
    await tapVisiblePart(tab(name));
    await expect(tab(name)).toHaveAttribute('aria-selected', 'true');
    await expect(tab(name)).toBeInViewport({ ratio: 1 });
  }
});
