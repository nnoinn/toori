import { expect, type Page, test } from '@playwright/test';

import { MAINTENANCE_SPREAD_SECONDS } from '@/server/policy';

import {
  ownerShopId,
  releaseHoldsOf,
  reservableSeedSlotIds,
  signInAs,
  withDb,
} from './support/seed';

// 서비스 점검(A-117, OPS-22). 점검 표에 줄을 넣으면 30초 안에 손님·원장님 화면에 반영되고, 끝내면 다시 열린다.
// 전체 점검: 화면이 안내 한 장이 된다. 운영과 같은 빌드에서 상태 코드가 정말 503인지는 여기서만 본다(다른 화면으로 넘기는 방식은 배포용 빌드가 200으로 바꿨다).
// 결제만 멈춤: 화면은 열려 있고, 돈이 움직이는 버튼 자리에 점검 문구가 보이고 누를 수 없다(#919). 문구 규칙은 pause-button.test.ts, 여기서는 화면 연결을 본다.
// 점검이 끝나면 열어 둔 화면이 스스로 새로 읽어서 막힌 버튼이 풀린다(#1053). 브라우저 시계만 앞으로 돌려서 본다. 언제 읽는지는 rules.test.ts가 본다.
// E2E는 한 번에 하나씩 돌아서(workers 1) 다른 테스트가 점검에 걸리지 않는다. 대신 끝날 때 꼭 다시 열린 것을 보고 나간다.

// 프록시가 점검 표를 다시 읽는 간격(src/server/policy/maintenance.ts)보다 넉넉하게 기다린다
const REFLECTED_WITHIN = { timeout: 45_000, intervals: [1_000] };
const MESSAGE = 'E2E 시험 점검이에요.';
/** 결제만 멈춤 시험 점검의 길이(분) */
const MAINTENANCE_MINUTES = 10;
// 결제만 멈춤 중 버튼 자리 문구(src/server/maintenance/rules.ts pauseLabel). 끝 시각이 다음 날이면 날짜가 붙는다
const PAYMENT_PAUSED = /^결제 점검 중이에요 · .+까지$/;
// 전체 점검 중 서버 함수를 부르면 프록시가 글자로만 보내는 점검 문구(src/server/maintenance/rules.ts maintenanceMessage)
const FULL_MAINTENANCE_MESSAGE = /^서비스 점검 중이에요\. .+ 뒤에 다시 시도해 주세요\.$/;
// 홀딩·결제를 하는 시드 고객. A는 시드가 다른 매물 하나를 홀딩해 둬서(한 사람에 하나) B로 한다
const CUSTOMER = 'customer-b';
// 전체 점검 전에 열어 둔 원장님 화면에서 [숨기기]를 눌러 볼 디자이너(시드 원장님 L의 샵에 넣고 끝날 때 지운다)
const OWNER = 'owner-l';
const DESIGNER = 'E2E 점검 수아';

const statusOf = async (page: Page, path: string) => (await page.request.get(path)).status();

/** 홈에 점검 배너가 있는지. 화면을 새로 받아서 본다 */
const hasBanner = async (page: Page) =>
  (await (await page.request.get('/home')).text()).includes('서비스 점검 안내');

/** 결제만 멈춤이 화면에 반영됐는지. 하는 동안은 배너도 버튼 자리와 같은 문구다 */
const paymentPaused = async (page: Page) =>
  (await (await page.request.get('/home')).text()).includes('결제 점검 중이에요');

/** 시험 점검을 지우고, 화면이 다시 열리고 배너가 사라질 때까지 기다린다(배너가 남으면 공지 띠 테스트가 실패한다) */
async function reopen(page: Page) {
  await withDb((sql) => sql`delete from maintenance_windows where message = ${MESSAGE}`);
  await expect.poll(() => statusOf(page, '/home'), REFLECTED_WITHIN).toBe(200);
  await expect.poll(() => hasBanner(page), REFLECTED_WITHIN).toBe(false);
}

/** 시험 점검을 넣는다. 시작·끝은 지금부터 몇 분 뒤인지 */
async function startMaintenance(
  mode: 'full' | 'payments_only',
  { startsIn, endsIn }: { startsIn: number; endsIn: number },
) {
  await withDb(
    (sql) => sql`
      insert into maintenance_windows (mode, starts_at, ends_at, message, created_by)
      values (
        ${mode}, now() + make_interval(mins => ${startsIn}), now() + make_interval(mins => ${endsIn}),
        ${MESSAGE}, (select id from profiles where is_admin order by created_at limit 1)
      )`,
  );
}

