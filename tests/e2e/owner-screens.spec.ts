import { randomBytes } from 'node:crypto';
import path from 'node:path';

import { expect, type Page, test } from '@playwright/test';

import { ownerInvitePath } from '@/server/auth/paths';
import { hashInviteToken } from '@/server/members/invite-token';

import { firstOpenDateKey } from './support/dates';
import { fakeStoredImages, problemsOn, screenRoutes } from './support/screen-problems';
import { insertOwnSlots, ownerShopId, removeOwnSlots, signInAs, withDb } from './support/seed';

// 원장님 화면을 모두 열어 브라우저 오류(빨간 Console 오류, 화면 오류)와 안 열린 사진이 없는지 본다(manual-check 91번, #1034).
// 다른 화면으로 넘어가거나 "찾을 수 없어요"가 나오면 그 화면을 본 것이 아니라서 실패로 본다. 화면을 열기만 하고 누르지 않는다.
// 새 원장님 화면(page.tsx)을 만들면 SCREENS에 그 화면을 열 계정과 주소를 더해야 통과한다.
// - 콘솔 화면은 시드 원장님 A, 디자이너만 여는 내 프로필은 시드 디자이너 지수
// - 샵이 없을 때의 화면(시작·가입·초대 받기·되살리기)은 샵에서 나간 시드 계정 noshop-c. 되살리기는 잠깐 탈퇴한 것으로 바꿔서 연다
// 매물·문의·공지·초대 링크는 넣고 끝나면 지운다. 역할마다 무엇이 보이는지는 owner-role-screens.spec.ts가 본다
const OWNER = 'owner-a';
const OWNER_EMAIL = 'owner-a@seed.test';
const DESIGNER = 'designer-jisu';
const SHOPLESS = 'noshop-c';
const SHOPLESS_EMAIL = 'noshop-c@seed.test';
const INVITE_OWNER_EMAIL = 'owner-l@seed.test';
const ADMIN_EMAIL = 'admin-a@seed.test';
const SCHEDULED_SLOT = 'E2E 화면 열기 게시예정';
const CANCELLED_SLOT = 'E2E 화면 열기 취소';
const NOTICE = 'E2E 화면 열기 공지';
const INQUIRY = 'E2E 화면 열기 문의';
const INVITE_TOKEN = randomBytes(32).toString('base64url');

const HOUR_MS = 60 * 60 * 1000;
/**
 * 화면은 열렸지만 보려던 것이 없거나 막힌 것.
 * E2E에는 카카오 지도 키가 없어서 샵 정보의 "지도를 불러오지 못했어요"는 늘 나온다. 그것만 뺀다
 */
const NOT_SHOWN =
  /찾을 수 없어요|접근 권한이 없어요|문제가 생겼어요|(?<!지도를 )불러오지 못했어요|고치거나 마감할 수 없어요|재등록할 수 없어요/;

type Ids = Record<'scheduled' | 'cancelled' | 'reservation' | 'notice' | 'inquiry', string>;
/** 화면을 열 계정. withdrawn은 noshop-c를 탈퇴한 것으로 바꾼 뒤 */
type Opener = typeof OWNER | typeof DESIGNER | typeof SHOPLESS | 'withdrawn';

