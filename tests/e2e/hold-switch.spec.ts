import { expect, type Page, test } from '@playwright/test';

import { shortDate } from './support/dates';
import {
  holdAs,
  holderOf,
  releaseHoldsOf,
  reservableSeedSlotIds,
  reservableSeedWindowId,
  signInAs,
  withDb,
} from './support/seed';
import { LOGIN_UNCHECKED_MESSAGE, refuseReleaseHold } from './support/server-calls';

// 다른 매물을 결제 중일 때 [예약하기](C-404, 12/6 nnoinn #617): 결제 중인 매물을 적은 고르는 창 → [그만두기]·[취소 후 예약하기].
// 한 사람은 매물 하나만 홀딩하므로 시드 고객 B로 한다(A는 시드가 매물 하나를 홀딩해 둔다).
// 창이 뜬 사이 다른 손님이 결제를 시작하는 경우는 고객 C의 홀딩을 DB에 넣어 만든다
const CUSTOMER = 'customer-b';
const OTHER = 'customer-c';
const KST_MS = 9 * 60 * 60 * 1000;

test.afterEach(async () => {
  await releaseHoldsOf(CUSTOMER);
  await releaseHoldsOf(OTHER);
});

/** 매물 상세를 열고 [예약하기]를 누른다(PC는 오른쪽 상자, 폰은 아래 고정 바. 보이는 쪽 하나만 찾힌다) */
async function pressReserve(page: Page, slotId: string) {
  await page.goto(`/slots/${slotId}`);
  await page.getByRole('button', { name: '예약하기', exact: true }).click();
}

/** 창에 적힐 결제 중인 매물: "샵 · 서비스"와 "12/9(수) 14:00 시작"(한국 시각) */
async function heldTexts(slotId: string): Promise<{ title: string; start: string }> {
  const row = await withDb(async (sql) => {
    const [found] = await sql<{ shop: string; menu: string; start_at: Date }[]>`
      select sh.name as shop, s.menu_name as menu, s.start_at
      from slots s join shops sh on sh.id = s.shop_id
      where s.id = ${slotId}`;
    return found;
  });
  const kst = new Date(row.start_at.getTime() + KST_MS).toISOString();
  return {
    title: `${row.shop} · ${row.menu}`,
    start: `${shortDate(kst.slice(0, 10))} ${kst.slice(11, 16)} 시작`,
  };
}

test('다른 매물을 결제 중일 때 [예약하기]를 누르면 결제 중인 매물을 적은 창이 뜨고, [그만두기]는 창만 닫고, [취소 후 예약하기]는 결제 중인 매물을 풀고 이 매물의 예약 확인을 연다', async ({
  page,
  context,
  baseURL,
}) => {
  await signInAs(context, CUSTOMER, baseURL!);
  const [first, second] = await reservableSeedSlotIds();
  expect(second, '예약할 수 있는 시드 매물 두 개').toBeDefined();

  // 1. 첫 매물을 [예약하기]로 잡는다(결제 중)
  await pressReserve(page, first);
  await expect(page).toHaveURL(new RegExp(`/checkout/${first}$`));

  // 2. 둘째 매물의 [예약하기] → 결제 중인 첫 매물(샵 · 서비스, 시작 시각)을 적은 창. 예전 [결제 중인 매물로 가기]는 없다
  await pressReserve(page, second);
  const dialog = page.getByRole('dialog', { name: '결제 중인 매물이 있어요' });
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText('결제 중인 매물을 취소하고 이 매물을 예약할까요?');
  const held = await heldTexts(first);
  await expect(dialog).toContainText(held.title);
  await expect(dialog).toContainText(held.start);
  await expect(page.getByText('결제 중인 매물로 가기')).toHaveCount(0);

  // 3. [그만두기]: 창만 닫힌다. 첫 매물은 그대로 결제 중이고 둘째 매물은 잡지 않는다. 초점은 누르던 [예약하기]로 돌아온다
  await dialog.getByRole('button', { name: '그만두기', exact: true }).click();
  await expect(dialog).toBeHidden();
  await expect(page).toHaveURL(new RegExp(`/slots/${second}$`));
  const reserve = page.getByRole('button', { name: '예약하기', exact: true });
  await expect(reserve).toBeFocused();
  expect(await holderOf(first)).toBe(CUSTOMER);
  expect(await holderOf(second)).toBeNull();

  // 4. 다시 [예약하기] → [취소 후 예약하기]인데 서버가 첫 매물을 풀지 못했다고 답하면(로그인을 확인하지 못함 등)
  // 다시 예약하지 않고 창에 그 안내를 보여 준다. 첫 매물은 그대로 결제 중이다(손-5)
  await reserve.click();
  const refused = await refuseReleaseHold(page, first);
  await dialog.getByRole('button', { name: '취소 후 예약하기', exact: true }).click();
  await expect(dialog.getByRole('alert')).toHaveText(LOGIN_UNCHECKED_MESSAGE);
  expect(refused.calls(), '서버의 답을 실패로 바꿨다').toBe(1);
  await refused.stop();
  await expect(page).toHaveURL(new RegExp(`/slots/${second}$`));
  expect(await holderOf(first)).toBe(CUSTOMER);
  expect(await holderOf(second)).toBeNull();

  // 5. 다시 [취소 후 예약하기]: 첫 매물을 풀고 둘째 매물을 잡아 그 예약 확인으로 간다
  await dialog.getByRole('button', { name: '취소 후 예약하기', exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`/checkout/${second}$`));
  await expect(page.getByRole('heading', { name: '예약 확인' })).toBeVisible();
  expect(await holderOf(second)).toBe(CUSTOMER);
  expect(await holderOf(first)).toBeNull();
});

