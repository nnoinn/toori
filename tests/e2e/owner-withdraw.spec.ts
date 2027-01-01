import { expect, type Locator, type Page, test } from '@playwright/test';

import { ownerShopId, signInAs, withDb } from './support/seed';

// 원장님 탈퇴와 되살리기(#154, AUTH-17·AUTH-20). 내 계정 > [원장님 탈퇴]를 누르면 서버가 먼저 탈퇴할 수 있는지 보고,
// 막는 이유(여기서는 손님이 결제 중인 매물)가 있으면 이유만 보여 준다. 이유가 없어지면 확인 창 두 번 뒤 탈퇴하고,
// 판매 전 매물을 '계정 탈퇴로 일괄 마감'한 뒤 로그아웃한다. 30일 안에 같은 로그인으로 원장님 화면에 들어오면 되살리기 화면이 나오고,
// [계정 되살리기]를 누르면 샵이 탈퇴 전 상태(승인)로 돌아온다. 탈퇴 때 마감한 매물은 돌아오지 않는다.
// 매물이 없는 시드 원장님 L(샘플 헤어 정왕, scripts/seed-data.mjs)에 테스트가 판매 전 매물 하나를 넣는다.
// 샵 L은 다른 원장님 E2E도 쓴다. E2E는 하나씩 차례로 돌아서(playwright.config.ts workers 1) 겹치지 않지만,
// 튜토리얼 E2E는 샵 L에 매물이 하나도 없어야 해서 넣은 매물은 끝나면 지우고, 중간에 실패해도 원장님 L을 탈퇴 전으로 돌린다
const OWNER = 'owner-l';
const OWNER_EMAIL = 'owner-l@seed.test';
// 결제 중인 손님. 끝나면 매물째 지우므로 누구여도 된다(매물 수정 E2E와 같은 B)
const CUSTOMER_EMAIL = 'customer-b@seed.test';
const MENU = '커트';
const RATE = 30;
const MINUTE_MS = 60 * 1000;
const HOUR_MS = 60 * MINUTE_MS;
// 매물은 시작 48시간 전부터 게시한다(S-204). 시작을 30시간 뒤로 잡아 이미 게시중인 매물로 넣는다
const PUBLISH_BEFORE_MS = 48 * HOUR_MS;
const START_AFTER_MS = 30 * HOUR_MS;
// 손님 결제 중(홀딩)은 10분이다(C-404)
const HOLD_MS = 10 * MINUTE_MS;

// 화면 문구(src/app/owner/(console)/account/withdrawal-steps.ts, src/server/accounts/withdrawal-texts.ts,
// src/app/owner/restore/restore-rules.ts)
const TEXT = {
  button: '원장님 탈퇴',
  blockedTitle: '지금은 탈퇴할 수 없어요',
  heldReason: /손님이 결제 중인 매물이 1건 있어요/,
  close: '닫기',
  noticeTitle: '원장님 탈퇴',
  noSlotsBack: '계정을 되살려도 탈퇴할 때 마감한 매물은 돌아오지 않아요',
  customerKept: '고객 계정은 그대로예요',
  staffEnds: '디자이너·매니저의 샵 연결도 끝나요',
  next: '다음',
  confirmTitle: '정말 탈퇴할까요?',
  confirmDescription: '판매 전 매물·시간대 1개를 마감하고, 바로 로그아웃돼요.',
  confirm: '탈퇴하기',
  restoreTitle: '탈퇴한 계정이 있어요',
  restore: '계정 되살리기',
  restoreNote: /탈퇴할 때 마감한 매물과 꺼진 푸시 알림은 돌아오지 않아요/,
  closedByWithdrawal: '계정 탈퇴로 일괄 마감',
} as const;

// 원장님 화면의 폰 배치는 사이클 5단계에서 만들어서, 그 전까지 PC에서만 본다(#592 3차 폰 크기 실행에서 건너뛴다)
test.skip(
  ({ isMobile }) => isMobile,
  '원장님 화면의 폰 배치는 사이클 5단계에서 만들어서, 그 전까지 PC에서만 본다',
);

/** 이 테스트가 넣은 매물 id. 끝나면 지운다 */
let slotId: string | null = null;

test.afterEach(async () => {
  const id = slotId;
  slotId = null;
  await withDb(async (sql) => {
    // 중간에 실패해서 탈퇴한 채로 남았어도 원장님 L을 탈퇴 전(승인된 샵)으로 돌리고, 이 테스트가 남긴 탈퇴 기록을 지운다
    const [owner] = await sql<{ id: string }[]>`
      select o.id from owners o join auth.users u on u.id = o.user_id where u.email = ${OWNER_EMAIL}`;
    if (owner) {
      await sql`update owners set withdrawn_at = null where id = ${owner.id}`;
      await sql`update shops set status = 'approved' where owner_id = ${owner.id} and status = 'withdrawn'`;
      await sql`delete from account_withdrawals where owner_id = ${owner.id}`;
    }
    if (id) await sql`delete from slots where id = ${id}`;
  });
});