/** 원장님 화면 주소와, 그 화면을 열 계정과 주소 */
const SCREENS: Record<string, { as: Opener; url: (ids: Ids) => string }> = {
  '/owner': { as: OWNER, url: () => '/owner' },
  '/owner/account': { as: OWNER, url: () => '/owner/account' },
  '/owner/account/history': { as: OWNER, url: () => '/owner/account/history' },
  '/owner/account/profile': { as: DESIGNER, url: () => '/owner/account/profile' },
  '/owner/inquiries': { as: OWNER, url: () => '/owner/inquiries' },
  '/owner/inquiries/[inquiryId]': {
    as: OWNER,
    url: (ids) => `/owner/inquiries/${ids.inquiry}`,
  },
  '/owner/inquiries/new': { as: OWNER, url: () => '/owner/inquiries/new' },
  '/owner/invite/[token]': { as: SHOPLESS, url: () => ownerInvitePath(INVITE_TOKEN) },
  '/owner/join': { as: SHOPLESS, url: () => '/owner/join' },
  '/owner/notices/[noticeId]': { as: OWNER, url: (ids) => `/owner/notices/${ids.notice}` },
  '/owner/notifications': { as: OWNER, url: () => '/owner/notifications' },
  '/owner/reservations/[reservationId]': {
    as: OWNER,
    url: (ids) => `/owner/reservations/${ids.reservation}`,
  },
  '/owner/restore': { as: 'withdrawn', url: () => '/owner/restore' },
  '/owner/schedule': { as: OWNER, url: () => '/owner/schedule' },
  '/owner/settings': { as: OWNER, url: () => '/owner/settings' },
  '/owner/settings/business': { as: OWNER, url: () => '/owner/settings/business' },
  '/owner/settings/designers': { as: OWNER, url: () => '/owner/settings/designers' },
  '/owner/settings/images': { as: OWNER, url: () => '/owner/settings/images' },
  '/owner/settings/menu': { as: OWNER, url: () => '/owner/settings/menu' },
  '/owner/settings/payout': { as: OWNER, url: () => '/owner/settings/payout' },
  '/owner/settings/shop': { as: OWNER, url: () => '/owner/settings/shop' },
  '/owner/settlements': { as: OWNER, url: () => '/owner/settlements' },
  '/owner/slots/[slotId]/edit': { as: OWNER, url: (ids) => `/owner/slots/${ids.scheduled}/edit` },
  '/owner/slots/[slotId]/relist': {
    as: OWNER,
    url: (ids) => `/owner/slots/${ids.cancelled}/relist`,
  },
  '/owner/slots/new': { as: OWNER, url: () => '/owner/slots/new' },
  '/owner/slots/partial-close': { as: OWNER, url: () => '/owner/slots/partial-close' },
  '/owner/start': { as: SHOPLESS, url: () => '/owner/start' },
  '/owner/stats': { as: OWNER, url: () => '/owner/stats' },
};

async function cleanUp() {
  await removeOwnSlots([SCHEDULED_SLOT, CANCELLED_SLOT]);
  await withDb(async (sql) => {
    await sql`delete from notices where title = ${NOTICE}`;
    await sql`delete from inquiries where body = ${INQUIRY}`;
    await sql`delete from shop_invites where token_hash = ${hashInviteToken(INVITE_TOKEN)}`;
    const shopless = () => sql`
      select o.id from owners o join auth.users u on u.id = o.user_id where u.email = ${SHOPLESS_EMAIL}`;
    await sql`delete from account_withdrawals where owner_id in (${shopless()})`;
    await sql`update owners set withdrawn_at = null where id in (${shopless()})`;
  });
}

test.beforeEach(cleanUp);
test.afterEach(cleanUp);

/** 원장님 A 샵에 상세 화면을 열 매물·문의·공지를 넣고, 샵 L의 매니저 초대 링크를 만든다 */
async function insertSamples(): Promise<Ids> {
  // 언제 돌려도 영업시간 안이고 등록할 수 있는 14일 안인 날(5일 뒤부터 처음 여는 날).
  // 이때 A 샵에는 날마다 11시·15시 시드 매물(150분까지)과 17시 30분 시간대가 있다. 재등록은 겹치면 막히고 같은 서비스는
  // 같은 시각에 하나만 넣을 수 있어서, 취소된 매물(첫 메뉴, 60분)은 14시, 게시예정 매물(150분)은 10시로 비켜서 넣는다
  const day = firstOpenDateKey(5);
  const hoursUntil = (time: string) =>
    (new Date(`${day}T${time}:00+09:00`).getTime() - Date.now()) / HOUR_MS;
  // insertOwnSlots는 그 뒤 처음 오는 정각으로 올린다. 1분 앞을 넘겨 꼭 그 정각이 되게 한다
  const [cancelled, scheduled] = await insertOwnSlots(OWNER_EMAIL, [
    { name: CANCELLED_SLOT, hoursLeft: hoursUntil('13:59') },
    { name: SCHEDULED_SLOT, hoursLeft: hoursUntil('09:59') },
  ]);
  return withDb(async (sql) => {
    await sql`
      update slots set status = 'scheduled', publish_at = start_at - interval '48 hours'
      where id = ${scheduled}`;
    await sql`update slots set status = 'cancelled' where id = ${cancelled}`;
    const [reservation] = await sql<{ id: string }[]>`
      select r.id from reservations r join slots s on s.id = r.slot_id
      where s.shop_id = (${ownerShopId(sql, OWNER_EMAIL)})
      order by s.start_at desc limit 1`;
    expect(reservation, '원장님 A 샵의 시드 예약').toBeDefined();
    const [notice] = await sql<{ id: string }[]>`
      insert into notices (title, body, audience, banner_ends_at, created_by)
      values (${NOTICE}, '화면을 여는 동안만 있는 공지예요.', 'owner', now() + interval '7 days',
        (select id from auth.users where email = ${ADMIN_EMAIL}))
      returning id`;
    const [inquiry] = await sql<{ id: string }[]>`
      insert into inquiries (owner_id, category, body)
      select owner_id, 'other', ${INQUIRY} from shops
      where id = (${ownerShopId(sql, OWNER_EMAIL)})
      returning id`;
    await sql`
      insert into shop_invites (shop_id, token_hash, designer_id, grant_manager, created_by, expires_at)
      select id, ${hashInviteToken(INVITE_TOKEN)}, null, true, owner_id, now() + interval '7 days'
      from shops where id = (${ownerShopId(sql, INVITE_OWNER_EMAIL)})`;
    return {
      scheduled,
      cancelled,
      reservation: reservation.id,
      notice: notice.id,
      inquiry: inquiry.id,
    };
  });
}

