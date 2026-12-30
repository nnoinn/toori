import { expect, test } from '@playwright/test';

import { signInAs } from './support/seed';
import { openHoldingAnswers } from './support/server-calls';

// 막 열린 내 정보에서 누르기(NOTI-31). 푸시 알림 칸의 안내(아이폰은 홈 화면에 추가하기, 알림을 막아 뒀으면 푸는 방법)는 브라우저만 알 수 있어서,
// 화면이 동작하기 시작할 때 생기며 아래 버튼을 밀어낸다. 고치기 전에는 누른 순간에 안내가 생겨서 누름이 빈 곳에 떨어졌다(push-switch.tsx)
test('막 열린 내 정보에서 누른 버튼은 푸시 알림 안내에 밀리지 않고 한 번에 눌린다', async ({
  page,
  context,
  baseURL,
}) => {
  await signInAs(context, 'customer-c', baseURL!);
  await page.addInitScript(() =>
    Object.defineProperty(navigator, 'userAgent', { get: () => 'iPhone' }),
  );
  const answer = await openHoldingAnswers(page, '/me', baseURL!);
  // 크롬은 밀린 만큼 스크롤을 맞춰 주기도 한다. 맞춰 주지 않는 브라우저처럼 본다
  await page.addStyleTag({ content: '* { overflow-anchor: none !important; }' });

  await page.getByRole('button', { name: '안내 다시 보기' }).click();
  await expect(page.getByRole('dialog').getByText('1 / 4')).toBeVisible();

  // 답이 오면 안내가 생긴다(안내가 생기지 않는 기기라서 통과한 것이 아닌지 본다)
  answer();
  await expect(page.getByText(/홈 화면에 추가해야 푸시 알림을 받을 수 있어요/)).toBeVisible();
});
