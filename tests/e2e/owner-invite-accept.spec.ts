import { randomBytes } from 'node:crypto';

import { expect, test } from '@playwright/test';

import { loginPath, ownerInvitePath } from '@/server/auth/paths';
import { hashInviteToken } from '@/server/members/invite-token';

import { ownerShopId, signInAs, withDb } from './support/seed';

// 초대 받기 화면 /owner/invite/[토큰] (S-415 '초대 받기', MEMBER-02·03 화면, #795).
// - 원장님 쪽 계정이 없는 사람: 샵 이름·역할을 보고 이름·휴대폰 번호·필수 동의를 넣어 [이 샵에 들어가기].
//   동의를 빼면 들어가지 않는다. 들어가면 그 디자이너에 연결되고 원장님에게 '…님이 들어왔어요' 알림이 간다. 쓴 링크는 다시 쓸 수 없다
// - 디자이너로 들어오면 바로 내 디자이너 프로필 단계: 원장님이 적어 둔 직급·소개가 채워져 있고, 고쳐서 저장하면 원장님 화면(12/20, MEMBER-03·DESIGNER-08).
//   사진도 고를 수 있고 본인 사진이라 동의 체크칸은 없다. E2E의 Supabase는 Storage를 꺼 두어서 실제로 올리지는 않고 고르고 빼는 것까지 본다
//   (올린 경로 확인·예전 사진 지우기는 account/profile/actions.test.ts, 저장은 designer-store.db.test.ts)
// - 매니저로만 들어오면 프로필 단계 없이 바로 원장님 화면
// - 고객으로 로그인한 사람: "지금은 손님 계정으로 들어와 있어요"와 받는 쪽 안내 → [원장님 쪽으로 로그인]은 로그아웃 뒤 원장님 쪽 로그인 화면(돌아올 곳은 이 초대)
// 링크를 연 사람은 시드 고객 C의 로그인이다(원장님 쪽 계정이 없다). 초대는 입점이 승인된 시드 원장님 L(샘플 헤어 정왕)의 디자이너로 DB에서 만든다.
// 링크 주소는 만든 직후에만 알 수 있어서(#899) 테스트가 토큰을 만들고 그 해시를 넣는다.
// 받으며 만든 원장님 쪽 계정·연결·동의·알림과 더한 디자이너·링크(매니저만 초대 링크 포함, 샵 L에 다른 초대는 없다)는 앞뒤로 지운다
const OWNER_EMAIL = 'owner-l@seed.test';
const GUEST = 'customer-c';
const GUEST_EMAIL = 'customer-c@seed.test';
const DESIGNER = 'E2E 받기 수아';
// 받을 때 넣는 이름. 지울 때 이 이름의 원장님 쪽 계정만 지운다(시드 데이터를 건드리지 않게)
const NAME = 'E2E 받는 사람';

test.skip(
  ({ isMobile }) => isMobile,
  '원장님 화면의 폰 배치는 사이클 5단계에서 만들어서, 그 전까지 PC에서만 본다',
);

async function cleanUp() {
  await withDb(async (sql) => {
    const guestUser = () => sql`select id from auth.users where email = ${GUEST_EMAIL}`;
    const guestOwner = () =>
      sql`select id from owners where user_id = (${guestUser()}) and name = ${NAME}`;
    const shop = () => sql`${ownerShopId(sql, OWNER_EMAIL)}`;
    await sql`
      delete from notifications
      where dedupe_key in (
        select 'member.joined:owner:' || id from shop_members where owner_id in (${guestOwner()}))`;
    // 샵 연결은 직접 지울 수 없어서(S-415) 아래에서 계정(owners)을 지울 때 같이 지워진다
    await sql`
      delete from shop_invites
      where shop_id = (${shop()})
        and (designer_id is null
          or designer_id in (select id from designers where shop_id = (${shop()}) and name = ${DESIGNER}))`;
    await sql`
      delete from terms_agreements
      where user_id = (${guestUser()}) and account_type = 'owner'
        and exists (${guestOwner()})`;
    await sql`delete from owners where id in (${guestOwner()})`;
    await sql`delete from designers where shop_id = (${shop()}) and name = ${DESIGNER}`;
  });
}

test.beforeEach(cleanUp);
test.afterEach(cleanUp);

// 1×1 PNG. 고르면 브라우저가 줄여 미리 보여 준다
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64',
);

/** 원장님이 디자이너에 적어 둔 직급·소개. 프로필 단계에 채워져 있어야 한다 */
const OWNER_TITLE = '주니어';
const OWNER_INTRO = 'E2E 원장님이 적은 소개';

/**
 * 샵 L에 디자이너를 더하고 그 디자이너의 초대 링크(7일)를 만든다. 링크를 열 토큰을 돌려준다.
 * managerOnly면 디자이너 없이 매니저만 초대하는 링크를 만든다(designerId는 null)
 */
