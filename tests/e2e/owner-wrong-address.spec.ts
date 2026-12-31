import { expect, type Page, test } from '@playwright/test';

import { newInviteToken } from '@/server/members/invite-token';

import { ownerShopId, signInAs, withDb } from './support/seed';

// 원장님이 주소의 번호를 바꿔서 연 경우 (#1034 95번, AUTH-33): 글자로 바꾸기, 몇 글자 지우기, 다른 샵의 번호 넣기.
// 번호가 들어가는 화면 여섯 개가 모두 찾을 수 없다는 안내와 돌아갈 버튼을 보여 주고, 다른 샵의 정보는 보이지 않는다.
// 다른 샵의 매물·예약은 시드 것을 읽기만 한다. 문의·공지·초대 링크는 DB로 넣고 끝나면 지운다.
// 디자이너가 자기 것이 아닌 예약을 여는 것은 owner-role-screens가 본다
const OWNER = 'owner-a';
const OWNER_EMAIL = 'owner-a@seed.test';
const INQUIRY_BODY = 'E2E 다른 샵의 문의 내용';
const NOTICE_TITLE = 'E2E 고객에게만 보이는 공지';

test.skip(
  ({ isMobile }) => isMobile,
  '원장님 화면의 폰 배치는 사이클 5단계에서 만들어서, 그 전까지 PC에서만 본다',
);

type WrongAddress = {
  /** 주소에서 번호 앞뒤 */
  path: (id: string) => string;
  /** 다른 샵의 것이거나 원장님에게 보이지 않는 것의 진짜 번호 */
  id: string;
  /** 그 번호를 열었을 때 보이면 안 되는 글 */
  secret: string;
  message: string;
  back: { name: string; href: string };
};

const DASHBOARD = { name: '대시보드로', href: '/owner' };
const inserted: { notice?: string; inquiry?: string; inviteHash?: string } = {};

test.afterEach(async () => {
  const { notice, inquiry, inviteHash } = { ...inserted };
  inserted.notice = inserted.inquiry = inserted.inviteHash = undefined;
  await withDb(async (sql) => {
    if (notice) await sql`delete from notices where id = ${notice}`;
    if (inquiry) await sql`delete from inquiries where id = ${inquiry}`;
    if (inviteHash) await sql`delete from shop_invites where token_hash = ${inviteHash}`;
  });
});

test.beforeEach(({ context, baseURL }) => signInAs(context, OWNER, baseURL!));

test('매물 수정 주소에 틀린 번호나 다른 샵 매물의 번호를 넣으면 찾을 수 없다는 안내와 돌아갈 버튼만 보인다', async ({
  page,
}) => {
  await expectNotFound(page, {
    path: (id) => `/owner/slots/${id}/edit`,
    ...(await otherShopSlot()),
    message: '매물을 찾을 수 없어요',
    back: DASHBOARD,
  });
});

test('재등록 주소에 틀린 번호나 다른 샵 매물의 번호를 넣으면 찾을 수 없다는 안내와 돌아갈 버튼만 보인다', async ({
  page,
}) => {
  await expectNotFound(page, {
    path: (id) => `/owner/slots/${id}/relist`,
    ...(await otherShopSlot()),
    message: '매물을 찾을 수 없어요',
    back: DASHBOARD,
  });
});

test('예약 상세 주소에 틀린 번호나 다른 샵 예약의 번호를 넣으면 찾을 수 없다는 안내와 돌아갈 버튼만 보이고, 손님 이름은 보이지 않는다', async ({
  page,
}) => {
  await expectNotFound(page, {
    path: (id) => `/owner/reservations/${id}`,
    ...(await otherShopReservation()),
    message: '예약을 찾을 수 없어요',
    back: DASHBOARD,
  });
});

test('문의 주소에 틀린 번호나 다른 샵 문의의 번호를 넣으면 찾을 수 없다는 안내와 돌아갈 버튼만 보이고, 문의 내용은 보이지 않는다', async ({
  page,
}) => {
  await expectNotFound(page, {
    path: (id) => `/owner/inquiries/${id}`,
    ...(await insertOtherInquiry()),
    message: '문의를 찾을 수 없어요',
    back: { name: '문의하기로', href: '/owner/inquiries' },
  });
});