test('원장님 탈퇴는 손님이 결제 중이면 막히고, 탈퇴하면 판매 전 매물을 마감하고 로그아웃하며, 다시 들어와 되살리면 샵이 돌아오고 마감한 매물은 그대로다', async ({
  page,
  context,
  baseURL,
}) => {
  slotId = await insertHeldSlot();
  await signInAs(context, OWNER, baseURL!);

  // 1. 손님이 결제 중인 매물이 있으면 탈퇴할 수 없고, 이유만 보여 준다. 결제 중은 기다리면 풀려서 바로가기가 없다(AUTH-17)
  await page.goto('/owner/account');
  const withdrawButton = page.getByRole('button', { name: TEXT.button });
  await clickUntilDialog(page, withdrawButton);
  const blocked = page.getByRole('dialog');
  await expect(blocked.getByRole('heading', { name: TEXT.blockedTitle })).toBeVisible();
  await expect(blocked).toContainText(TEXT.heldReason);
  await expect(blocked.getByRole('link'), '결제 중에는 가 볼 화면이 없다').toHaveCount(0);
  // 창 오른쪽 위 X도 이름이 "닫기"다(공통 창, 내용 뒤에 붙는다). 먼저 나오는 창 아래 [닫기]를 누른다(owner-agreed-cancel.spec.ts와 같다)
  await blocked.getByRole('button', { name: TEXT.close, exact: true }).first().click();
  await expect(blocked).toBeHidden();
  expect(await withdrawalState(), '막혔으면 아무것도 바뀌지 않는다').toEqual({
    shopStatus: 'approved',
    ownerWithdrawn: false,
    slot: { status: 'published', closeReason: null },
    withdrawals: [],
  });

  // 이유 창을 둔 채 다른 화면에 갔다 오면 창은 닫혀 있다. 그사이 이유가 없어졌을 수 있어서 다시 누르면 새로 확인한다(AUTH-36).
  // 위에서 창을 연 화면에서 메뉴로 옮겨 간다. goto로 연 직후에는 화면이 동작하기 전이라 메뉴를 누르면 페이지가 통째로 새로 열리고,
  // 그러면 창이 남는 잘못을 못 잡는다(확인용 브랜치에서 통과해 버렸다)
  const settlements = page.getByRole('heading', { name: '정산 내역', exact: true, level: 1 });
  await page.getByRole('link', { name: '정산', exact: true }).first().click();
  await expect(settlements).toBeVisible();
  await page.getByRole('link', { name: '내 계정', exact: true }).first().click();
  await expect(page).toHaveURL(/\/owner\/account$/);
  await clickUntilDialog(page, withdrawButton);
  await expect(blocked).toContainText(TEXT.heldReason);
  await page.goBack();
  await expect(settlements).toBeVisible();
  await page.goForward();
  await expect(settlements).toBeHidden();
  await expect(withdrawButton).toBeVisible();
  await expect(blocked).toHaveCount(0);

  // 2. 결제가 끝나면(홀딩이 풀리면) 탈퇴할 수 있다. 첫째 창은 탈퇴하면 어떻게 되는지,
  //    둘째 창은 마감할 판매 전 매물 수를 알려 준다. 원장님 L은 같은 로그인에 고객 계정이 없어서 고객 계정 줄이 없다
  await withDb(
    (sql) => sql`
    update slots set hold_customer_id = null, hold_expires_at = null where id = ${slotId}`,
  );
  await clickUntilDialog(page, withdrawButton);
  const notice = page.getByRole('dialog');
  await expect(notice.getByRole('heading', { name: TEXT.noticeTitle })).toBeVisible();
  await expect(notice).toContainText(TEXT.noSlotsBack);
  await expect(notice).not.toContainText(TEXT.customerKept);
  // 연결된 디자이너·매니저 계정이 없는 샵이라 그 연결 이야기를 하지 않는다
  await expect(notice).not.toContainText(TEXT.staffEnds);
  await notice.getByRole('button', { name: TEXT.next }).click();
  const confirm = page.getByRole('dialog');
  await expect(confirm.getByRole('heading', { name: TEXT.confirmTitle })).toBeVisible();
  await expect(confirm).toContainText(TEXT.confirmDescription);

  // 3. [탈퇴하기]: 로그아웃처럼 첫 화면으로 간다. 판매 전 매물은 '계정 탈퇴'로 마감되고, 샵은 탈퇴, 탈퇴 기록에 탈퇴 전 샵 상태가 남는다
  await confirm.getByRole('button', { name: TEXT.confirm }).click();
  await expect(page).toHaveURL(new URL('/', baseURL).href);
  expect(await withdrawalState(), '탈퇴한 뒤').toEqual({
    shopStatus: 'withdrawn',
    ownerWithdrawn: true,
    slot: { status: 'closed', closeReason: 'account_withdrawal' },
    withdrawals: [{ shopStatusBefore: 'approved', closedSlotCount: 1, restored: false }],
  });
  // 로그아웃돼서 원장님 화면은 로그인으로 보낸다
  await page.goto('/owner/account');
  await expect(page).toHaveURL(/\/login/);

  // 4. 30일 안에 같은 로그인으로 원장님 화면에 들어오면 새로 가입하지 못하고 되살리기 화면이 나온다(AUTH-20)
  await signInAs(context, OWNER, baseURL!);
  await page.goto('/owner');
  await expect(page).toHaveURL(/\/owner\/restore$/);
  await expect(page.getByText(TEXT.restoreTitle)).toBeVisible();
  await expect(page.getByText(TEXT.restoreNote)).toBeVisible();

  // 5. [계정 되살리기]: 원장님 대시보드로 가고, 샵은 탈퇴 전 상태(승인)로 돌아온다. 마감한 매물은 그대로 마감이다
  await clickUntilUrl(page, page.getByRole('button', { name: TEXT.restore }), /\/owner$/);
  expect(await withdrawalState(), '되살린 뒤').toEqual({
    shopStatus: 'approved',
    ownerWithdrawn: false,
    slot: { status: 'closed', closeReason: 'account_withdrawal' },
    withdrawals: [{ shopStatusBefore: 'approved', closedSlotCount: 1, restored: true }],
  });

  // 6. 내 계정 이력에 그 매물이 '계정 탈퇴로 일괄 마감'으로 남는다
  await page.goto('/owner/account/history');
  await expect(page.getByText(TEXT.closedByWithdrawal).first()).toBeVisible();
});