async function makeInvite({ managerOnly = false } = {}): Promise<{
  token: string;
  shopName: string;
  designerId: string | null;
}> {
  const token = randomBytes(32).toString('base64url');
  return withDb(async (sql) => {
    const [shop] = await sql<{ id: string; name: string; ownerId: string }[]>`
      select s.id, s.name, s.owner_id as "ownerId"
      from shops s where s.id = (${ownerShopId(sql, OWNER_EMAIL)})`;
    let designerId: string | null = null;
    if (!managerOnly) {
      const [designer] = await sql<{ id: string }[]>`
        insert into designers (shop_id, name, title, intro, sort_order)
        values (${shop.id}, ${DESIGNER}, ${OWNER_TITLE}, ${OWNER_INTRO}, 98)
        returning id`;
      designerId = designer.id;
    }
    await sql`
      insert into shop_invites (shop_id, token_hash, designer_id, grant_manager, created_by, expires_at)
      values (${shop.id}, ${hashInviteToken(token)}, ${designerId}, ${managerOnly}, ${shop.ownerId},
        now() + interval '7 days')`;
    return { token, shopName: shop.name, designerId };
  });
}

test('원장님 쪽 계정이 없는 사람이 이름·번호·동의를 넣고 들어가면 그 디자이너로 연결되고, 쓴 링크는 다시 쓸 수 없다', async ({
  page,
  context,
  baseURL,
}) => {
  const invite = await makeInvite();
  await signInAs(context, GUEST, baseURL!, { mode: 'owner' });

  // 1. 링크를 열면 샵 이름과 들어갈 역할(어느 디자이너인지)이 보인다
  await page.goto(ownerInvitePath(invite.token));
  await expect(page.getByRole('heading', { name: '샵 초대' })).toBeVisible();
  await expect(page.getByText(invite.shopName, { exact: true })).toBeVisible();
  await expect(page.getByText(`디자이너 ${DESIGNER}`, { exact: true })).toBeVisible();

  // 2. 이름·번호만 넣고 누르면 동의를 받기 전에는 들어가지 않는다
  await page.getByRole('textbox', { name: '이름' }).fill(NAME);
  await page.getByRole('textbox', { name: '휴대폰 번호' }).fill('01012345678');
  await page.getByRole('button', { name: '이 샵에 들어가기' }).click();
  await expect(page.getByText('필수 항목에 모두 동의해 주세요')).toBeVisible();
  await expect(page).toHaveURL(new RegExp(`${ownerInvitePath(invite.token)}$`));

  // 3. 전체 동의 → [이 샵에 들어가기] → 디자이너라서 내 디자이너 프로필 단계
  await page.getByRole('checkbox', { name: '전체 동의' }).check();
  await expect(page.getByRole('checkbox', { name: /서브관리자 이용 조건 동의/ })).toBeChecked();
  await page.getByRole('button', { name: '이 샵에 들어가기' }).click();
  await expect(page).toHaveURL(/\/owner\/account\/profile\?welcome=1$/);
  await expect(page.getByRole('heading', { name: '내 디자이너 프로필' })).toBeVisible();
  await expect(
    page.getByText('샵에 들어왔어요. 손님에게 보일 내 프로필을 정해 주세요'),
  ).toBeVisible();

  // 4. 원장님이 적어 둔 직급·소개가 채워져 있고, 이름은 고치는 칸이 없다. 고쳐서 저장하면 원장님 화면
  const title = page.getByRole('textbox', { name: '직급 (선택)' });
  const intro = page.getByRole('textbox', { name: '소개 (선택)' });
  await expect(title).toHaveValue(OWNER_TITLE);
  await expect(intro).toHaveValue(OWNER_INTRO);
  await expect(page.getByRole('textbox', { name: '이름' })).toHaveCount(0);

  // 사진을 고르면 미리 보이고, 본인 사진이라 원장님 창의 동의 체크칸은 없다. [사진 빼기]로 되돌린다
  await page
    .getByLabel('디자이너 사진 고르기')
    .setInputFiles({ name: 'me.png', mimeType: 'image/png', buffer: PNG });
  await expect(page.getByRole('img', { name: '새로 고른 사진' })).toBeVisible();
  await expect(page.getByRole('button', { name: '사진 바꾸기', exact: true })).toBeVisible();
  await expect(page.getByRole('checkbox')).toHaveCount(0);
  await page.getByRole('button', { name: '사진 빼기', exact: true }).click();
  await expect(page.getByRole('img', { name: '새로 고른 사진' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: '사진 고르기', exact: true })).toBeVisible();

  await title.fill('실장');
  await intro.fill('E2E 펌을 잘해요');
  // 연결이 끊긴 채 저장하면 고친 값을 두고 안내한다(ERR-05). 다시 연결해 누르면 저장된다
  const saveAndStart = page.getByRole('button', { name: '저장하고 시작하기' });
  await context.setOffline(true);
  await saveAndStart.click();
  await expect(
    page.getByText('결과를 받지 못했어요. 연결을 확인하고 다시 눌러 주세요'),
  ).toBeVisible();
  await expect(title).toHaveValue('실장');
  await expect(intro).toHaveValue('E2E 펌을 잘해요');
  await context.setOffline(false);
  await saveAndStart.click();
  await expect(page).toHaveURL(/\/owner$/);
  const saved = await withDb(async (sql) => {
    const [row] = await sql<{ name: string; title: string; intro: string }[]>`
      select name, title, intro from designers where id = ${invite.designerId!}`;
    return row;
  });
  expect(saved).toEqual({ name: DESIGNER, title: '실장', intro: 'E2E 펌을 잘해요' });

  // 5. 그 디자이너에 연결됐고(매니저 아님) 링크는 쓴 것으로 남는다. 원장님에게 알림이 간다
  const joined = await withDb(async (sql) => {
    const [row] = await sql<{ memberId: string; isManager: boolean; used: boolean }[]>`
      select m.id as "memberId", m.is_manager as "isManager",
        (select used_at is not null from shop_invites where designer_id = ${invite.designerId!}) as used
      from shop_members m
      join owners o on o.id = m.owner_id
      where m.designer_id = ${invite.designerId!} and m.ended_at is null and o.name = ${NAME}`;
    return row;
  });
  expect(joined).toMatchObject({ isManager: false, used: true });
  await expect
    .poll(
      () =>
        withDb(async (sql) => {
          const [row] = await sql<{ title: string }[]>`
            select payload->>'title' as title from notifications
            where dedupe_key = ${`member.joined:owner:${joined.memberId}`}`;
          return row?.title ?? null;
        }),
      { message: '원장님에게 간 들어왔어요 알림' },
    )
    .toBe(`${NAME}님이 들어왔어요`);

  // 6. 같은 링크를 다시 열면(카카오톡에 남은 링크) 새 링크를 받으라고 하지 않고, 들어와 있으니 원장님 화면으로 가게 한다(MEMBER-27)
  await page.goto(ownerInvitePath(invite.token));
  await expect(page.getByText('지금 계정은 이미 샵에 들어와 있어요')).toBeVisible();
  await expect(page.getByText(/새 링크를 받아 주세요/)).toHaveCount(0);
  await page.getByRole('link', { name: '원장님 화면으로' }).click();
  await expect(page).toHaveURL(/\/owner$/);
});

