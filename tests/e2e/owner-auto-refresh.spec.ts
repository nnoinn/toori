import { expect, type Page, test } from './support/zz-dialog-measure';

import { formatKst, kstDateKey } from '@/lib/time';
import { AUTO_REFRESH_SECONDS, NOTIFICATION_CHECK_SECONDS } from '@/server/policy';

import { holdAs, ownerShopId, releaseHoldsOf, signInAs, withDb } from './support/seed';

// 열어 둔 원장님 대시보드와 예약 현황은 아무것도 누르지 않아도 새로 읽는다(STATUS-06, 12/25 nnoinn): 새 알림이 오면 1분 안, 알림이 없는
// 변화(손님이 결제 중)는 5분 안, 다른 탭에서 돌아오면 바로. 창이 열려 있으면 닫힌 뒤에 읽는다.
// 브라우저 시계만 앞으로 돌린다(서버 시각은 그대로). 딱 몇 분인지는 단위 테스트(refresh-watch.test.ts)가 본다
const OWNER = 'owner-a';
const OWNER_EMAIL = 'owner-a@seed.test';
const CUSTOMER = 'customer-b';
const PAYING = '다른 고객이 결제 중';
const NOTIFICATION_KEY = 'e2e_owner_auto_refresh';

test.skip(
  ({ isMobile }) => isMobile,
  '원장님 화면의 폰 배치는 사이클 5단계에서 만들어서, 그 전까지 PC에서만 본다',
);

test.afterEach(async () => {
  await releaseHoldsOf(CUSTOMER);
  await withDb((sql) => sql`delete from notifications where dedupe_key = ${NOTIFICATION_KEY}`);
});

test('대시보드: 열어 두면 손님이 결제를 시작한 것이 저절로 보이고 고른 탭은 그대로다. 마감 창이 열려 있으면 닫은 뒤에 바뀐다', async ({
  page,
  context,
  baseURL,
}) => {
  const slot = await publishedSlot();
  const reads = countReads(page);
  await signInAs(context, OWNER, baseURL!);
  await page.clock.install();
  await page.goto('/owner');
  const isToday = kstDateKey(slot.startAt) === kstDateKey(new Date());
  const tab = page.getByRole('tab', { name: isToday ? /^오늘 \d+$/ : /^예정 \d+$/ });
  await tab.click();
  // 창이 열리면 뒤의 화면은 역할로 찾을 수 없어서 줄을 태그로 찾는다
  const row = page
    .locator('li')
    .filter({ hasText: formatKst(slot.startAt) })
    .filter({ hasText: slot.menuName });
  const close = row.getByRole('button', { name: '마감', exact: true });
  await expect(close).toBeEnabled();

  await holdAs(CUSTOMER, slot.id);
  await waitForRead(page, () => expect(row).toContainText(PAYING, { timeout: 2_000 }));
  await expect(close).toBeDisabled();
  await expect(tab).toHaveAttribute('aria-selected', 'true');

  await releaseHoldsOf(CUSTOMER);
  await waitForRead(page, () => expect(row).not.toContainText(PAYING, { timeout: 2_000 }));

  // [마감] 창을 연 채 5분이 지나면 서버에 묻기만 하고, 화면은 창을 닫은 뒤에 새로 읽는다
  await close.click();
  const dialog = page.getByRole('dialog', { name: '매물을 마감할까요?' });
  await expect(dialog).toBeVisible();
  await holdAs(CUSTOMER, slot.id);
  const before = reads();
  const answered = page.waitForResponse((response) => isServerCall(response.request()));
  await page.clock.fastForward(AUTO_REFRESH_SECONDS * 1000);
  await answered;
  await page.waitForTimeout(1_000);
  expect(reads(), '창이 열려 있는 동안 새로 읽은 횟수').toBe(before);
  await expect(dialog).toBeVisible();
  await expect(row).not.toContainText(PAYING);

  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(row).toContainText(PAYING);
});

