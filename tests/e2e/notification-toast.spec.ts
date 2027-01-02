import { expect, test } from '@playwright/test';

import { NOTIFICATION_CHECK_SECONDS } from '@/server/policy';

import { insertNotification, removeNotifications, signInAs } from './support/seed';
import { ASK_PATHS, isAsk } from './support/server-calls';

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
  const nextAnswer = () =>
    page.waitForResponse((response) => isAsk(response.request(), ASK_PATHS.newNotifications));
  // 고객 화면 틀이 새 알림을 묻고, 고객이 아니라는 답을 들을 때까지 기다린다
  const refused = nextAnswer();
  await page.goto('/');
  await refused;
  // 고객으로 바뀌면 바로 한 번 더 묻는다. 그 답까지 온 뒤에 알림을 넣는다. 먼저 넣으면 그 답에 담겨 안내가 일찍 떴다가
  // 아래에서 시계를 돌릴 때 닫히고, 한 번 띄운 알림은 다시 띄우지 않는다(#1284)
  const answered = nextAnswer();
  await page.getByRole('button', { name: '고객으로 계속하기' }).click();
  await expect(page).toHaveURL(/\/home(\?|$)/);
  await answered;

  await insertNotification(CUSTOMER, { key: KEY, title: TITLE, accountType: 'customer' });
  await expect(async () => {
    await page.clock.fastForward(NOTIFICATION_CHECK_SECONDS * 1000);
    await expect(page.getByRole('status').filter({ hasText: TITLE })).toBeVisible({
      timeout: 2_000,
    });
  }).toPass({ timeout: 20_000 });
});