/** 시드 고객 B의 환불하고 취소할 수 있는 예정 예약(시작까지 7시간보다 많이 남음, 답을 기다리는 합의 후 취소 요청이 없음). 시작 시각 순 */
async function refundableReservationOfB(): Promise<string | undefined> {
  return withDb(async (sql) => {
    const [row] = await sql<{ id: string }[]>`
      select r.id
      from reservations r
      join customers c on c.id = r.customer_id
      join auth.users u on u.id = c.user_id
      join slots s on s.id = r.slot_id
      where u.email = ${`${CUSTOMER}@seed.test`}
        and r.status = 'confirmed'
        and r.visit_result is null
        and s.start_at > now() + interval '7 hours'
        and not exists (
          select 1 from agreed_cancel_requests q
          where q.reservation_id = r.id and q.status = 'requested'
        )
      order by s.start_at
      limit 1`;
    return row?.id;
  });
}

/**
 * 원장님이 이 예약에 합의 후 취소를 요청한 것처럼 답을 기다리는 요청을 넣는다(알림은 보내지 않는다).
 * 사유 내용을 시험 점검 문구로 해서 끝날 때 그것만 지운다
 */
async function requestAgreedCancel(reservationId: string) {
  await withDb(
    (sql) => sql`
      insert into agreed_cancel_requests (reservation_id, requested_by, reason, reason_text, status, expires_at)
      select r.id, o.user_id, 'other', ${MESSAGE}, 'requested', now() + interval '24 hours'
      from reservations r
      join slots s on s.id = r.slot_id
      join shops sh on sh.id = s.shop_id
      join owners o on o.id = sh.owner_id
      where r.id = ${reservationId}`,
  );
}

/**
 * 결제 결과 화면이 서버로 보내는 요청(결제 확인)을 붙잡아 둔다. 돌려준 함수를 부르면 그때 보낸다.
 * 점검이 막 시작될 때 결제를 마친 손님처럼, 화면은 점검 전에 열리고 확인은 점검 중에 서버에 닿게 한다
 */
async function holdPaymentCheck(page: Page): Promise<() => void> {
  let send: () => void = () => {};
  const sent = new Promise<void>((resolve) => {
    send = resolve;
  });
  await page.route('**/payment/result?**', async (route) => {
    if (route.request().method() === 'POST') await sent;
    await route.fallback();
  });
  return send;
}

/** 예약 확인 화면의 필수 동의 2개를 체크한다(매물에 추가 요금 옵션이 있으면 첫 번째 문구가 길다) */
async function agreeToPay(page: Page) {
  await page
    .getByRole('checkbox', { name: /^\(필수\) 예약자 정보를 .+에 제공하는 데 동의해요$/ })
    .check();
  await page.getByRole('checkbox', { name: /^\(필수\) 환불 규정.*동의해요$/ }).check();
}

/** 원장님 L의 샵에 시험용 디자이너를 넣는다(이름으로 지운다) */
async function addOwnerDesigner() {
  await withDb(
    (sql) => sql`
      insert into designers (shop_id, name, sort_order)
      values ((${ownerShopId(sql, `${OWNER}@seed.test`)}), ${DESIGNER}, 99)`,
  );
}

test.afterEach(async ({ page }) => {
  // 건너뛴 폰에서는 넣은 것이 없다
  if (test.info().status === 'skipped') return;
  await withDb((sql) => sql`delete from designers where name = ${DESIGNER}`);
  // 결제만 멈춤 테스트가 넣은 합의 후 취소 요청과 홀딩
  await withDb((sql) => sql`delete from agreed_cancel_requests where reason_text = ${MESSAGE}`);
  await releaseHoldsOf(CUSTOMER);
  await reopen(page);
});

