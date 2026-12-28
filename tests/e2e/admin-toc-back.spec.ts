import { expect, test } from '@playwright/test';

import { signInAs } from './support/seed';

// 운영자 이용 매뉴얼의 목차를 누른 뒤 다른 화면에 다녀와도 [뒤로] 한 번에 매뉴얼로 돌아온다(#1161, OPS-25).
// <a href="#칸">으로 두면 Next.js가 모르는 방문 기록이 쌓여서 주소만 바뀌고 화면은 그대로 남는다. 읽기만 한다

// 운영자 화면은 PC만 만든다(11/26 nnoinn, #592 3차 폰 크기 실행에서 건너뛴다)
test.skip(({ isMobile }) => isMobile, '운영자 화면은 PC만 만든다');

test('이용 매뉴얼에서 목차를 누르고 다른 메뉴에 다녀오면 [뒤로] 한 번에 보던 매뉴얼로 돌아온다', async ({
  page,
  context,
  baseURL,
}) => {
  await signInAs(context, 'admin-a', baseURL!);
  const title = (name: string) => page.getByRole('heading', { name, level: 1, exact: true });
  const toc = page.getByRole('navigation', { name: '목차' });

  await page.goto('/admin/notices');
  await page.getByRole('link', { name: '이용 매뉴얼' }).click();
  await expect(title('이용 매뉴얼')).toBeVisible();

  // 1. 목차를 여러 번 누르면 그 자리로 간다
  await toc.getByRole('link', { name: '정산', exact: true }).click();
  await expect(page).toHaveURL(/#settlements$/);
  await toc.getByRole('link', { name: '회원', exact: true }).click();
  await expect(page).toHaveURL(/#users$/);
  await expect(page.locator('#users')).toBeInViewport();

  // 2. 다른 메뉴에 다녀오면 [뒤로] 한 번에 돌아온다
  await page.getByRole('link', { name: '예약 작업', exact: true }).first().click();
  await expect(title('예약 작업')).toBeVisible();
  await page.goBack();
  await expect(title('이용 매뉴얼')).toBeVisible();
  await expect(page).toHaveURL(/#users$/);

  // 3. 목차를 누른 만큼 [뒤로]를 더 누르지 않아도 매뉴얼을 열기 전 화면으로 간다
  await page.goBack();
  await expect(title('공지')).toBeVisible();
});