test('예약 현황: 새 알림이 오면 1분 안에, 다른 탭에서 돌아오면 바로 새로 읽는다', async ({
  page,
  context,
  baseURL,
}) => {
  const slot = await publishedSlot();
  await signInAs(context, OWNER, baseURL!);
  await page.clock.install();
  await page.goto(`/owner/schedule?view=day&date=${kstDateKey(slot.startAt)}`);
  // 결제 중인 칸은 고칠 수 없어서 링크가 아니다. 칸 설명으로 찾는다
  const paying = page.getByTitle(/ · 결제 중$/).filter({ hasText: slot.menuName });
  await expect(page.getByRole('link', { name: /, 게시중$/ }).first()).toBeVisible();
  await expect(paying).toHaveCount(0);

  // 안내가 보일 때까지만 시계를 돌린다. 안내는 5초 뒤에 사라져서, 화면이 바뀔 때까지 돌리면 늦게 읽힌 날에는 안내가 먼저 사라진다
  await holdAs(CUSTOMER, slot.id);
  await addNotification();
  const notice = page.getByRole('status').filter({ hasText: '자동 새로 읽기 시험' });
  await waitForRead(
    page,
    () => expect(notice).toBeVisible({ timeout: 2_000 }),
    NOTIFICATION_CHECK_SECONDS,
  );
  await expect(paying).toHaveCount(1);

  // 다른 탭에 갔다 온다(로봇 브라우저는 탭을 바꿔도 늘 보인다고 답해서 값을 바꾼다). 시계는 돌리지 않는다
  await releaseHoldsOf(CUSTOMER);
  await look(page, 'hidden');
  await look(page, 'visible');
  await expect(paying).toHaveCount(0);
});

/** 원장님 A 샵의 게시중 한 시술 매물 하나(시작까지 1시간 넘게 남고 아무도 결제 중이 아닌 것 중 가장 이른 것) */
async function publishedSlot() {
  const slot = await withDb(async (sql) => {
    const [row] = await sql<{ id: string; startAt: Date; menuName: string }[]>`
      select s.id, s.start_at as "startAt", s.menu_name as "menuName"
      from slots s
      where s.shop_id = (${ownerShopId(sql, OWNER_EMAIL)})
        and s.status in ('scheduled', 'published')
        and s.window_id is null
        and s.publish_at <= now()
        and s.start_at > now() + interval '1 hour'
        and (s.hold_customer_id is null or s.hold_expires_at <= now())
      order by s.start_at
      limit 1`;
    return row;
  });
  expect(slot, '원장님 A 샵의 게시중 매물').toBeDefined();
  return slot;
}

/** 원장님 A에게 방금 온 알림 한 줄 */
async function addNotification() {
  await withDb(
    (sql) => sql`
      insert into notifications (user_id, account_type, event, channel, dedupe_key, payload, status)
      select id, 'owner', 'reservation.confirmed', 'web_push', ${NOTIFICATION_KEY},
        ${sql.json({ title: '자동 새로 읽기 시험', body: '', url: '/owner' })}, 'sent'
      from auth.users where email = ${OWNER_EMAIL}`,
  );
}

/**
 * 브라우저 시계를 seconds만큼 돌리고 화면이 바뀌었는지 본다. 화면이 막 열려 아직 동작하기 전에 돌린 시간은 세지 않으므로,
 * 바뀔 때까지 다시 돌린다
 */
async function waitForRead(
  page: Page,
  changed: () => Promise<void>,
  seconds: number = AUTO_REFRESH_SECONDS,
) {
  await expect(async () => {
    await page.clock.fastForward(seconds * 1000);
    await changed();
  }).toPass({ timeout: 20_000 });
}

/** 화면이 서버 함수를 부르는 요청인지 */
function isServerCall(request: { method(): string; headers(): Record<string, string> }) {
  return request.method() === 'POST' && 'next-action' in request.headers();
}

/** 화면을 새로 읽는 요청(링크를 미리 받는 것은 빼고)의 수를 세기 시작한다. 지금까지 센 수를 돌려주는 함수를 준다 */
function countReads(page: Page): () => number {
  let reads = 0;
  page.on('request', (request) => {
    const headers = request.headers();
    const prefetch = 'next-router-prefetch' in headers || 'next-router-segment-prefetch' in headers;
    if (headers.rsc === '1' && !prefetch && !isServerCall(request)) reads += 1;
  });
  return () => reads;
}

/** 이 탭이 가려지거나 다시 보이는 것처럼 바꾼다 */
async function look(page: Page, state: DocumentVisibilityState) {
  await page.evaluate((value) => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => value });
    document.dispatchEvent(new Event('visibilitychange'));
  }, state);
}