test('창이 뜬 사이 다른 손님이 이 매물의 결제를 시작했으면 [취소 후 예약하기]는 결제 중인 매물만 풀고 이유를 보여 주며, 결제 중 칩도 사라진다', async ({
  page,
  context,
  baseURL,
}) => {
  await signInAs(context, CUSTOMER, baseURL!);
  const [first, second] = await reservableSeedSlotIds();
  expect(second, '예약할 수 있는 시드 매물 두 개').toBeDefined();

  await pressReserve(page, first);
  await expect(page).toHaveURL(new RegExp(`/checkout/${first}$`));

  // 둘째 매물 상세에서 결제 중 칩(PC 위쪽 메뉴)·알약(폰 위 가운데)이 첫 매물을 보여 준다(같은 이름, #564)
  await page.goto(`/slots/${second}`);
  const chip = page.getByRole('button', { name: /^결제 중인 매물: / });
  await expect(chip).toBeVisible();
  await page.getByRole('button', { name: '예약하기', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: '결제 중인 매물이 있어요' });
  await expect(dialog).toBeVisible();

  // 창이 뜬 사이 손님 C가 둘째 매물의 결제를 시작한다
  await holdAs(OTHER, second);
  await dialog.getByRole('button', { name: '취소 후 예약하기', exact: true }).click();

  // 창이 닫히고 둘째 매물은 "다른 고객이 결제 중"이 된다(지금처럼 이유를 보여 준다). 첫 매물은 이미 풀렸다
  await expect(dialog).toBeHidden();
  await expect(page.getByRole('button', { name: '다른 고객이 결제 중이에요' })).toBeDisabled();
  await expect(page).toHaveURL(new RegExp(`/slots/${second}$`));
  expect(await holderOf(first)).toBeNull();
  expect(await holderOf(second)).toBe(OTHER);
  // 풀린 첫 매물이 결제 중 칩·알약에 남지 않는다(화면을 옮기지 않아도 다시 묻는다)
  await expect(chip).toBeHidden();
});

test('시간대 상세에서도 다른 매물을 결제 중이면 같은 창이 뜨고, [취소 후 예약하기]는 고른 서비스·시각으로 시간대 안에 매물을 잡아 예약 확인을 연다', async ({
  page,
  context,
  baseURL,
}) => {
  await signInAs(context, CUSTOMER, baseURL!);
  const [first] = await reservableSeedSlotIds();
  const windowId = await reservableSeedWindowId();
  expect(first, '예약할 수 있는 시드 매물').toBeDefined();
  expect(windowId, '지금 예약할 수 있는 시드 시간대').toBeDefined();

  await pressReserve(page, first);
  await expect(page).toHaveURL(new RegExp(`/checkout/${first}$`));

  // 시간대 상세: 처음 골라 둔 서비스의 첫 시작 시각 → [예약하기] → 결제 중인 첫 매물을 적은 창.
  // 폰은 결제 중 알약이 나타나면서 본문이 56px 내려가서, 그 순간에 누르면 빗나간다. 나타난 뒤에 누른다
  await page.goto(`/windows/${windowId}`);
  await expect(page.getByRole('button', { name: /^결제 중인 매물: / })).toBeVisible();
  const picker = page.getByRole('region', { name: '서비스와 시작 시각 고르기' });
  await picker.getByRole('group', { name: '시작 시각' }).locator('label').first().click();
  await page.getByRole('button', { name: '예약하기', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: '결제 중인 매물이 있어요' });
  await expect(dialog).toBeVisible();
  const held = await heldTexts(first);
  await expect(dialog).toContainText(held.title);
  await expect(dialog).toContainText(held.start);

  // [취소 후 예약하기]: 첫 매물을 풀고 시간대 안에 매물 한 칸을 만들어 잡은 뒤 그 예약 확인으로 간다
  await dialog.getByRole('button', { name: '취소 후 예약하기', exact: true }).click();
  await expect(page).toHaveURL(/\/checkout\/[0-9a-f-]{36}$/);
  await expect(page.getByRole('heading', { name: '예약 확인' })).toBeVisible();
  const heldSlotId = new URL(page.url()).pathname.split('/').at(-1)!;
  expect(heldSlotId).not.toBe(first);
  expect(await holderOf(heldSlotId)).toBe(CUSTOMER);
  expect(await holderOf(first)).toBeNull();
  const windowOfHeld = await withDb(async (sql) => {
    const [row] = await sql<{ window_id: string | null }[]>`
      select window_id from slots where id = ${heldSlotId}`;
    return row?.window_id ?? null;
  });
  expect(windowOfHeld, '시간대 안에서 만든 매물').toBe(windowId);
});