test('탈퇴나 되살리기가 됐는데 답만 끊기면 못 했다고 하지 않고 지금 상태의 화면으로 간다', async ({
  page,
  context,
  baseURL,
}) => {
  await signInAs(context, OWNER, baseURL!);

  // 1. 탈퇴는 됐는데 답만 끊긴 때: 내 계정에 머물지 않고 되살리기 화면(로그아웃까지 됐으면 로그인 화면)으로 간다
  await page.goto('/owner/account');
  await clickUntilDialog(page, page.getByRole('button', { name: TEXT.button }));
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('button', { name: TEXT.next }).click();
  await expect(dialog.getByRole('heading', { name: TEXT.confirmTitle })).toBeVisible();
  await loseNextReply(page, '**/owner/account*');
  await dialog.getByRole('button', { name: TEXT.confirm }).click();
  await expect(page).toHaveURL(/\/(owner\/restore|login)(\?|$)/);
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect((await withdrawalState()).ownerWithdrawn, '탈퇴는 됐다').toBe(true);

  // 2. 되살리기는 됐는데 답만 끊긴 때: 원장님 화면으로 간다
  await signInAs(context, OWNER, baseURL!);
  await page.goto('/owner');
  const restore = page.getByRole('button', { name: TEXT.restore });
  await expect(restore).toBeEnabled();
  await loseNextReply(page, '**/owner/restore*');
  await clickUntilUrl(page, restore, /\/owner$/);
  await expect(page.getByRole('heading', { name: '대시보드', level: 1 })).toBeVisible();
  expect((await withdrawalState()).ownerWithdrawn, '되살려졌다').toBe(false);
});

/** 다음 저장 요청 한 번은 서버까지 가고 답만 끊긴다 */
async function loseNextReply(page: Page, url: string) {
  let lost = false;
  await page.route(url, async (route) => {
    if (lost || route.request().method() !== 'POST') return route.fallback();
    lost = true;
    await route.fetch();
    await route.abort();
  });
}

/**
 * 버튼을 눌러 창이 뜰 때까지 다시 누른다. 화면이 막 열려 버튼이 아직 동작하기 전에 누르면 클릭이 사라질 때가 있다
 * (이 E2E의 첫 GitHub 실행에서 서버에 확인 요청이 가지 않았다. guide.spec.ts와 같다). 창이 이미 떠 있으면 누르지 않는다
 */
