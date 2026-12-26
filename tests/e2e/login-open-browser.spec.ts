import { expect, test } from '@playwright/test';

import { loginPath } from '@/server/auth/paths';

// 카카오톡 안에서 열린 로그인 화면(AUTH-28, #1012 손-1). 카카오톡은 폰에 깔린 앱이라 여기서는 브라우저 이름(User-Agent)만 바꿔서
// 버튼이 보이는지와 여는 주소를 본다. 진짜 카카오톡에서 열리는지는 폰으로 본다(docs/manual-check.md 손-1)
const KAKAOTALK =
  'Mozilla/5.0 (Linux; Android 15; SM-S921N; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/140.0.0.0 Mobile Safari/537.36 KAKAOTALK 25.8.0';
const LOGIN = loginPath('customer', '/slots/11111111-1111-4111-8111-111111111111?from=share');
const OPEN = '다른 브라우저로 열기';

test.describe('카카오톡 안', () => {
  test.use({ userAgent: KAKAOTALK });

  test('로그인 화면과 첫 화면에 [다른 브라우저로 열기]가 있고, 여는 주소는 지금 주소 그대로다', async ({
    page,
  }) => {
    for (const path of [LOGIN, '/']) {
      await page.goto(path);
      const open = page.getByRole('link', { name: OPEN });
      await expect(open).toBeVisible();
      const address = new URL((await open.getAttribute('href')) ?? '');
      expect(address.protocol).toBe('kakaotalk:');
      expect(address.searchParams.get('url')).toBe(page.url());
    }
  });
});

test('카카오톡이 아니면 [다른 브라우저로 열기]가 보이지 않는다', async ({ page }) => {
  for (const path of [LOGIN, '/']) {
    await page.goto(path);
    // 버튼은 화면이 움직이기 시작한 뒤에 나오므로, 토글이 눌리는 것을 보고 나서 확인한다
    const owner = page.getByRole('radio', { name: '원장님', exact: true });
    await owner.click();
    await expect(owner).toBeChecked();
    await expect(page.getByRole('link', { name: OPEN })).toHaveCount(0);
  }
});