test('전체 점검을 켜면 화면은 안내 한 장, API는 503이고, 운영자 로그인과 결제 웹훅은 열려 있다. 열어 둔 화면에서 누르면 점검 문구가 나온다', async ({
  page,
  context,
  browser,
  baseURL,
}) => {
  test.skip(test.info().project.name !== 'pc', '화면 크기와 상관없는 흐름이라 PC에서 한 번만 본다');
  // 켜질 때와 다시 열릴 때 30초씩 기다린다
  test.setTimeout(150_000);

  // 점검 전에 열어 둔 탭 두 개: 첫 화면, 매물 상세(로그인 전)
  await page.goto('/');
  const [slotId] = await reservableSeedSlotIds();
  expect(slotId, '예약할 수 있는 시드 매물').toBeDefined();
  const slotTab = await context.newPage();
  await slotTab.goto(`/slots/${slotId}`);
  const reserve = slotTab.getByRole('button', { name: '예약하기', exact: true });
  await expect(reserve).toBeEnabled();
  // 결제를 확인하는 중인 손님 B(따로 연 브라우저). 결제 번호는 없는 것이라 막히지 않아도 바뀌는 예약은 없다
  const payer = await browser.newContext();
  await signInAs(payer, CUSTOMER, baseURL!);
  const resultTab = await payer.newPage();
  const sendPaymentCheck = await holdPaymentCheck(resultTab);
  await resultTab.goto('/payment/result?paymentId=e2e-maintenance');
  await expect(resultTab.getByText('결제를 확인하고 있어요')).toBeVisible();
  // 디자이너를 숨기는 창을 열어 둔 원장님(따로 연 브라우저)
  await addOwnerDesigner();
  const ownerContext = await browser.newContext();
  await signInAs(ownerContext, OWNER, baseURL!);
  const ownerTab = await ownerContext.newPage();
  await ownerTab.goto('/owner/settings/designers');
  await ownerTab.getByRole('button', { name: `${DESIGNER} 숨기기` }).click();
  const hideDialog = ownerTab.getByRole('dialog', { name: `${DESIGNER} 숨기기` });
  const hide = hideDialog.getByRole('button', { name: '숨기기', exact: true });
  await expect(hide).toBeEnabled();
  await startMaintenance('full', { startsIn: 0, endsIn: 10 });
  await expect.poll(() => statusOf(page, '/home'), REFLECTED_WITHIN).toBe(503);

  // 열어 둔 화면은 점검이 시작해도 새로 읽지 않는다(적던 글이 사라지지 않게). 그 화면에서 [예약하기]를 누르면 프록시가 막고,
  // 프록시가 보낸 점검 문구가 그대로 버튼 아래에 나온다(#1053, src/lib/maintenance-message.ts)
  await hide.click();
  await expect(hideDialog.getByText(FULL_MAINTENANCE_MESSAGE)).toBeVisible();
  await reserve.click();
  await expect(slotTab.getByText(FULL_MAINTENANCE_MESSAGE)).toBeVisible();
  await slotTab.close();

  // 결제 확인도 막히지만 "확인하지 못했어요"가 아니라 점검 문구를 보여 준다. 돈만 나간 줄 알지 않게(#1159)
  sendPaymentCheck();
  await expect(resultTab.getByRole('heading', { name: '아직 확인 중이에요' })).toBeVisible();
  await expect(resultTab.getByText(FULL_MAINTENANCE_MESSAGE)).toBeVisible();
  await expect(resultTab.getByRole('button', { name: '다시 확인', exact: true })).toBeEnabled();
  await payer.close();

  // 원장님 창은 점검 안내로 바뀌지 않고 그대로 열려 있다. 답을 못 받았을 때처럼 새로 읽으면 그사이 안내 한 장으로 바뀐다(#1034 134번)
  await expect(hideDialog.getByText(FULL_MAINTENANCE_MESSAGE)).toBeVisible();
  await ownerContext.close();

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

  await startMaintenance('full', { startsIn: 23 * 60, endsIn: 24 * 60 });
  await expect.poll(() => hasBanner(page), REFLECTED_WITHIN).toBe(true);

  const home = await page.goto('/home');
  expect(home?.status()).toBe(200);
  await expect(page.getByRole('region', { name: '서비스 점검 안내' })).toHaveText(
    /^\d+\/\d+\(.\) \d\d:\d\d~\d\d:\d\d(\(익일\))? 서비스 점검이 있어요$/,
  );
});

