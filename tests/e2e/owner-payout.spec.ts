import { expect, type Page, test } from '@playwright/test';

import { LOST_REPLY, loseNextReply } from './support/lost-reply';
import { ownerShopId, signInAs, withDb } from './support/seed';

// 매장 설정 > 정산 계좌 등록 → 바꾸기(#23 원장님 E2E 9번 흐름, S-107, #163·#213·#295, SETTLE-06).
// 시드 원장님은 정산 계좌 없이 만들어져서(#213) 처음 등록부터 바꾸기까지 한 번에 본다.
// 저장은 서버가 트랜잭션 안에서 계좌(암호화)와 변경 기록을 같이 남긴다(change-account.ts). DB 테스트는 접속 하나로 돌아서
// 트랜잭션 접속에만 있는 문제(#699 같은)는 E2E에서만 보인다.
// 계좌번호·예금주는 가짜 시험 값이다(레포가 공개라 진짜 값을 쓰지 않는다). 테스트 앞뒤로 원장님 A의 계좌·변경 기록·계좌 알림을 지워
// 시드 상태(계좌 없음)로 돌려놓는다
const OWNER = 'owner-a';
const OWNER_EMAIL = 'owner-a@seed.test';
const FIRST = { bankCode: '004', bank: 'KB국민은행', number: '11122233344455', holder: '김투리' };
const SECOND = { bankCode: '088', bank: '신한은행', number: '9988776655', holder: '김투리' };

// 원장님 화면의 폰 배치는 사이클 5단계에서 만들어서, 그 전까지 PC에서만 본다(#592 3차 폰 크기 실행에서 건너뛴다)
test.skip(
  ({ isMobile }) => isMobile,
  '원장님 화면의 폰 배치는 사이클 5단계에서 만들어서, 그 전까지 PC에서만 본다',
);

test.beforeEach(clearOwnerPayout);
test.afterEach(clearOwnerPayout);

test('정산 계좌를 등록하고 바꾸면 확인 창에서만 계좌번호 전체를 보여 주고, 저장한 뒤에는 뒷자리만 보이며 바꿀 때마다 변경 기록과 알림이 남는다', async ({
  page,
  context,
  baseURL,
}) => {
  // 1. 원장님 A → 매장 설정 → 정산 계좌. 계좌가 없어서 등록 칸이 바로 열리고, 돌아갈 계좌가 없어 [취소]가 없다(#213)
  await signInAs(context, OWNER, baseURL!);
  await page.goto('/owner/settings');
  await page.getByRole('link', { name: /^정산 계좌/ }).click();
  await expect(page).toHaveURL(/\/owner\/settings\/payout$/);
  await expect(page.getByText('등록된 정산 계좌가 없어요')).toBeVisible();
  await expect(page.getByText('정산 계좌 등록', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: '취소', exact: true })).toHaveCount(0);

  // 2. 계좌번호가 8자리보다 짧으면 저장 전에 막는다(business-fields.ts, 8~16자리)
  await fillAccount(page, { ...FIRST, number: '1234567' });
  await page.getByRole('button', { name: '저장', exact: true }).click();
  await expect(page.getByText('계좌번호를 숫자로 입력해 주세요(8~16자리)')).toBeVisible();
  await expect(page.getByRole('dialog')).toHaveCount(0);

  // 3. 처음 등록: 확인 창에 은행·계좌번호 전체·예금주 → [맞아요, 등록하기] → 등록 문구, 화면에는 뒷자리만(#163, SETTLE-06)
  await fillAccount(page, FIRST);
  // 연결이 끊긴 채 누르면 확인 창만 닫히고 적은 계좌는 남는다. 연결된 뒤 다시 누르면 등록된다(ERR-05)
  await page.getByRole('button', { name: '저장', exact: true }).click();
  await context.setOffline(true);
  await confirmAccount(page, FIRST, '맞아요, 등록하기');
  await expect(
    page.getByText('결과를 받지 못했어요. 연결을 확인하고 다시 눌러 주세요'),
  ).toBeVisible();
  await expect(page.getByLabel('계좌번호', { exact: true })).toHaveValue(FIRST.number);
  await context.setOffline(false);
  await page.getByRole('button', { name: '저장', exact: true }).click();
  await confirmAccount(page, FIRST, '맞아요, 등록하기');
  await expect(page.getByText('정산 계좌를 등록했어요')).toBeVisible();
  await expectCurrentAccount(page, FIRST);

  // 4. [계좌 바꾸기] → 빈 칸, 이번에는 [취소]가 있다. 확인 창에서 [다시 고치기]면 저장하지 않고 지금 계좌 그대로다
  await page.getByRole('button', { name: '계좌 바꾸기', exact: true }).click();
  await expect(page.getByText('새 정산 계좌', { exact: true })).toBeVisible();
  await expect(page.getByLabel('계좌번호', { exact: true })).toHaveValue('');
  await expect(page.getByRole('button', { name: '취소', exact: true })).toBeVisible();
  await fillAccount(page, SECOND);
  await page.getByRole('button', { name: '저장', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: '이 계좌가 맞나요?' });
  await dialog.getByRole('button', { name: '다시 고치기', exact: true }).click();
  await expect(dialog).toBeHidden();
  await expectCurrentAccount(page, FIRST);
  expect(await savedAccount(), '[다시 고치기]는 저장하지 않는다').toMatchObject({
    bankCode: FIRST.bankCode,
  });

  // 5. 다시 [저장] → [맞아요, 바꾸기] → 바꾼 문구, 새 계좌 뒷자리만
  await page.getByRole('button', { name: '저장', exact: true }).click();
  await confirmAccount(page, SECOND, '맞아요, 바꾸기');
  await expect(page.getByText('정산 계좌를 바꿨어요')).toBeVisible();
  await expectCurrentAccount(page, SECOND);

  // 6. 새로 열어도 새 계좌 뒷자리만 보이고, 두 계좌번호 전체는 화면 어디에도 없다
  await page.reload();
  await expectCurrentAccount(page, SECOND);
  await expectNoFullNumber(page, FIRST.number);

  // 7. DB: 새 은행·뒷자리·예금주, 계좌번호는 암호문으로만(번호가 그대로 들어 있지 않다, SETTLE-06)
  const saved = await savedAccount();
  expect(saved).toMatchObject({
    bankCode: SECOND.bankCode,
    accountLast4: SECOND.number.slice(-4),
    accountHolder: SECOND.holder,
  });
  expect(saved?.accountNumberEncrypted, '계좌번호 암호문').toBeTruthy();
  expect(saved?.accountNumberEncrypted).not.toContain(SECOND.number);

  // 변경 기록은 바꿀 때마다 은행·뒷자리만 남는다. 첫 등록은 바꾸기 전 계좌가 없다(#295, #213)
  expect(await accountChanges()).toEqual([
    {
      previousBankCode: null,
      previousAccountLast4: null,
      bankCode: FIRST.bankCode,
      accountLast4: FIRST.number.slice(-4),
      changedByEmail: OWNER_EMAIL,
    },
    {
      previousBankCode: FIRST.bankCode,
      previousAccountLast4: FIRST.number.slice(-4),
      bankCode: SECOND.bankCode,
      accountLast4: SECOND.number.slice(-4),
      changedByEmail: OWNER_EMAIL,
    },
  ]);

  // 원장님에게 바꿀 때마다 알림 하나(응답 뒤에 따로 저장되므로 기다린다). 은행·뒷자리는 넣지 않는다(alerts.ts)
  await expect
    .poll(() => payoutAlerts(), { message: '정산 계좌 알림' })
    .toEqual([
      {
        title: '정산 계좌가 바뀌었어요',
        body: '직접 바꾸지 않았다면 바로 문의해 주세요',
        url: '/owner/settings/payout',
      },
      {
        title: '정산 계좌가 바뀌었어요',
        body: '직접 바꾸지 않았다면 바로 문의해 주세요',
        url: '/owner/settings/payout',
      },
    ]);
});

