import { expect, test } from '@playwright/test';

import { signInAs } from './support/seed';

// 메뉴 창에서 저장이 막힐 때(S-106, MENU-15). 한도를 넘긴 정가는 다른 금액으로 잘리지 않고 막히고,
// 옵션이 많아 창이 길어도 처음 틀린 칸으로 옮겨서 막힌 까닭이 보인다.
// 시드 원장님 L(샘플 헤어 정왕)에서 본다. 저장까지 가지 않아서 메뉴는 그대로다
const OWNER = 'owner-l';
const NAME = 'E2E 막히는 메뉴';
const PRICE_ERROR = '정가는 1,000원부터 1,000,000원까지 입력해 주세요';
const OPTION_COUNT = 10;

// 원장님 화면의 폰 배치는 사이클 5단계에서 만들어서, 그 전까지 PC에서만 본다(#592 3차 폰 크기 실행에서 건너뛴다)
test.skip(
  ({ isMobile }) => isMobile,
  '원장님 화면의 폰 배치는 사이클 5단계에서 만들어서, 그 전까지 PC에서만 본다',
);

test('메뉴 창에서 한도를 넘긴 정가는 잘리지 않고 막히고, 옵션이 많아도 처음 틀린 칸으로 옮겨 준다', async ({
  page,
  context,
  baseURL,
}) => {
  await signInAs(context, OWNER, baseURL!);
  await page.goto('/owner/settings/menu');
  const dialog = page.getByRole('dialog', { name: '메뉴 추가' });
  // 화면 준비가 끝나기 전에 누르면 창이 열리지 않아서 열릴 때까지 다시 누른다
  await expect(async () => {
    await page.getByRole('button', { name: '메뉴 추가' }).click();
    await expect(dialog).toBeVisible({ timeout: 1_000 });
  }).toPass();
  await dialog.getByLabel('서비스 이름').fill(NAME);
  const price = dialog.getByLabel('정가(원)');
  const save = dialog.getByRole('button', { name: '저장' });

  // 1. 0을 하나 더 적은 천만 원이 백만 원으로 잘려 저장되지 않는다
  await price.fill('10000000');
  await expect(price).toHaveValue('10,000,000');
  await save.click();
  await expect(dialog.getByText(PRICE_ERROR)).toBeVisible();

  // 2. 옵션 10줄을 적으면 정가 칸이 창 위로 올라가 보이지 않는다
  const addOption = dialog.getByRole('button', { name: '옵션 추가' });
  for (let index = 1; index <= OPTION_COUNT; index += 1) {
    await addOption.click();
    await dialog.getByLabel(`옵션 ${index} 이름`).fill(`옵션 ${index}`);
    await dialog.getByLabel(`옵션 ${index} 금액(원)`).fill('5000');
  }
  await expect(addOption).toBeDisabled();
  await save.scrollIntoViewIfNeeded();
  await expect(price).not.toBeInViewport();

  // 3. [저장]이 막히면 정가 칸과 막힌 까닭이 보이고, 바로 고칠 수 있게 그 칸에 초점이 간다
  await save.click();
  await expect(price).toBeFocused();
  await expect(price).toBeInViewport();
  await expect(dialog.getByText(PRICE_ERROR)).toBeInViewport();
});
