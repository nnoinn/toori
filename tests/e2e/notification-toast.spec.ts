import { expect, test } from '@playwright/test';

import { NOTIFICATION_CHECK_SECONDS } from '@/server/policy';

import { insertNotification, removeNotifications, signInAs } from './support/seed';

// 고객 화면의 새 알림 안내(화면 위 가운데 5초, NOTI-06). 무엇을 띄울지는 단위 테스트(notification-toast-rules.test.ts)가 본다.
// 여기서는 화면 틀이 그대로 남는 이동 뒤에도 뜨는지 본다. 브라우저 시계만 앞으로 돌린다(서버 시각은 그대로)
const CUSTOMER = 'customer-b';
const KEY = 'e2e_notification_toast';
const TITLE = '화면 안내 시험';

test.afterEach(() => removeNotifications(KEY));

test('원장님으로 들어온 첫 화면에서 [고객으로 계속하기]를 누른 탭에도 새 알림 안내가 1분 안에 뜬다', async ({
  page,
  context,
  baseURL,
}) => {
  await signInAs(context, CUSTOMER, baseURL!, { mode: 'owner' });
  await page.clock.install();
  // 고객 화면 틀이 새 알림을 묻고, 고객이 아니라는 답을 들을 때까지 기다린다
  const answered = page.waitForResponse((response) => {
    const request = response.request();
    return request.method() === 'POST' && 'next-action' in request.headers();
  });
  await page.goto('/');
  await answered;
  await page.getByRole('button', { name: '고객으로 계속하기' }).click();
  await expect(page).toHaveURL(/\/home(\?|$)/);

  await insertNotification(CUSTOMER, { key: KEY, title: TITLE, accountType: 'customer' });
  await expect(async () => {
    await page.clock.fastForward(NOTIFICATION_CHECK_SECONDS * 1000);
    await expect(page.getByRole('status').filter({ hasText: TITLE })).toBeVisible({
      timeout: 2_000,
    });
  }).toPass({ timeout: 20_000 });
});