test('고객으로 로그인해 있으면 원장님 쪽으로 로그인하라고 안내하고, 로그아웃 뒤 이 초대로 돌아오는 원장님 쪽 로그인 화면으로 보낸다', async ({
  page,
  context,
  baseURL,
}) => {
  const invite = await makeInvite();
  await signInAs(context, GUEST, baseURL!);

  // 쓸 수 없는 링크(없는 링크와 같은 안내)는 샵에 들어와 있지 않으면 새 링크를 받으라고 안내한다
  await page.goto(ownerInvitePath(randomBytes(32).toString('base64url')));
  await expect(
    page.getByText('이 링크는 쓸 수 없어요. 원장님께 새 링크를 받아 주세요'),
  ).toBeVisible();

  const path = ownerInvitePath(invite.token);
  await page.goto(path);
  await expect(page.getByText('지금은 손님 계정으로 들어와 있어요')).toBeVisible();
  await expect(
    page.getByText('샵 초대는 원장님 쪽 계정으로 받아요. 디자이너·매니저도 이쪽이에요'),
  ).toBeVisible();
  await expect(page.getByText(/손님 계정과 예약은 그대로예요/)).toBeVisible();
  await expect(page.getByRole('button', { name: '이 샵에 들어가기' })).toHaveCount(0);

  await page.getByRole('button', { name: '원장님 쪽으로 로그인' }).click();
  // loginPath('owner', path)와 같은 곳: 원장님 쪽이 골라져 있고 로그인하면 이 초대로 돌아온다
  const expected = new URL(loginPath('owner', path), baseURL);
  await expect(page).toHaveURL(
    (url) =>
      url.pathname === expected.pathname &&
      url.searchParams.get('mode') === 'owner' &&
      url.searchParams.get('next') === path,
  );
});

test('매니저로만 초대받아 들어가면 프로필 단계 없이 바로 원장님 화면으로 간다', async ({
  page,
  context,
  baseURL,
}) => {
  const invite = await makeInvite({ managerOnly: true });
  await signInAs(context, GUEST, baseURL!, { mode: 'owner' });

  await page.goto(ownerInvitePath(invite.token));
  await expect(page.getByText('매니저', { exact: true })).toBeVisible();
  await page.getByRole('textbox', { name: '이름' }).fill(NAME);
  await page.getByRole('textbox', { name: '휴대폰 번호' }).fill('01012345678');
  await page.getByRole('checkbox', { name: '전체 동의' }).check();
  await page.getByRole('button', { name: '이 샵에 들어가기' }).click();
  await expect(page).toHaveURL(/\/owner$/);

  const joined = await withDb(async (sql) => {
    const [row] = await sql<{ isManager: boolean; designerId: string | null }[]>`
      select m.is_manager as "isManager", m.designer_id as "designerId"
      from shop_members m
      join owners o on o.id = m.owner_id
      where m.shop_id = (${ownerShopId(sql, OWNER_EMAIL)}) and m.ended_at is null and o.name = ${NAME}`;
    return row;
  });
  expect(joined).toEqual({ isManager: true, designerId: null });
});
