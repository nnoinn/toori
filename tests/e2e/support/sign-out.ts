import { expect, type Locator, type Page } from '@playwright/test';

/**
 * 로그아웃해서 첫 화면(home)으로 간다. 화면이 막 열려 버튼이 아직 동작하기 전에 누르면 클릭이 사라질 때가 있어서, 갈 때까지 다시 누른다.
 * place: 원장님 화면은 PC 옆 메뉴에도 [로그아웃]이 있어서, 내 계정 화면 안의 것을 누르려면 page.getByRole('main')을 넘긴다
 */
export async function signOut(page: Page, home: string, place: Page | Locator = page) {
  const button = place.getByRole('button', { name: '로그아웃', exact: true });
  await expect(async () => {
    if (page.url() !== home) await button.click({ timeout: 2_000 });
    await expect(page).toHaveURL(home, { timeout: 2_000 });
  }).toPass({ timeout: 15_000 });
}