test('공지 주소에 틀린 번호나 고객에게만 보이는 공지의 번호를 넣으면 찾을 수 없다는 안내와 돌아갈 버튼만 보인다', async ({
  page,
}) => {
  await expectNotFound(page, {
    path: (id) => `/owner/notices/${id}`,
    ...(await insertCustomerNotice()),
    message: '공지를 찾을 수 없어요',
    back: { name: '알림함으로', href: '/owner/notifications' },
  });
});

test('초대 받기 주소가 잘리거나 취소한 링크면 쓸 수 없다는 안내와 돌아갈 버튼만 보이고, 샵 이름은 보이지 않는다', async ({
  page,
}) => {
  await expectNotFound(page, {
    path: (id) => `/owner/invite/${id}`,
    ...(await insertCanceledInvite()),
    message: '이 링크는 쓸 수 없어요. 원장님께 새 링크를 받아 주세요',
    back: { name: '첫 화면으로', href: '/' },
  });
});

/** 글자로 바꾼 번호, 끝의 네 글자를 지운 번호, 진짜 번호로 차례로 연다 */
async function expectNotFound(page: Page, { path, id, secret, message, back }: WrongAddress) {
  for (const wrong of ['가나다', id.slice(0, -4), id]) {
    const address = path(wrong);
    await test.step(address, async () => {
      await page.goto(address);
      await expect(page.getByText(message, { exact: true })).toBeVisible();
      await expect(page.getByRole('link', { name: back.name, exact: true })).toHaveAttribute(
        'href',
        back.href,
      );
      await expect(page.getByText(secret)).toHaveCount(0);
    });
  }
}

/** 다른 샵의 매물. 재등록 화면이 여는 취소된 매물이 있으면 그것을 고른다 */
async function otherShopSlot() {
  const [row] = await withDb(
    (sql) => sql<{ id: string; secret: string }[]>`
      select id, menu_name as secret from slots
      where shop_id <> (${ownerShopId(sql, OWNER_EMAIL)})
      order by status = 'cancelled' desc, id limit 1`,
  );
  expect(row, '다른 샵의 시드 매물').toBeDefined();
  return row;
}

async function otherShopReservation() {
  const [row] = await withDb(
    (sql) => sql<{ id: string; secret: string }[]>`
      select r.id, c.name as secret
      from reservations r
      join slots s on s.id = r.slot_id
      join customers c on c.id = r.customer_id
      where s.shop_id <> (${ownerShopId(sql, OWNER_EMAIL)})
      order by r.id limit 1`,
  );
  expect(row, '다른 샵의 시드 예약').toBeDefined();
  return row;
}

async function insertOtherInquiry() {
  const [{ id }] = await withDb(
    (sql) => sql<{ id: string }[]>`
      insert into inquiries (owner_id, category, body)
      select s.owner_id, 'other', ${INQUIRY_BODY} from shops s
      where s.id <> (${ownerShopId(sql, OWNER_EMAIL)})
      order by s.id limit 1
      returning id`,
  );
  inserted.inquiry = id;
  return { id, secret: INQUIRY_BODY };
}

/** 고객에게만 보이는 공지. 띠는 이미 끝난 것으로 넣어 다른 화면에 뜨지 않게 한다 */
async function insertCustomerNotice() {
  const [{ id }] = await withDb(
    (sql) => sql<{ id: string }[]>`
      insert into notices (title, body, audience, banner_ends_at, created_by)
      values (${NOTICE_TITLE}, 'E2E 본문', 'customer', now(),
        (select id from profiles where is_admin order by created_at limit 1))
      returning id`,
  );
  inserted.notice = id;
  return { id, secret: NOTICE_TITLE };
}

/** 다른 샵이 만들었다가 취소한 매니저 초대 링크 */
async function insertCanceledInvite() {
  const { token, tokenHash } = newInviteToken();
  const shopName = await withDb(async (sql) => {
    const [shop] = await sql<{ id: string; ownerId: string; name: string }[]>`
      select id, owner_id as "ownerId", name from shops
      where id <> (${ownerShopId(sql, OWNER_EMAIL)})
      order by id limit 1`;
    await sql`
      insert into shop_invites
        (shop_id, token_hash, designer_id, grant_manager, created_by, expires_at, canceled_at)
      values (${shop.id}, ${tokenHash}, null, true, ${shop.ownerId}, now() + interval '7 days', now())`;
    return shop.name;
  });
  inserted.inviteHash = tokenHash;
  return { id: token, secret: shopName };
}