async function clickUntilDialog(page: Page, button: Locator) {
  const dialog = page.getByRole('dialog');
  await expect(async () => {
    if (!(await dialog.isVisible())) await button.click({ timeout: 2_000 });
    await expect(dialog).toBeVisible({ timeout: 2_000 });
  }).toPass({ timeout: 15_000 });
}

/** 버튼을 눌러 그 주소로 갈 때까지 다시 누른다(위와 같은 이유, owner-inquiry.spec.ts와 같다) */
async function clickUntilUrl(page: Page, button: Locator, url: RegExp) {
  await expect(async () => {
    if (!url.test(page.url())) await button.click({ timeout: 2_000 });
    await expect(page).toHaveURL(url, { timeout: 2_000 });
  }).toPass({ timeout: 15_000 });
}

/** 샵 L에 손님 B가 결제 중인 게시중 매물 하나를 넣는다(시작 30시간 뒤, 메뉴 '커트') */
async function insertHeldSlot(): Promise<string> {
  const now = Date.now();
  return withDb(async (sql) => {
    const [shop] = await sql<{ id: string; ownerUserId: string }[]>`
      select s.id, o.user_id as "ownerUserId"
      from shops s join owners o on o.id = s.owner_id
      where s.id = (${ownerShopId(sql, OWNER_EMAIL)})`;
    expect(shop, '시드 원장님 L의 샵').toBeDefined();
    const [menu] = await sql<
      { id: string; serviceType: string; name: string; listPrice: number; minutes: number }[]
    >`
      select id, service_type as "serviceType", name, list_price as "listPrice",
        duration_minutes as minutes
      from menus where shop_id = ${shop.id} and name = ${MENU} and hidden_at is null`;
    expect(menu, `샵 L의 시드 메뉴 ${MENU}`).toBeDefined();
    const [customer] = await sql<{ id: string }[]>`
      select c.id from customers c join auth.users u on u.id = c.user_id
      where u.email = ${CUSTOMER_EMAIL}`;
    expect(customer, '시드 고객 B').toBeDefined();

    const startAt = new Date(Math.ceil((now + START_AFTER_MS) / HOUR_MS) * HOUR_MS);
    const id = crypto.randomUUID();
    await sql`insert into slots ${sql({
      id,
      shop_id: shop.id,
      menu_id: menu.id,
      service_type: menu.serviceType,
      menu_name: menu.name,
      list_price: menu.listPrice,
      duration_minutes: menu.minutes,
      discount_rate: RATE,
      // 할인가는 정가 × (1 − 할인율)을 그대로(원 미만 버림, S-203)
      sale_price: Math.floor((menu.listPrice * (100 - RATE)) / 100),
      new_customer_only: false,
      start_at: startAt,
      end_at: new Date(startAt.getTime() + menu.minutes * MINUTE_MS),
      publish_at: new Date(startAt.getTime() - PUBLISH_BEFORE_MS),
      status: 'published',
      hold_customer_id: customer.id,
      hold_expires_at: new Date(now + HOLD_MS),
      created_by: shop.ownerUserId,
    })}`;
    return id;
  });
}

type WithdrawalState = {
  shopStatus: string;
  ownerWithdrawn: boolean;
  slot: { status: string; closeReason: string | null };
  withdrawals: { shopStatusBefore: string; closedSlotCount: number; restored: boolean }[];
};

/** 원장님 L의 샵 상태, 계정 탈퇴 여부, 넣은 매물 상태, 탈퇴 기록 */
async function withdrawalState(): Promise<WithdrawalState> {
  return withDb(async (sql) => {
    const [owner] = await sql<{ id: string; withdrawn: boolean; shopStatus: string }[]>`
      select o.id, o.withdrawn_at is not null as withdrawn, s.status as "shopStatus"
      from owners o
      join auth.users u on u.id = o.user_id
      join shops s on s.owner_id = o.id
      where u.email = ${OWNER_EMAIL}`;
    const [slot] = await sql<{ status: string; closeReason: string | null }[]>`
      select status, close_reason as "closeReason" from slots where id = ${slotId}`;
    const withdrawals = await sql<WithdrawalState['withdrawals']>`
      select shop_status_before as "shopStatusBefore", closed_slot_count as "closedSlotCount",
        restored_at is not null as restored
      from account_withdrawals where owner_id = ${owner.id} and account_type = 'owner'
      order by withdrawn_at`;
    return {
      shopStatus: owner.shopStatus,
      ownerWithdrawn: owner.withdrawn,
      slot: { ...slot },
      withdrawals: [...withdrawals],
    };
  });
}
