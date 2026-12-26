import { expect, type Locator, type Page, test } from './support/zz-dialog-measure';

import {
  holdAs,
  releaseHoldsOf,
  reservableSeedSlotIds,
  reservableSeedWindowId,
  signInAs,
  withDb,
} from './support/seed';

// 화면을 열어 둔 사이 시간이 지나면(손 점검 30번): 시작 6시간 안이면 '환불 불가'(C-308), 시작 20분 전부터 [예약하기]를 막고 이유(HOLD-15).
// 브라우저 시계만 앞으로 돌린다(서버 시각은 그대로). 화면은 받은 서버 시각에서 흐른 시간만큼 센다.
// 딱 6시간·딱 20분 같은 경계는 단위 테스트(reserve-rules.test.ts, window-texts.test.ts)가 본다
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

/**
 * 화면이 동작하기 시작할 때까지 기다린다. 화면은 처음 동작할 때의 시각부터 세어서 그 전에 돌린 시간은 세지 않는다.
 * 그래서 남은 시간 글자가 바뀔 때까지 1분씩 돌려 본다. 세지 않은 몇 분이 있을 수 있어서 아래 시각에는 여유를 둔다
 */
async function waitForTick(page: Page, timer: Locator) {
  const first = (await timer.textContent()) ?? '';
  await expect(async () => {
    await page.clock.fastForward(MINUTE);
    await expect(timer).not.toHaveText(first, { timeout: 1000 });
  }).toPass();
}

/** 시작까지 left(ms) 남은 때로 브라우저 시계를 돌린다 */
async function goToLeft(page: Page, startAt: Date, left: number) {
  const now = await page.evaluate(() => Date.now());
  await page.clock.fastForward(startAt.getTime() - left - now);
}

/** 시작까지 7시간 넘게 남은 시드 매물과 그 시작 시각, 샵 이름과 동네 */
async function seedSlot() {
  const [id] = await reservableSeedSlotIds();
  expect(id, '예약할 수 있는 시드 매물').toBeDefined();
  const slot = await withDb(async (sql) => {
    const [row] = await sql<{ startAt: Date; shopName: string; region: string }[]>`
      select s.start_at as "startAt", sh.name as "shopName", sh.sigungu_code as region
      from slots s join shops sh on sh.id = s.shop_id where s.id = ${id}`;
    return row;
  });
  return { id, ...slot };
}

/** 남은 시간 글자("1일 3시간 남음", "6시간 3분 남음")를 분으로 */
async function minutesLeft(timer: Locator): Promise<number> {
  const text = (await timer.textContent()) ?? '';
  const read = (unit: string) => Number(text.match(new RegExp(`(\\d+)${unit}`))?.[1] ?? 0);
  return (read('일') * 24 + read('시간')) * 60 + read('분');
}

test('매물 상세: 열어 둔 사이 6시간 안으로 들어오면 환불 불가를 알리고, 20분 전이 지나면 [예약하기]를 막고 이유를 보여 준다', async ({
  page,
}) => {
  const slot = await seedSlot();
  await page.clock.install();
  await page.goto(`/slots/${slot.id}`);
  // 예약 상자. '이 샵의 다른 매물' 줄에도 같은 딱지가 있어서 상자 안만 본다
  const box = page
    .locator('[data-slot="card"]')
    .filter({ has: page.getByRole('heading', { level: 2 }) })
    .first();
  const badge = box.getByText('환불 불가', { exact: true });
  await waitForTick(page, box.getByRole('timer'));
  await expect(page.getByRole('button', { name: '예약하기', exact: true })).toBeEnabled();
  await expect(badge).toHaveCount(0);

  await goToLeft(page, slot.startAt, 5.5 * HOUR);
  await expect(badge).toBeVisible();
  await expect(box.getByRole('timer')).toHaveText(/^5시간 \d+분 남음$/);
  await expect(page.getByRole('button', { name: '예약하기', exact: true })).toBeEnabled();

  await goToLeft(page, slot.startAt, 10 * MINUTE);
  await expect(
    page.getByRole('button', { name: '시작 20분 전까지만 예약할 수 있어요' }),
  ).toBeDisabled();
  await expect(page.getByRole('button', { name: '예약하기', exact: true })).toHaveCount(0);

  await goToLeft(page, slot.startAt, -HOUR);
  await expect(box.getByRole('timer')).toHaveText('시작 시간이 지났어요');
  await expect(page.getByRole('button', { name: '예약할 수 없는 매물이에요' })).toBeDisabled();
});

