// E2E 도우미: 시드 계정으로 로그인하기, 시드 매물 고르기, 시드 고객의 홀딩 정리.
// 모두 로컬 Supabase만 쓴다. 주소·키는 playwright.config.ts가 로컬인지 확인한 뒤 E2E_* 환경변수로 넘겨준다.

import { type BrowserContext, expect } from '@playwright/test';
import { createServerClient } from '@supabase/ssr';
import { createClient } from '@supabase/supabase-js';
import postgres from 'postgres';

import { HOLD_MINUTES } from '@/server/policy/slot-time';

import { DESIGNER_SEED_SHOP_KEYS } from '../../../scripts/seed-data.mjs';

/** 시드 계정(scripts/seed-data.mjs SEED_ACCOUNTS). 고객 A는 시드가 다른 매물 하나를 홀딩해 두므로 홀딩 흐름에는 B를 쓴다 */
export type SeedAccount =
  | 'customer-a'
  | 'customer-b'
  | 'customer-c'
  | 'owner-a'
  | 'owner-c'
  | 'owner-l'
  | 'designer-jisu'
  | 'noshop-c'
  | 'admin-a';

const HOUR = 60 * 60 * 1000;
const SEED_EMAIL_DOMAIN = 'seed.test';
/**
 * 디자이너 이름 비교용 시드 샵(m·n·o, 12/6)의 원장님. 같은 시간 묶음(다른 고객 결제 중·같은 시간 예약으로 마감)이 있어서
 * 아래 seedSlotIds가 고르는 시드 매물에서 뺀다. 고른 매물이 묶음 때문에 막혀 다른 흐름이 꼬이지 않게
 */
const DESIGNER_SHOP_OWNER_EMAILS = DESIGNER_SEED_SHOP_KEYS.map(
  (key) => `owner-${key}@${SEED_EMAIL_DOMAIN}`,
);
// src/server/auth/account-mode.ts ACCOUNT_MODE_COOKIE
const ACCOUNT_MODE_COOKIE = 'account_mode';

function env(name: string): string {
  const value = process.env[name];
  if (!value)
    throw new Error(
      `${name}이 없어요. E2E는 npm run test:e2e로 돌려요(playwright.config.ts가 넣어 준다).`,
    );
  return value;
}