test("'결제만 멈춤'이면 [결제하기]·[예약 취소]·[동의하고 취소할게요]·[예약하기] 자리에 점검 문구가 보이고 누를 수 없다가, 끝나면 열어 둔 화면에서 저절로 풀린다", async ({
  page,
  context,
  baseURL,
}) => {
  test.skip(test.info().project.name !== 'pc', '화면 크기와 상관없는 흐름이라 PC에서 한 번만 본다');
  test.setTimeout(180_000);

  await releaseHoldsOf(CUSTOMER);
  await signInAs(context, CUSTOMER, baseURL!);
  const [slotId] = await reservableSeedSlotIds();
  expect(slotId, '고객 B가 예약할 수 있는 시드 매물').toBeDefined();
  const reservationId = await refundableReservationOfB();
  expect(reservationId, '고객 B의 시작까지 7시간보다 많이 남은 예정 예약').toBeDefined();
  await requestAgreedCancel(reservationId!);

  // 1. 점검 전: 홀딩하고 필수 동의 2개를 하면 [결제하기]를 누를 수 있다(점검 중에 막히는 것이 점검 때문임을 보려고)
  //    새 홀딩은 결제만 멈춤 중에 막히므로 점검 전에 만든다
  await page.goto(`/slots/${slotId}`);
  await page.getByRole('button', { name: '예약하기', exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`/checkout/${slotId}$`));
  await agreeToPay(page);
  await expect(page.getByRole('button', { name: /결제하기$/ })).toBeEnabled();

  // 점검 전: 내 예약 상세의 [예약 취소]와 합의 후 취소 요청의 [동의하고 취소할게요]도 누를 수 있다
  await page.goto(`/reservations/${reservationId}`);
  const agreedCancel = page.getByRole('region', { name: '합의 후 취소', exact: true });
  const cancel = page.getByRole('region', { name: '예약 취소', exact: true });
  await expect(agreedCancel.getByRole('button', { name: '동의하고 취소할게요' })).toBeEnabled();
  await expect(cancel.getByRole('button', { name: '예약 취소', exact: true })).toBeEnabled();

  // 2. 결제만 멈춤을 켠다
  await startMaintenance('payments_only', { startsIn: 0, endsIn: MAINTENANCE_MINUTES });
  await expect.poll(() => paymentPaused(page), REFLECTED_WITHIN).toBe(true);

  // 3. 예약 확인: 동의를 다 해도 [결제하기] 자리에 점검 문구이고 누를 수 없다. '취소'(홀딩 그만두기)는 막지 않는다
  await page.goto(`/checkout/${slotId}`);
  await agreeToPay(page);
  await expect(page.getByRole('button', { name: PAYMENT_PAUSED })).toBeDisabled();
  await expect(page.getByRole('button', { name: /결제하기$/ })).toHaveCount(0);
  await expect(page.getByRole('button', { name: '취소', exact: true })).toBeEnabled();

  // 4. 내 예약 상세: 환불이 따르는 [예약 취소]·[동의하고 취소할게요]는 점검 문구이고 누를 수 없다. 거절은 막지 않는다
  await page.goto(`/reservations/${reservationId}`);
  await expect(cancel.getByRole('button', { name: PAYMENT_PAUSED })).toBeDisabled();
  await expect(agreedCancel.getByRole('button', { name: PAYMENT_PAUSED })).toBeDisabled();
  await expect(agreedCancel.getByRole('button', { name: '동의하지 않아요' })).toBeEnabled();

  // 5번과 6번은 브라우저 시계를 앞으로 돌릴 수 있게 연다
  await page.clock.install();

  // 5. 매물 상세: 내가 결제 중인 매물은 [결제 이어서 하기]를 막지 않고, 홀딩이 없으면 [예약하기] 자리에 점검 문구다
  await page.goto(`/slots/${slotId}`);
  await expect(page.getByRole('link', { name: '결제 이어서 하기' })).toBeVisible();
  await releaseHoldsOf(CUSTOMER);
  await page.reload();
  await expect(page.getByRole('button', { name: PAYMENT_PAUSED })).toBeDisabled();

  // 6. 이 화면을 열어 둔 채 점검이 끝나면 [예약하기]가 풀리고 배너가 사라진다. 창이 열려 있으면 닫은 뒤에 바뀐다
  const banner = page.locator('[data-notice-banner]');
  await expect(banner).toHaveText(PAYMENT_PAUSED);
  await page.getByRole('button', { name: '이 매물 신고하기' }).click();
  const report = page.getByRole('dialog', { name: '매물 신고하기' });
  await expect(report).toBeVisible();
  await reopen(page);
  await page.clock.fastForward(MAINTENANCE_MINUTES * 60 * 1000);
  await page.waitForTimeout(1_000);
  await page.clock.fastForward(MAINTENANCE_SPREAD_SECONDS * 1000);
  await page.waitForTimeout(1_000);
  await expect(banner, '창이 열려 있는 동안의 배너').toHaveText(PAYMENT_PAUSED);

  await page.keyboard.press('Escape');
  await expect(report).toHaveCount(0);
  await expect(page.getByRole('button', { name: '예약하기', exact: true })).toBeEnabled();
  await expect(banner).toHaveCount(0);
});
