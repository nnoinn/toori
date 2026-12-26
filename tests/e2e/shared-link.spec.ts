import { expect, type Page, test } from '@playwright/test';

import {
  holdAs,
  insertOwnSlots,
  releaseHoldsOf,
  removeOwnSlots,
  reservableSeedSlotIds,
  signInAs,
} from './support/seed';

// 공유받은 매물 링크나 열어 둔 화면에서 [예약하기]를 눌렀는데 바로 예약할 수 없을 때(손 점검 32·34·35번, #1012).
// 막는 규칙은 DB 테스트가 보고, 여기서는 왜 안 되는지나 갈 길이 화면에 보이는지 본다.
// 매물은 직접 넣고 앞뒤로 지운다(시드 매물은 앞에서 도는 테스트가 써서 없을 수 있다)
const OWN_NAMES = ['E2E 공유 링크 1', 'E2E 공유 링크 2'];

test.beforeEach(() => removeOwnSlots(OWN_NAMES));
test.afterEach(() => removeOwnSlots(OWN_NAMES));

const reserveButton = (page: Page) => page.getByRole('button', { name: '예약하기', exact: true });

/** [예약하기]를 눌러 고객 로그인 화면까지. 화면이 막 열려 아직 동작하기 전에 누르면 클릭이 사라질 때가 있어서 열릴 때까지 다시 누른다 */
async function reserveToLogin(page: Page, slotId: string) {
  await expect(async () => {
    if (await reserveButton(page).isVisible()) await reserveButton(page).click({ timeout: 1000 });
    await expect(page).toHaveURL(new RegExp(`/login\\?mode=customer&next=%2Fslots%2F${slotId}$`), {
      timeout: 3000,
    });
  }).toPass();
}

test('신규 고객 전용 매물: 로그인하지 않고 [예약하기]를 누른 뒤 그 샵을 이용한 적 있는 손님으로 로그인하면, 예약되지 않고 매물 목록으로 가는 길이 보인다', async ({
  page,
  context,
  baseURL,
}) => {
  // 시드 고객 B는 원장님 D 샵을 이용한 적이 있다(scripts/seed-data.mjs)
  const [slotId] = await insertOwnSlots('owner-d@seed.test', [{ name: OWN_NAMES[0] }], {
    newCustomerOnly: true,
  });
  await page.goto(`/slots/${slotId}`);
  await reserveToLogin(page, slotId);

  // 로그인을 마치면 보던 매물(next)로 돌아온다
  await signInAs(context, 'customer-b', baseURL!);
  await page.goto(`/slots/${slotId}`);
  await expect(page.getByText('매물을 찾을 수 없어요', { exact: true })).toBeVisible();
  await expect(page.getByRole('link', { name: '매물 목록 보기' })).toHaveAttribute(
    'href',
    '/home/list',
  );
  await expect(reserveButton(page)).toHaveCount(0);
});

test('원장님으로 로그인한 브라우저: [예약하기]를 누르면 고객으로 계속하라고 안내하고, 누르면 보던 매물로 돌아온다', async ({
  page,
  context,
  baseURL,
}) => {
  await signInAs(context, 'customer-b', baseURL!, { mode: 'owner' });
  const [slotId] = await reservableSeedSlotIds();
  expect(slotId, '예약할 수 있는 시드 매물').toBeDefined();
  await page.goto(`/slots/${slotId}`);
  await reserveToLogin(page, slotId);
  await expect(page.getByRole('radio', { name: '고객', exact: true })).toBeChecked();

  await page.getByRole('button', { name: '고객으로 계속하기' }).click();
  await expect(page).toHaveURL(new RegExp(`/slots/${slotId}$`));
  await expect(reserveButton(page)).toBeEnabled();
});

test('같은 시간 매물: 열어 둔 사이 다른 손님이 같은 시간의 다른 매물을 결제하기 시작했으면, 막고 다른 고객이 결제 중이라고 알린다', async ({
  page,
  context,
  baseURL,
}) => {
  // 디자이너가 비어 있는 매물은 그 샵의 같은 시간 매물과 모두 묶인다(S-110)
  const [taken, mine] = await insertOwnSlots(
    'owner-g@seed.test',
    OWN_NAMES.map((name) => ({ name })),
  );
  await signInAs(context, 'customer-c', baseURL!);
  try {
    await page.goto(`/slots/${mine}`);
    await expect(reserveButton(page)).toBeEnabled();

    await holdAs('customer-b', taken);
    const blocked = page.getByRole('button', { name: '다른 고객이 결제 중이에요' });
    await expect(async () => {
      if (await reserveButton(page).isVisible()) await reserveButton(page).click({ timeout: 1000 });
      await expect(blocked).toBeDisabled({ timeout: 3000 });
    }).toPass();
    await expect(page).toHaveURL(new RegExp(`/slots/${mine}$`));
  } finally {
    await releaseHoldsOf('customer-b');
    await releaseHoldsOf('customer-c');
  }
});