test('매물 목록: 상세를 보다가 뒤로 돌아오면 남은 시간이 떠나 있던 만큼 줄어 있다 (#1057)', async ({
  page,
}) => {
  const slot = await seedSlot();
  await page.clock.install();
  const query = new URLSearchParams({ region: slot.region, q: slot.shopName, sort: 'imminent' });
  await page.goto(`/home/list?${query}`);
  const card = page
    .getByRole('region', { name: '매물 목록' })
    .locator(`a[href="/slots/${slot.id}"]`);
  const timer = card.getByRole('timer');
  await waitForTick(page, timer);
  const before = await minutesLeft(timer);

  await card.click();
  await expect(page).toHaveURL(new RegExp(`/slots/${slot.id}$`));
  await expect(page.getByRole('button', { name: '예약하기', exact: true })).toBeVisible();
  await page.clock.fastForward(3 * HOUR);
  await page.goBack();
  await expect(card).toBeVisible();
  // 하루가 넘게 남으면 글자가 시간까지만 나와서 한 시간쯤 다를 수 있다
  await expect.poll(async () => before - (await minutesLeft(timer))).toBeGreaterThanOrEqual(120);
});

test('시간대 상세: 고른 시각이 시작 20분 전을 지나면 목록에서 빼고 이유를 알려 준다', async ({
  page,
}) => {
  const windowId = await reservableSeedWindowId();
  expect(windowId, '예약할 수 있는 시드 시간대').toBeDefined();
  await page.clock.install();
  await page.goto(`/windows/${windowId}`);
  const starts = page.getByRole('group', { name: '시작 시각' }).getByRole('radio');
  const reserve = page.getByRole('button', { name: '예약하기', exact: true });
  const notice = page
    .getByRole('alert')
    .filter({ hasText: '고른 시각은 시작 20분 전이 지나서 예약할 수 없어요' });
  // 화면이 막 열려 아직 동작하기 전에 고르면 사라질 때가 있어서, 버튼이 열릴 때까지 다시 고른다(라디오가 작게 숨어 있어 글자를 누른다)
  await expect(async () => {
    await page.getByRole('group', { name: '시작 시각' }).locator('label').first().click();
    await expect(reserve).toBeEnabled({ timeout: 1000 });
  }).toPass();
  await expect(notice).toHaveCount(0);

  // 모든 시작 시각이 지난 뒤
  await page.clock.fastForward(15 * 24 * HOUR);
  await expect(notice).toBeVisible();
  await expect(starts).toHaveCount(0);
  await expect(reserve).toHaveCount(0);
});

test('예약 확인: 결제를 준비하는 사이 6시간 안으로 들어오면 환불 규정 제목 옆에 환불 불가가 붙는다', async ({
  page,
  context,
  baseURL,
}) => {
  await signInAs(context, 'customer-b', baseURL!);
  const slot = await seedSlot();
  await holdAs('customer-b', slot.id);
  // 시계를 몇 시간 돌려도 홀딩이 끝난 화면이 되지 않게 홀딩만 길게 둔다
  await withDb((sql) => sql`update slots set hold_expires_at = start_at where id = ${slot.id}`);
  try {
    await page.clock.install();
    await page.goto(`/checkout/${slot.id}`);
    const policy = page.getByRole('region', { name: '환불 규정' });
    await expect(policy).toBeVisible();
    await waitForTick(page, page.getByRole('timer').first());
    await expect(policy.getByText('환불 불가', { exact: true })).toHaveCount(0);

    await goToLeft(page, slot.startAt, 5.5 * HOUR);
    await expect(policy.getByText('환불 불가', { exact: true })).toBeVisible();
  } finally {
    await releaseHoldsOf('customer-b');
  }
});
