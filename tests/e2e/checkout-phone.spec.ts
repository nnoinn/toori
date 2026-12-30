import { expect, test } from '@playwright/test';

import { insertOwnSlots, releaseHoldsOf, removeOwnSlots, signInAs, withDb } from './support/seed';

// 예약 확인의 휴대폰 번호(C-401, #183, HOLD-23). 예약한 샵은 저장된 번호를 받으므로 저장된 번호로만 결제할 수 있다.
// 저장 규칙은 단위 테스트(phone-save-rules.test.ts)가 보고, 여기서는 번호가 없는 손님이 화면에서 채우면 결제가 열리는지 본다.
// 시드 고객 C의 번호를 비워 두고 시작하고, 끝나면 처음 번호로 되돌린다. 매물은 넣어서 쓰고 앞뒤로 지운다
const CUSTOMER = 'customer-c';
const EMAIL = `${CUSTOMER}@seed.test`;
const SLOT = 'E2E 번호를 채우고 결제할 매물';

let originalPhone: string | null = null;

test.beforeEach(async () => {
  originalPhone = await savedPhone();
  await cleanUp();
});

test.afterEach(async () => {
  await setPhone(originalPhone);
  await cleanUp();
});

test('번호가 없는 손님은 예약 확인에서 휴대폰 번호를 끝까지 적어 저장해야 결제할 수 있고, 번호를 고치는 동안에는 다시 잠긴다', async ({
  page,
  context,
  baseURL,
}) => {
  await setPhone(null);
  await signInAs(context, CUSTOMER, baseURL!);
  const [slotId] = await insertOwnSlots('owner-g@seed.test', [{ name: SLOT }]);
  await page.goto(`/slots/${slotId}`);
  // 화면이 막 열려 아직 동작하기 전에 누르면 누름이 사라질 때가 있어서 예약 확인이 열릴 때까지 다시 누른다
  const reserve = page.getByRole('button', { name: '예약하기', exact: true });
  await expect(async () => {
    if (await reserve.isVisible()) await reserve.click({ timeout: 1000 });
    await expect(page).toHaveURL(new RegExp(`/checkout/${slotId}$`), { timeout: 3000 });
  }).toPass();

  // 필수 동의를 다 해도 번호가 없으면 결제할 수 없고, 왜 막혔는지 버튼 아래에 적혀 있다
  const contact = page.getByRole('region', { name: '연락처' });
  const phone = contact.getByRole('textbox', { name: '휴대폰 번호' });
  const pay = page.getByRole('button', { name: /원 결제하기$/ });
  const locked = page.getByText('휴대폰 번호가 저장되면 결제할 수 있어요.');
  await expect(phone).toHaveValue('');
  await page
    .getByRole('checkbox', { name: /^\(필수\) 예약자 정보를 .+에 제공하는 데 동의해요$/ })
    .check();
  await page.getByRole('checkbox', { name: '(필수) 환불 규정을 확인했고 동의해요' }).check();
  await expect(locked).toBeVisible();
  await expect(pay).toBeDisabled();

  // 덜 적고 칸을 벗어나면 알려 주고 저장하지 않는다
  await phone.fill('0100000');
  await phone.blur();
  await expect(contact.getByRole('alert')).toContainText('휴대폰 번호를 확인해 주세요');
  expect(await savedPhone()).toBeNull();
  await expect(pay).toBeDisabled();

  // 끝까지 적으면 [저장]을 누르지 않아도 저장되고 결제가 열린다
  await phone.fill('01000000044');
  await expect(phone).toHaveValue('010-0000-0044');
  await expect(contact).toContainText('저장했어요');
  expect(await savedPhone()).toBe('010-0000-0044');
  await expect(locked).toBeHidden();
  await expect(pay).toBeEnabled();

  // 고치는 동안에는 칸의 번호가 저장된 번호와 달라서 다시 잠기고, 저장된 번호로 되돌리면 열린다
  await phone.fill('0100000');
  await expect(locked).toBeVisible();
  await expect(pay).toBeDisabled();
  await phone.fill('01000000044');
  await expect(locked).toBeHidden();
  await expect(pay).toBeEnabled();
  expect(await savedPhone()).toBe('010-0000-0044');
});

function savedPhone(): Promise<string | null> {
  return withDb(async (sql) => {
    const [row] = await sql<{ phone: string | null }[]>`
      select c.phone from customers c join auth.users u on u.id = c.user_id where u.email = ${EMAIL}`;
    return row.phone;
  });
}

async function setPhone(phone: string | null) {
  await withDb(
    (sql) => sql`
      update customers set phone = ${phone}
      where user_id = (select id from auth.users where email = ${EMAIL})`,
  );
}

/** [예약하기]로 잡은 매물은 홀딩 기록(X-305)이 가리켜서 기록을 먼저 지운다 */
async function cleanUp() {
  await releaseHoldsOf(CUSTOMER);
  await withDb(
    (sql) => sql`
      delete from slot_hold_logs
      where slot_id in (select id from slots where menu_name = ${SLOT})`,
  );
  await removeOwnSlots([SLOT]);
}