test('계좌를 바꿨는데 답만 끊기면 새 계좌와 바꿨다는 문구가 보이고, 바꾸지 못했으면 지금 계좌를 그대로 두고 [취소]하면 안내도 사라진다', async ({
  page,
  context,
  baseURL,
}) => {
  await signInAs(context, OWNER, baseURL!);
  await page.goto('/owner/settings/payout');
  await fillAccount(page, FIRST);
  await page.getByRole('button', { name: '저장', exact: true }).click();
  await confirmAccount(page, FIRST, '맞아요, 등록하기');
  await expect(page.getByText('정산 계좌를 등록했어요')).toBeVisible();

  // 1. 서버까지 가지 못했다: 지금 계좌는 그대로고 적은 계좌가 남는다. [취소]하면 다시 누르라는 안내도 사라진다
  await page.getByRole('button', { name: '계좌 바꾸기', exact: true }).click();
  await fillAccount(page, SECOND);
  await page.getByRole('button', { name: '저장', exact: true }).click();
  await context.setOffline(true);
  await confirmAccount(page, SECOND, '맞아요, 바꾸기');
  await expect(page.getByText(LOST_REPLY)).toBeVisible();
  await context.setOffline(false);
  await expect(page.getByLabel('계좌번호', { exact: true })).toHaveValue(SECOND.number);
  await expectCurrentAccount(page, FIRST);
  await page.getByRole('button', { name: '취소', exact: true }).click();
  await expect(page.getByText(LOST_REPLY)).toHaveCount(0);
  expect((await savedAccount())?.accountLast4).toBe(FIRST.number.slice(-4));

  // 2. 서버는 바꿨는데 답만 끊겼다: 화면을 새로 읽어 새 계좌를 보여 주고, 다시 누르라는 안내는 남지 않는다(SETTLE-30)
  await page.getByRole('button', { name: '계좌 바꾸기', exact: true }).click();
  await fillAccount(page, SECOND);
  await page.getByRole('button', { name: '저장', exact: true }).click();
  await loseNextReply(page, '/owner/settings/payout');
  await confirmAccount(page, SECOND, '맞아요, 바꾸기');
  await expect(page.getByText('정산 계좌를 바꿨어요')).toBeVisible();
  await expect(page.getByText(LOST_REPLY)).toHaveCount(0);
  await expectCurrentAccount(page, SECOND);
  expect((await savedAccount())?.accountLast4).toBe(SECOND.number.slice(-4));
});

