import { expect, type Page, test } from '@playwright/test';

import { signInAs } from './support/seed';
import { isServerCall, leaveConsentNotice } from './support/server-calls';

// 막 연 화면에서 [필터] 누르기(C-206, SHOW-55). 화면 틀이 서버 함수를 부르면 그 답이 올 때까지 화면이 스스로 동작하지 않고, 누른 순간에 동작하기
// 시작한다(지금은 방금 가입한 손님의 화면이 그렇다). 고치기 전에는 그 순간 PC의 [필터] 버튼이 새 것으로 바뀌어서 눌렀다 떼는 사이에 누름이
// 사라졌다(filter-sheet.tsx)

/** 서버 함수의 답을 붙잡아 둔 채 화면을 연다(느린 인터넷). 첫 서버 함수가 나가면 돌아오고, 돌려준 함수를 부르면 답이 온다 */
async function openWithSlowAnswers(page: Page, path: string, baseURL: string) {
  await leaveConsentNotice(page, baseURL);
  let answer: () => void = () => {};
  const answered = new Promise<void>((resolve) => {
    answer = resolve;
  });
  await page.route('**/*', async (route) => {
    if (isServerCall(route.request())) await answered;
    await route.fallback();
  });
  const asked = page.waitForRequest(isServerCall);
  await page.goto(path);
  await asked;
  return async () => {
    answer();
    await page.unrouteAll({ behavior: 'wait' });
  };
}

test('막 연 매물 목록과 지도에서 [필터]를 누르면 한 번에 필터 창이 열린다', async ({
  page,
  context,
  baseURL,
}) => {
  await signInAs(context, 'customer-c', baseURL!);
  for (const path of ['/home/list?region=41273', '/home/map?region=41273']) {
    const answer = await openWithSlowAnswers(page, path, baseURL!);
    await page.getByRole('button', { name: '필터', exact: true }).click();
    const filter = page.getByRole('dialog', { name: '필터' });
    await expect(filter, path).toBeVisible();
    // 답이 와도 열린 창은 그대로이고, 닫으면 누른 버튼으로 돌아온다
    await answer();
    await expect(filter.getByRole('button', { name: /^매물 \d+개 보기$/ }), path).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(filter, path).toBeHidden();
    await expect(page.getByRole('button', { name: '필터', exact: true }), path).toBeFocused();
  }
});
