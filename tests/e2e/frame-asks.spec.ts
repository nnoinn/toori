import { expect, type Page, type Request, test } from '@playwright/test';

import { signInAs } from './support/seed';
import { ASK_PATHS, isServerCall } from './support/server-calls';

// 화면 틀이 열릴 때 저절로 묻는 네 가지(새 알림·안 읽은 수·결제 중인 매물·별점)는 주소로 묻는다(askServer, SHOW-56, 3-1 공-9).
// 서버 함수로 묻던 때는 한 번에 하나씩 나가서, 네 답이 모두 올 때까지 매물 목록을 부르지 못하고 버튼과 링크도 그 답을 기다렸다.
// 화면 틀에 저절로 묻는 것을 새로 더했는데 이 테스트가 실패하면 서버 함수 대신 askServer로 묻는다
const REGION = '41273';

test('고객: 저절로 묻는 네 가지의 답이 오지 않아도 매물 목록이 나오고 다른 화면으로 바로 간다', async ({
  page,
  context,
  baseURL,
}) => {
  await signInAs(context, 'customer-c', baseURL!);
  await context.addCookies([{ name: 'toori_region', value: REGION, url: baseURL! }]);
  const frame = await holdAsks(page);

  await page.goto('/home/list');
  await expect(page.locator('a[href^="/slots/"]').first()).toBeVisible();
  await expect.poll(frame.asked).toEqual(Object.values(ASK_PATHS).sort());
  expect(frame.calls()[0], '화면을 열고 처음 나간 서버 함수(매물 목록)').toContain(
    `"location":"${REGION}"`,
  );

  await page
    .getByRole('navigation', { name: '고객 메뉴' })
    .getByRole('link', { name: '내 정보' })
    .click();
  await expect(page.getByRole('button', { name: '로그아웃', exact: true })).toBeVisible();
  await frame.answer();
});

test('원장님: 저절로 묻는 것의 답이 오지 않아도 다른 화면으로 바로 간다', async ({
  page,
  context,
  baseURL,
  isMobile,
}) => {
  test.skip(isMobile, '원장님 화면의 폰 배치는 사이클 5단계에서 만들어서, 그 전까지 PC에서만 본다');
  await signInAs(context, 'owner-a', baseURL!);
  const frame = await holdAsks(page);

  await page.goto('/owner/schedule');
  await expect.poll(frame.asked).toEqual([ASK_PATHS.newNotifications, ASK_PATHS.unreadCount]);
  expect(frame.calls(), '화면을 열기만 했을 때 나간 서버 함수').toEqual([]);

  await page
    .getByRole('complementary', { name: '원장님 메뉴' })
    .getByRole('link', { name: '내 계정', exact: true })
    .click();
  await expect(page.getByRole('heading', { level: 1, name: '내 계정' })).toBeVisible();
  await expect(page).toHaveURL(/\/owner\/account$/);
  await frame.answer();
});

/**
 * 화면이 저절로 묻는 것의 답을 붙잡아 둔다. asked는 지금까지 물은 주소(이름순), calls는 지금까지 나간 서버 함수가 보낸 값이다.
 * answer를 부르면 답이 온다
 */
async function holdAsks(page: Page) {
  const paths = new Set<string>();
  const calls: string[] = [];
  let answer: () => void = () => {};
  const answered = new Promise<void>((resolve) => {
    answer = resolve;
  });
  page.on('request', (request: Request) => {
    if (isServerCall(request)) calls.push(request.postData() ?? '');
  });
  await page.route('**/api/**', async (route) => {
    paths.add(new URL(route.request().url()).pathname);
    await answered;
    await route.fallback();
  });
  return {
    asked: () => [...paths].sort(),
    calls: () => calls,
    answer: async () => {
      answer();
      await page.unrouteAll({ behavior: 'wait' });
    },
  };
}