/** 등록·바꾸기 칸에 은행·예금주·계좌번호를 넣는다 */
async function fillAccount(page: Page, account: { bank: string; number: string; holder: string }) {
  await page.getByLabel('은행', { exact: true }).selectOption({ label: account.bank });
  await page.getByLabel('예금주', { exact: true }).fill(account.holder);
  await page.getByLabel('계좌번호', { exact: true }).fill(account.number);
}

/** 저장 전 확인 창: 은행·계좌번호 전체·예금주를 보여 주고 누르면 저장한다(#163) */
async function confirmAccount(
  page: Page,
  account: { bank: string; number: string; holder: string },
  confirmLabel: string,
) {
  const dialog = page.getByRole('dialog', { name: '이 계좌가 맞나요?' });
  await expect(dialog).toContainText(account.bank);
  await expect(dialog).toContainText(account.number);
  await expect(dialog).toContainText(account.holder);
  await dialog.getByRole('button', { name: confirmLabel, exact: true }).click();
  await expect(dialog).toBeHidden();
}

/** '지금 정산 계좌' 카드: 은행·****뒷자리·예금주만 보이고 계좌번호 전체는 없다 */
async function expectCurrentAccount(
  page: Page,
  account: { bank: string; number: string; holder: string },
) {
  await expect(page.getByText('지금 정산 계좌', { exact: true })).toBeVisible();
  await expect(page.getByText(`****${account.number.slice(-4)}`, { exact: true })).toBeVisible();
  await expect(page.getByRole('definition').filter({ hasText: account.bank })).toBeVisible();
  await expectNoFullNumber(page, account.number);
}

/** 화면 글자 어디에도 계좌번호 전체가 없다(입력 칸 값은 글자에 들어가지 않는다) */
async function expectNoFullNumber(page: Page, number: string) {
  await expect(page.locator('body')).not.toContainText(number);
}

/** 원장님 A 샵에 저장된 정산 계좌 */
async function savedAccount() {
  const [row] = await withDb(
    (sql) => sql<
      {
        bankCode: string;
        accountLast4: string;
        accountHolder: string | null;
        accountNumberEncrypted: string | null;
      }[]
    >`
      select bank_code as "bankCode", account_last4 as "accountLast4",
        account_holder as "accountHolder", account_number_encrypted as "accountNumberEncrypted"
      from payout_accounts where shop_id = (${ownerShopId(sql, OWNER_EMAIL)})`,
  );
  return row;
}

/** 원장님 A 샵의 정산 계좌 변경 기록(오래된 것부터, 바꾼 사람 이메일 포함) */
async function accountChanges() {
  const rows = await withDb(
    (sql) => sql<
      {
        previousBankCode: string | null;
        previousAccountLast4: string | null;
        bankCode: string;
        accountLast4: string;
        changedByEmail: string;
      }[]
    >`
      select c.previous_bank_code as "previousBankCode",
        c.previous_account_last4 as "previousAccountLast4",
        c.bank_code as "bankCode", c.account_last4 as "accountLast4", u.email as "changedByEmail"
      from payout_account_changes c
      join auth.users u on u.id = c.changed_by
      where c.shop_id = (${ownerShopId(sql, OWNER_EMAIL)})
      order by c.created_at`,
  );
  return [...rows];
}

/** 원장님 A가 받은 정산 계좌 알림(제목·본문·주소, 오래된 것부터) */
async function payoutAlerts() {
  const rows = await withDb(
    (sql) => sql<{ title: string; body: string; url: string }[]>`
      select n.payload->>'title' as title, n.payload->>'body' as body, n.payload->>'url' as url
      from notifications n
      join auth.users u on u.id = n.user_id
      where u.email = ${OWNER_EMAIL} and n.dedupe_key like 'payout_account.changed:owner:%'
      order by n.created_at`,
  );
  return [...rows];
}

/** 원장님 A의 정산 계좌·변경 기록·계좌 알림을 지워 시드 상태(계좌 없음, #213)로 돌려놓는다 */
async function clearOwnerPayout() {
  await withDb(async (sql) => {
    await sql`
      delete from notifications
      where dedupe_key like 'payout_account.changed:owner:%'
        and user_id = (select id from auth.users where email = ${OWNER_EMAIL})`;
    await sql`delete from payout_account_changes where shop_id = (${ownerShopId(sql, OWNER_EMAIL)})`;
    await sql`delete from payout_accounts where shop_id = (${ownerShopId(sql, OWNER_EMAIL)})`;
  });
}
