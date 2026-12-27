import { expect, type FileChooser, type Locator, type Page } from '@playwright/test';

/**
 * 버튼을 눌러 파일 고르는 창을 연다. 화면 준비(하이드레이션)가 끝나기 전에 누르면 창이 열리지 않아서 열릴 때까지 다시 누른다.
 * 연결을 끊고 파일을 올려 보는 테스트는 창이 열린 뒤에 끊는다. 먼저 끊으면 화면 코드를 다 받지 못해 파일을 골라도 아무 일이 없다
 */
export async function openFileChooser(page: Page, button: Locator): Promise<FileChooser> {
  let chooser: FileChooser | null = null;
  await expect(async () => {
    [chooser] = await Promise.all([
      page.waitForEvent('filechooser', { timeout: 2_000 }),
      button.click(),
    ]);
  }).toPass({ timeout: 20_000 });
  return chooser!;
}