function adminClient() {
  return createClient(env('E2E_SUPABASE_URL'), env('E2E_SUPABASE_SERVICE_ROLE_KEY'), {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

/** 테스트 준비·정리용 DB 접속. 테스트 하나가 끝나면 닫는다 */
export async function withDb<T>(run: (sql: postgres.Sql) => Promise<T>): Promise<T> {
  const sql = postgres(env('E2E_DATABASE_URL'), { max: 1, prepare: false, onnotice: () => {} });
  try {
    return await run(sql);
  } finally {
    await sql.end();
  }
}

/**
 * 시드 계정으로 로그인한 쿠키를 브라우저에 넣는다. scripts/pr-screenshot.mjs의 signIn과 같은 방식이다:
 * 관리 기능으로 로그인 링크를 만들고 바로 확인해서 세션 쿠키를 받는다(간편 로그인 화면은 로봇이 누르지 않는다, AUTH-07)
 * 고객 계정은 첫 로그인 안내(C-107)를 이미 본 것으로 해 둔다. 안내 창이 다른 흐름을 가리지 않게 하려는 것이다.
 * 안내가 저절로 뜨는지 보는 테스트만 onboardingSeen: false로 부른다.
 * 끝날 즈음 별점 모달(C-508)도 같은 이유로 그 고객의 예약 모두에 띄운 것으로 해 둔다. 모달을 보는 테스트만 ratingPromptSeen: false로 부른다.
 * 원장님 쪽으로 로그인하는 시드 고객도 같다. 그 탭에서 고객으로 바꾸면 창이 떠서 뒤의 글을 역할로 찾지 못한다(#1284)
 */
/**
 * 시드 원장님 샵 id를 고르는 조각. sql 안에 넣어 쓴다. 예: where shop_id = (${ownerShopId(sql, 'owner-a@seed.test')})
 * 원장님 E2E 여러 곳에 같은 모양으로 있던 것을 모았다(#759 리뷰, 12/7)
 */
export function ownerShopId(sql: postgres.Sql, ownerEmail: string) {
  return sql`
    select s.id from shops s
    join owners o on o.id = s.owner_id
    join auth.users u on u.id = o.user_id
    where u.email = ${ownerEmail}`;
}

export async function signInAs(
  context: BrowserContext,
  account: SeedAccount,
  baseURL: string,
  {
    onboardingSeen = true,
    ratingPromptSeen = true,
    mode = account.startsWith('owner')
      ? 'owner'
      : account.startsWith('admin')
        ? 'admin'
        : 'customer',
  }: {
    onboardingSeen?: boolean;
    ratingPromptSeen?: boolean;
    /** 어느 쪽으로 로그인할지. 기본은 계정 이름대로(owner-…는 원장님, admin-…은 운영자 쪽). 시드 고객 로그인을 원장님 쪽으로 열 때 'owner'(초대 받기, S-415) */
    mode?: 'customer' | 'owner' | 'admin';
  } = {},
) {
  const email = `${account}@${SEED_EMAIL_DOMAIN}`;
  const { data, error } = await adminClient().auth.admin.generateLink({ type: 'magiclink', email });
  if (error) throw new Error(`${account} 로그인 링크를 만들지 못했어요: ${error.message}`);

  const jar = new Map<string, string>();
  const client = createServerClient(env('E2E_SUPABASE_URL'), env('E2E_SUPABASE_ANON_KEY'), {
    cookies: {
      getAll: () => [...jar].map(([name, value]) => ({ name, value })),
      setAll: (list) => list.forEach(({ name, value }) => jar.set(name, value)),
    },
  });
  const verified = await client.auth.verifyOtp({
    type: 'magiclink',
    token_hash: data.properties.hashed_token,
  });
  if (verified.error)
    throw new Error(`${account}로 로그인하지 못했어요: ${verified.error.message}`);
  // 세션 쿠키는 로그인 확인 뒤 조금 늦게 쓰인다
  await expect.poll(() => jar.size, { message: '로그인 쿠키' }).toBeGreaterThan(0);

  if (mode === 'customer' || account.startsWith('customer')) {
    await setOnboardingSeen(account, onboardingSeen);
    await setRatingPromptSeen(account, ratingPromptSeen);
  }
  await context.addCookies([
    ...[...jar].map(([name, value]) => ({ name, value, url: baseURL })),
    { name: ACCOUNT_MODE_COOKIE, value: mode, url: baseURL },
  ]);
}

/** 시드 고객의 첫 로그인 안내(C-107) 본 시각을 남기거나(본 것) 비운다(아직 안 본 것) */
export async function setOnboardingSeen(account: SeedAccount, seen: boolean) {
  await withDb(async (sql) => {
    await sql`
      update customers
      set onboarding_seen_at = ${seen ? sql`coalesce(onboarding_seen_at, now())` : null}
      where user_id in (select id from auth.users where email = ${`${account}@${SEED_EMAIL_DOMAIN}`})`;
  });
}

/** 시드 고객 예약의 끝날 즈음 별점 모달(C-508)을 띄운 것으로 해 두거나(띄움) 비운다(아직 안 띄움) */
export async function setRatingPromptSeen(account: SeedAccount, seen: boolean) {
  await withDb(async (sql) => {
    await sql`
      update reservations
      set rating_prompt_shown_at = ${seen ? sql`coalesce(rating_prompt_shown_at, now())` : null}
      where customer_id in (
        select c.id from customers c join auth.users u on u.id = c.user_id
        where u.email = ${`${account}@${SEED_EMAIL_DOMAIN}`}
      )`;
  });
}

/** 시드 고객이 첫 로그인 안내를 봤는지 */
export async function onboardingSeenOf(account: SeedAccount): Promise<boolean> {
  return withDb(async (sql) => {
    const [row] = await sql<{ seen: boolean }[]>`
      select c.onboarding_seen_at is not null as seen
      from customers c join auth.users u on u.id = c.user_id
      where u.email = ${`${account}@${SEED_EMAIL_DOMAIN}`} and c.withdrawn_at is null`;
    return row?.seen ?? false;
  });
}

/**
 * 시드 샵의 게시중(게시 시각이 지나고 시작 전) 한 시술 매물 중 아무도 홀딩하지 않은 것(시작 시각 순).
 * minHoursLeft: 시작까지 이보다 많이 남은 것만. withNewCustomerOnly: 신규 고객 전용도 넣을지
 */
async function seedSlotIds({
  minHoursLeft,
  withNewCustomerOnly,
}: {
  minHoursLeft: number;
  withNewCustomerOnly: boolean;
}): Promise<string[]> {
  return withDb(async (sql) => {
    const rows = await sql<{ id: string }[]>`
      select s.id
      from slots s
      join shops sh on sh.id = s.shop_id
      join owners o on o.id = sh.owner_id
      join auth.users u on u.id = o.user_id
      where u.email like ${`%@${SEED_EMAIL_DOMAIN}`}
        and u.email not in ${sql(DESIGNER_SHOP_OWNER_EMAILS)}
        and sh.status = 'approved'
        and s.status in ('scheduled', 'published')
        and s.window_id is null
        and (${withNewCustomerOnly} or s.new_customer_only = false)
        and s.publish_at <= now()
        and s.start_at > now() + make_interval(hours => ${minHoursLeft})
        and (s.hold_customer_id is null or s.hold_expires_at <= now())
      order by s.start_at`;
    return rows.map((row) => row.id);
  });
}

/** 로그인하지 않은 손님에게 [예약하기]가 보이는 시드 매물(결제 중이 아닌 게시중 매물) */
export function openSeedSlotIds(): Promise<string[]> {
  return seedSlotIds({ minHoursLeft: 0, withNewCustomerOnly: true });
}

/**
 * 시드 고객이 지금 예약할 수 있는 시드 매물. 시작까지 7시간보다 많이 남았고(6시간 미만의 환불 불가 표시와 섞이지 않게),
 * 신규 고객 전용이 아니다(고객마다 보이는 매물이 다르다, C-306)
 */
export function reservableSeedSlotIds(): Promise<string[]> {
  return seedSlotIds({ minHoursLeft: 7, withNewCustomerOnly: false });
}

/**
 * 예약할 수 있고, 취소하면 70% 환불 구간(24시간 이상 남음, X-202)인 시드 매물(#592 2차).
 * 결제·취소하는 동안 24시간 아래로 내려가지 않게 25시간보다 많이 남은 것만 고른다
 */
export function refundableSeedSlotIds(): Promise<string[]> {
  return seedSlotIds({ minHoursLeft: 25, withNewCustomerOnly: false });
}

/** 이 매물을 지금 홀딩한 시드 고객(없거나 끝났으면 null) */
export async function holderOf(slotId: string): Promise<string | null> {
  return withDb(async (sql) => {
    const [row] = await sql<{ email: string | null }[]>`
      select u.email
      from slots s
      left join customers c on c.id = s.hold_customer_id
      left join auth.users u on u.id = c.user_id
      where s.id = ${slotId} and s.hold_expires_at > now()`;
    return row?.email?.replace(`@${SEED_EMAIL_DOMAIN}`, '') ?? null;
  });
}

/**
 * 시드 고객이 이 매물의 결제를 막 시작한 것처럼 지금부터 HOLD_MINUTES 동안 홀딩을 넣는다.
 * 화면이 열려 있는 사이 다른 손님이 먼저 결제를 시작한 경우를 만든다(C-404 고르는 창). 정리는 releaseHoldsOf
 */
export async function holdAs(account: SeedAccount, slotId: string) {
  await withDb(async (sql) => {
    await sql`
      update slots
      set hold_customer_id = (
            select c.id from customers c join auth.users u on u.id = c.user_id
            where u.email = ${`${account}@${SEED_EMAIL_DOMAIN}`}),
          hold_expires_at = now() + make_interval(mins => ${HOLD_MINUTES})
      where id = ${slotId}`;
  });
}

/**
 * 시드 샵의 지금 예약할 수 있는 시간대 하나(게시중, 끝까지 1시간 넘게 남음, 신규 고객 전용 아님, 시작 시각 순).
 * 디자이너 이름 비교용 시드 샵 m·n·o의 시간대는 seedSlotIds처럼 뺀다
 */
export async function reservableSeedWindowId(): Promise<string | undefined> {
  return withDb(async (sql) => {
    const [row] = await sql<{ id: string }[]>`
      select w.id
      from slot_windows w
      join shops sh on sh.id = w.shop_id
      join owners o on o.id = sh.owner_id
      join auth.users u on u.id = o.user_id
      where u.email like ${`%@${SEED_EMAIL_DOMAIN}`}
        and u.email not in ${sql(DESIGNER_SHOP_OWNER_EMAILS)}
        and sh.status = 'approved'
        and w.status = 'published'
        and w.publish_at <= now()
        and w.end_at > now() + interval '1 hour'
        and not w.new_customer_only
      order by w.start_at
      limit 1`;
    return row?.id;
  });
}

/** 테스트가 남긴 홀딩 정리(실패하거나 다시 돌 때 다음 테스트가 "이미 결제 중인 매물"에 막히지 않게) */
export async function releaseHoldsOf(account: SeedAccount) {
  await withDb(async (sql) => {
    await sql`
      update slots set hold_customer_id = null, hold_expires_at = null
      where hold_customer_id in (
        select c.id from customers c join auth.users u on u.id = c.user_id
        where u.email = ${`${account}@${SEED_EMAIL_DOMAIN}`}
      )`;
  });
}

/** 시드 계정에 방금 온 알림 한 줄을 넣는다. 끝나면 같은 key로 removeNotifications를 부른다 */
export async function insertNotification(
  account: SeedAccount,
  { key, title, accountType }: { key: string; title: string; accountType: 'customer' | 'owner' },
) {
  await withDb(
    (sql) => sql`
      insert into notifications (user_id, account_type, event, channel, dedupe_key, payload, status)
      select id, ${accountType}, 'reservation.confirmed', 'web_push', ${key},
        ${sql.json({ title, body: '', url: '/' })}, 'sent'
      from auth.users where email = ${`${account}@${SEED_EMAIL_DOMAIN}`}`,
  );
}

export async function removeNotifications(key: string) {
  await withDb((sql) => sql`delete from notifications where dedupe_key = ${key}`);
}

/** insertOwnSlots로 넣는 매물 하나 */
export type OwnSlot = {
  /** 매물에 적히는 서비스 이름. removeOwnSlots가 이 이름으로 찾아 지운다 */
  name: string;
  /** 시작까지 남은 시간. 그 뒤 처음 오는 정각에 시작한다. 비우면 23시간 */
  hoursLeft?: number;
};

/**
 * 테스트용 한 시술 매물(게시중, 30% 할인, 디자이너 없음)을 그 시드 샵에 넣고, 넣은 차례대로 매물 id를 돌려준다.
 * 시드 매물은 앞에서 도는 테스트가 써서 없을 수 있어서, 매물이 꼭 있어야 하거나 여러 개 있어야 하는 테스트가 쓴다.
 * 서비스는 그 샵의 보이는 메뉴를 차례로 돌려 쓴다(같은 서비스·같은 시작 시각의 매물은 하나만, S-110)
 */
export async function insertOwnSlots(
  ownerEmail: string,
  own: readonly OwnSlot[],
  { newCustomerOnly = false }: { newCustomerOnly?: boolean } = {},
): Promise<string[]> {
  return withDb(async (sql) => {
    const menus = await sql<
      {
        id: string;
        shopId: string;
        ownerUserId: string;
        serviceType: string;
        listPrice: number;
        minutes: number;
      }[]
    >`
      select m.id, m.shop_id as "shopId", o.user_id as "ownerUserId", m.service_type as "serviceType",
        m.list_price as "listPrice", m.duration_minutes as minutes
      from menus m
      join shops s on s.id = m.shop_id
      join owners o on o.id = s.owner_id
      where m.shop_id = (${ownerShopId(sql, ownerEmail)}) and m.hidden_at is null
      order by m.sort_order`;
    expect(menus.length, `${ownerEmail} 샵의 메뉴`).toBeGreaterThan(0);
    const rows = own.map(({ name, hoursLeft = 23 }, index) => {
      const menu = menus[index % menus.length];
      const startAt = new Date(Math.ceil((Date.now() + hoursLeft * HOUR) / HOUR) * HOUR);
      return {
        id: crypto.randomUUID(),
        shop_id: menu.shopId,
        menu_id: menu.id,
        service_type: menu.serviceType,
        menu_name: name,
        list_price: menu.listPrice,
        duration_minutes: menu.minutes,
        discount_rate: 30,
        sale_price: Math.floor((menu.listPrice * 70) / 100),
        new_customer_only: newCustomerOnly,
        start_at: startAt,
        end_at: new Date(startAt.getTime() + menu.minutes * 60 * 1000),
        publish_at: new Date(Date.now() - HOUR),
        status: 'published',
        created_by: menu.ownerUserId,
      };
    });
    await sql`insert into slots ${sql(rows)}`;
    return rows.map(({ id }) => id);
  });
}

/** insertOwnSlots로 넣은 매물을 이름으로 지운다. 실패해서 다시 돌 때 남은 것이 겹치지 않게 테스트 앞뒤로 부른다 */
export async function removeOwnSlots(names: readonly string[]) {
  await withDb((sql) => sql`delete from slots where menu_name in ${sql(names)}`);
}

/** 매물·시간대 서비스의 디자이너 이름과 디자이너(S-414). 같은 시간 묶음을 디자이너로 보므로 둘을 늘 같이 넣고 같이 비운다 */
export type DesignerValue = { designerName: string | null; designerId: string | null };

/**
 * 그 샵에 테스트용 디자이너 한 명을 숨긴 채로 만들어, 매물에 넣을 이름·디자이너로 돌려준다.
 * 숨긴 디자이너라 원장님 화면에서 고를 수 있는 목록과 이름 겹침 확인은 그대로다. 매물을 되돌린 뒤 removeTestDesigner로 지운다
 */
export async function addTestDesigner(
  shopId: string,
  name: string,
): Promise<{ designerName: string; designerId: string }> {
  return withDb(async (sql) => {
    const [row] = await sql<{ id: string }[]>`
      insert into designers (shop_id, name, sort_order, hidden_at)
      values (${shopId}, ${name}, 99, now())
      returning id`;
    return { designerName: name, designerId: row.id };
  });
}

export async function removeTestDesigner(designerId: string): Promise<void> {
  await withDb((sql) => sql`delete from designers where id = ${designerId}`);
}