/** 샵이 없는 시드 계정을 방금 탈퇴한 것으로 바꾼다. 30일 안이라 되살리기 화면이 열린다 */
function withdrawShopless() {
  return withDb(async (sql) => {
    const [owner] = await sql<{ id: string; userId: string }[]>`
      update owners set withdrawn_at = now()
      where user_id = (select id from auth.users where email = ${SHOPLESS_EMAIL})
      returning id, user_id as "userId"`;
    await sql`
      insert into account_withdrawals (user_id, account_type, owner_id, withdrawn_at)
      values (${owner.userId}, 'owner', ${owner.id}, now())`;
  });
}

/** 그 계정으로 여는 화면을 차례로 열고 찾은 문제를 모은다 */
async function problemsAs(page: Page, opener: Opener, ids: Ids): Promise<string[]> {
  const problems: string[] = [];
  for (const { as, url: urlOf } of Object.values(SCREENS)) {
    if (as !== opener) continue;
    const url = urlOf(ids);
    problems.push(...(await problemsOn(page, url)));
    const opened = new URL(page.url()).pathname;
    if (opened !== url) problems.push(`${url} → ${opened}로 넘어감`);
    const message = page.getByText(NOT_SHOWN).filter({ visible: true });
    if ((await message.count()) > 0) {
      // 왜 막혔는지는 바로 아래 설명 줄에 있어서 같이 적는다
      const text = await message.first().locator('..').innerText();
      problems.push(`${url} → ${text.replace(/\s+/g, ' ')}`);
    }
  }
  return problems;
}

test('원장님 화면 목록에 모든 원장님 화면(page.tsx)이 있다', () => {
  const routes = screenRoutes(path.join(process.cwd(), 'src/app/owner'), '/owner');
  expect(routes.sort()).toEqual(Object.keys(SCREENS).sort());
});

test('원장님 화면을 모두 열면 빨간 오류와 안 열린 사진이 없다', async ({
  page,
  context,
  baseURL,
}) => {
  test.skip(
    test.info().project.name !== 'pc',
    '폰 배치는 5단계에서 본다. 지금은 PC에서 한 번만 연다',
  );
  test.setTimeout(240_000);
  const ids = await insertSamples();
  // E2E의 Supabase는 Storage를 꺼 두어서 올린 사진(시드 디자이너 사진)은 투리 그림으로 대신 보여 준다
  await fakeStoredImages(page);

  const problems: string[] = [];
  for (const opener of [OWNER, DESIGNER, SHOPLESS] as const) {
    await context.clearCookies();
    await signInAs(context, opener, baseURL!, { mode: 'owner' });
    problems.push(...(await problemsAs(page, opener, ids)));
  }
  // 되살리기는 탈퇴한 뒤에만 열린다. 로그인은 그대로 둔다
  await withdrawShopless();
  problems.push(...(await problemsAs(page, 'withdrawn', ids)));
  expect(problems).toEqual([]);
});
