import { expect, test } from '@playwright/test';

import { RECENT_SLOTS_KEY } from '@/features/recent/recent-records';

import { reservableSeedSlotIds } from './support/seed';

// 최근 본 매물(C-212). 로그인 없이 매물 상세를 열면 이 기기에 남고, 오른쪽 아래 버튼을 누르면 본 순서(최근 것부터)대로 보인다.
// 기록은 브라우저 저장소에만 있어서 테스트마다 새 브라우저로 시작한다(Playwright 기본)
test('매물 상세를 열면 최근 본 매물에 남고, 버튼을 누르면 본 순서대로 보이고, 모두 지우면 버튼이 사라진다', async ({
  page,
}) => {
  const [first, second] = await reservableSeedSlotIds();
  expect(second, '예약할 수 있는 시드 매물 두 개').toBeDefined();

  const recentButton = page.getByRole('button', { name: /^최근 본 매물/ });
  for (const slotId of [first, second]) {
    await page.goto(`/slots/${slotId}`);
    await expect(page.getByRole('button', { name: '예약하기', exact: true })).toBeVisible();
    // 기록은 화면 코드가 붙은 뒤(recent-recorder.tsx의 useEffect) 남는다. [예약하기]는 서버가 그린 화면에 먼저 보이므로
    // 기록이 남은 것을 보고 다음 주소로 간다. 남기 전에 떠나면 홈 버튼이 "최근 본 매물 1개"가 된다(#714)
    await expect
      .poll(() => page.evaluate((key) => localStorage.getItem(key) ?? '', RECENT_SLOTS_KEY), {
        message: '연 매물이 이 기기의 최근 본 매물 기록에 남음',
      })
      .toContain(slotId);
    // 매물 상세에서는 버튼을 두지 않는다(폰의 아래 예약 바와 겹쳐서)
    await expect(recentButton).toHaveCount(0);
  }

  await page.goto('/home');
  await page.getByRole('button', { name: '최근 본 매물 2개' }).click();
  // 열면 창 자체에 초점이 간다. 첫 칸인 [모두 지우기]에 가면 Enter 한 번에 기록이 다 지워진다(12/6 점검)
  const panel = page.getByRole('dialog', { name: '최근 본 매물' });
  await expect(panel).toBeFocused();
  // 이름은 창에만 있다. 목록에도 같은 이름을 붙이면 화면 읽기 프로그램이 두 번 읽는다(#762 리뷰)
  const links = panel.getByRole('list').getByRole('link');
  await expect(links).toHaveCount(2);
  await expect(links.nth(0)).toHaveAttribute('href', `/slots/${second}`);
  await expect(links.nth(1)).toHaveAttribute('href', `/slots/${first}`);

  // 줄을 누르면 그 매물 상세로 간다
  await links.nth(1).click();
  await expect(page).toHaveURL(new RegExp(`/slots/${first}$`));

  // 모두 지우면 버튼이 사라진다
  await page.goto('/home');
  await page.getByRole('button', { name: /^최근 본 매물 \d+개$/ }).click();
  await page.getByRole('button', { name: '모두 지우기' }).click();
  await expect(recentButton).toHaveCount(0);
});

test('최근 본 매물을 불러오지 못하면 그 자리에서 [다시 시도]를 눌러 다시 불러온다', async ({
  page,
  context,
}) => {
  const [slotId] = await reservableSeedSlotIds();
  expect(slotId, '예약할 수 있는 시드 매물').toBeDefined();
  // 이 매물을 본 기록이 있는 기기
  await page.addInitScript(
    ({ key, id }) => localStorage.setItem(key, JSON.stringify([{ kind: 'slot', id }])),
    { key: RECENT_SLOTS_KEY, id: slotId },
  );
  await page.goto('/home');
  const recentButton = page.getByRole('button', { name: '최근 본 매물 1개' });
  await expect(recentButton).toBeVisible();

  await context.setOffline(true);
  await recentButton.click();
  const panel = page.getByRole('dialog', { name: '최근 본 매물' });
  await expect(panel.getByRole('alert')).toContainText('최근 본 매물을 불러오지 못했어요');

  // 고치기 전에는 안내만 있어서 창을 닫았다 다시 열어야 했다
  await context.setOffline(false);
  await panel.getByRole('button', { name: '다시 시도' }).click();
  await expect(panel.getByRole('link')).toHaveAttribute('href', `/slots/${slotId}`);
  await expect(panel.getByRole('alert')).toHaveCount(0);
});
