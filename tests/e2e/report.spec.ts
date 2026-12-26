import { expect, type Page, test } from './support/zz-dialog-measure';

import { reservableSeedSlotIds, signInAs, withDb } from './support/seed';

// 신고하기(C-311). 매물·시간대 상세와 샵 프로필 맨 아래 [신고]에서 사유를 골라 신고하면 "신고했어요"로 바뀌고,
// 같은 대상은 다시 신고할 수 없다. 시드 고객 C의 신고는 테스트 앞뒤로 지운다(PC·폰이 같은 대상을 쓴다)
const CUSTOMER = 'customer-c';

async function clearReports() {
  await withDb(async (sql) => {
    await sql`
      delete from reports
      where customer_id in (
        select c.id from customers c join auth.users u on u.id = c.user_id
        where u.email = ${`${CUSTOMER}@seed.test`}
      )`;
  });
}

test.beforeEach(clearReports);
test.afterEach(clearReports);

/** 시드 고객 C가 남긴 신고 줄 */
async function reportsOfCustomer() {
  return withDb(
    (sql) => sql<
      {
        shop_id: string;
        slot_id: string | null;
        window_id: string | null;
        reason: string;
        memo: string | null;
      }[]
    >`
      select r.shop_id, r.slot_id, r.window_id, r.reason, r.memo
      from reports r join customers c on c.id = r.customer_id join auth.users u on u.id = c.user_id
      where u.email = ${`${CUSTOMER}@seed.test`}
      order by r.created_at`,
  );
}

async function shopIdOfSlot(slotId: string): Promise<string> {
  return withDb(async (sql) => {
    const [row] = await sql<{ shop_id: string }[]>`select shop_id from slots where id = ${slotId}`;
    return row.shop_id;
  });
}

/** 창에서 사유를 고르고(메모는 있으면 적고) [신고하기] → "신고했어요" → [닫기] */
async function report(page: Page, dialogName: string, reason: RegExp, memo?: string) {
  const dialog = page.getByRole('dialog', { name: dialogName });
  await expect(dialog).toBeVisible();
  await dialog.getByRole('radio', { name: reason }).check();
  if (memo) await dialog.getByRole('textbox').fill(memo);
  await dialog.getByRole('button', { name: '신고하기', exact: true }).click();
  const done = page.getByRole('dialog', { name: '신고했어요' });
  await expect(done).toBeVisible();
  await done.getByRole('button', { name: '닫기' }).first().click();
  await expect(done).toBeHidden();
}

