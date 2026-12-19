import { expect, type Page, test } from '@playwright/test';

import { withDb } from './support/seed';

// 전체 점검(A-117, OPS-22). 점검 표에 줄을 넣으면 30초 안에 손님·원장님 화면이 안내 한 장이 되고, 끝내면 다시 열린다.
// 운영과 같은 빌드에서 상태 코드가 정말 503인지는 여기서만 본다(다른 화면으로 넘기는 방식은 배포용 빌드가 200으로 바꿨다).
// E2E는 한 번에 하나씩 돌아서(workers 1) 다른 테스트가 점검에 걸리지 않는다. 대신 끝날 때 꼭 다시 열린 것을 보고 나간다.

// 프록시가 점검 표를 다시 읽는 간격(src/server/policy/maintenance.ts)보다 넉넉하게 기다린다
const REFLECTED_WITHIN = { timeout: 45_000, intervals: [1_000] };
const MESSAGE = 'E2E 시험 점검이에요.';

const statusOf = async (page: Page, path: string) => (await page.request.get(path)).status();

/** 홈에 점검 배너가 있는지. 화면을 새로 받아서 본다 */
const hasBanner = async (page: Page) =>
  (await (await page.request.get('/home')).text()).includes('서비스 점검 안내');

/** 시험 점검을 지우고, 화면이 다시 열리고 배너가 사라질 때까지 기다린다(배너가 남으면 공지 띠 테스트가 실패한다) */
async function reopen(page: Page) {
  await withDb((sql) => sql`delete from maintenance_windows where message = ${MESSAGE}`);
  await expect.poll(() => statusOf(page, '/home'), REFLECTED_WITHIN).toBe(200);
  await expect.poll(() => hasBanner(page), REFLECTED_WITHIN).toBe(false);
}

test.afterEach(async ({ page }) => {
  // 건너뛴 폰에서는 넣은 것이 없다
  if (test.info().status !== 'skipped') await reopen(page);
});

test('전체 점검을 켜면 화면은 안내 한 장, API는 503이고, 운영자 로그인과 결제 웹훅은 열려 있다', async ({
  page,
}) => {
  test.skip(test.info().project.name !== 'pc', '화면 크기와 상관없는 흐름이라 PC에서 한 번만 본다');
  // 켜질 때와 다시 열릴 때 30초씩 기다린다
  test.setTimeout(150_000);

  // 점검 전에 열어 둔 탭
  await page.goto('/');
  await withDb(
    (sql) => sql`
      insert into maintenance_windows (mode, starts_at, ends_at, message, created_by)
      values (
        'full', now(), now() + interval '10 minutes', ${MESSAGE},
        (select id from profiles where is_admin order by created_at limit 1)
      )`,
  );
  await expect.poll(() => statusOf(page, '/home'), REFLECTED_WITHIN).toBe(503);

  // 열어 둔 탭에서 다른 화면으로 넘어가도 안내가 나온다
  await page.getByRole('link', { name: '로그인 없이 둘러보기' }).click();
  await expect(page.getByRole('heading', { level: 1, name: '서비스 점검 중이에요' })).toBeVisible();
  await expect(page.getByText(/에 다시 열어요$/)).toBeVisible();
  await expect(page.getByText(MESSAGE)).toBeVisible();

  const owner = await page.goto('/owner');
  expect(owner?.status()).toBe(503);
  expect(Number(owner?.headers()['retry-after'])).toBeGreaterThan(0);

  const api = await page.request.get('/api/account-mode');
  expect(api.status()).toBe(503);
  expect(await api.json()).toMatchObject({ ok: false, error: { code: 'MAINTENANCE' } });

  const admin = await page.goto('/admin/login');
  expect(admin?.status()).toBe(200);
  // E2E에는 웹훅 비밀값이 없어서(setup/local-supabase.mjs) 웹훅이 '설정 없음'으로 답한다. 점검에 막히지 않고 웹훅까지 간 것을 본다
  const webhook = await page.request.post('/api/webhooks/portone', { data: {} });
  expect(await webhook.json()).toEqual({ error: 'NOT_CONFIGURED' });
});

test('예약한 점검은 24시간 전부터 화면 위 배너로 알리고, 그동안 화면은 그대로 열려 있다', async ({
  page,
}) => {
  test.skip(test.info().project.name !== 'pc', '화면 크기와 상관없는 흐름이라 PC에서 한 번만 본다');
  test.setTimeout(150_000);

  await withDb(
    (sql) => sql`
      insert into maintenance_windows (mode, starts_at, ends_at, message, created_by)
      values (
        'full', now() + interval '23 hours', now() + interval '24 hours', ${MESSAGE},
        (select id from profiles where is_admin order by created_at limit 1)
      )`,
  );
  await expect.poll(() => hasBanner(page), REFLECTED_WITHIN).toBe(true);

  const home = await page.goto('/home');
  expect(home?.status()).toBe(200);
  await expect(page.getByRole('region', { name: '서비스 점검 안내' })).toHaveText(
    /^\d+\/\d+\(.\) \d\d:\d\d~\d\d:\d\d(\(익일\))? 서비스 점검이 있어요 · 그동안 예약·취소는 할 수 없어요$/,
  );
});