test('매물 상세 [이 매물 신고하기]: 사유를 골라 신고하면 "신고했어요"로 바뀌고, 다시 열어도 다시 신고할 수 없다', async ({
  page,
  context,
  baseURL,
}) => {
  await signInAs(context, CUSTOMER, baseURL!);
  const [slotId] = await reservableSeedSlotIds();
  expect(slotId, '예약할 수 있는 시드 매물').toBeDefined();

  await page.goto(`/slots/${slotId}`);
  await page.getByRole('button', { name: '이 매물 신고하기' }).click();
  const dialog = page.getByRole('dialog', { name: '매물 신고하기' });
  await expect(dialog).toBeVisible();
  // 사유를 고르기 전에는 [신고하기]를 누를 수 없다
  const submit = dialog.getByRole('button', { name: '신고하기', exact: true });
  await expect(submit).toBeDisabled();
  // 기타는 메모가 있어야 한다
  await dialog.getByRole('radio', { name: /^기타/ }).check();
  await submit.click();
  await expect(dialog.getByText('기타는 내용을 적어 주세요')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();

  await page.getByRole('button', { name: '이 매물 신고하기' }).click();
  await report(
    page,
    '매물 신고하기',
    /^안내 없는 추가 요금/,
    '  기장 추가 요금 5,000원을 받았어요 ',
  );
  await expect(page.getByText('이 매물을 신고했어요')).toBeVisible();
  await expect(page.getByRole('button', { name: '이 매물 신고하기' })).toHaveCount(0);

  expect(await reportsOfCustomer()).toEqual([
    {
      shop_id: await shopIdOfSlot(slotId),
      slot_id: slotId,
      window_id: null,
      reason: 'undisclosed_extra_charge',
      memo: '기장 추가 요금 5,000원을 받았어요',
    },
  ]);

  // 새로 열어도 신고한 상태다(같은 대상은 한 번만)
  await page.reload();
  await expect(page.getByText('이 매물을 신고했어요')).toBeVisible();
  await expect(page.getByRole('button', { name: '이 매물 신고하기' })).toHaveCount(0);
});

test('샵 프로필 [이 샵 신고하기]: 샵 신고는 매물 신고와 따로라, 샵을 신고해도 그 샵 매물은 신고할 수 있다', async ({
  page,
  context,
  baseURL,
}) => {
  await signInAs(context, CUSTOMER, baseURL!);
  const [slotId] = await reservableSeedSlotIds();
  expect(slotId, '예약할 수 있는 시드 매물').toBeDefined();
  const shopId = await shopIdOfSlot(slotId);

  await page.goto(`/shops/${shopId}`);
  await page.getByRole('button', { name: '이 샵 신고하기' }).click();
  await report(page, '샵 신고하기', /^가짜·과장 정보/);
  await expect(page.getByText('이 샵을 신고했어요')).toBeVisible();
  expect(await reportsOfCustomer()).toEqual([
    { shop_id: shopId, slot_id: null, window_id: null, reason: 'fake_info', memo: null },
  ]);

  await page.goto(`/slots/${slotId}`);
  await expect(page.getByRole('button', { name: '이 매물 신고하기' })).toBeVisible();
});

/** 시드 샵의 지금 시작할 수 있는 시간대 하나(게시중, 1시간 넘게 남음, 신규 고객 전용 아님) */
async function openSeedWindowId(): Promise<string | undefined> {
  return withDb(async (sql) => {
    const [row] = await sql<{ id: string }[]>`
      select w.id from slot_windows w join shops s on s.id = w.shop_id
      where s.status = 'approved' and w.status = 'published' and w.publish_at <= now()
        and w.end_at > now() + interval '1 hour' and not w.new_customer_only
      order by w.start_at limit 1`;
    return row?.id;
  });
}

test('시간대 상세에도 [이 매물 신고하기]가 있고, 신고하면 그 시간대로 남는다', async ({
  page,
  context,
  baseURL,
}) => {
  await signInAs(context, CUSTOMER, baseURL!);
  const windowId = await openSeedWindowId();
  expect(windowId, '지금 시작할 수 있는 시드 시간대').toBeDefined();

  await page.goto(`/windows/${windowId}`);
  await page.getByRole('button', { name: '이 매물 신고하기' }).click();
  await report(page, '매물 신고하기', /^불쾌한 내용/);
  await expect(page.getByText('이 매물을 신고했어요')).toBeVisible();
  const [saved] = await reportsOfCustomer();
  expect(saved).toMatchObject({ slot_id: null, window_id: windowId, reason: 'offensive' });
});

test('로그인하지 않고 [이 매물 신고하기]를 누르면 창을 열지 않고 고객 로그인으로 가고, 돌아올 주소는 그 상세다', async ({
  page,
}) => {
  const [slotId] = await reservableSeedSlotIds();
  expect(slotId, '예약할 수 있는 시드 매물').toBeDefined();

  await page.goto(`/slots/${slotId}`);
  await page.getByRole('button', { name: '이 매물 신고하기' }).click();
  await expect(page).toHaveURL(/\/login\?/);
  const params = new URL(page.url()).searchParams;
  expect(params.get('mode')).toBe('customer');
  expect(params.get('next')).toBe(`/slots/${slotId}`);
});
