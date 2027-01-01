// 개발 DB에 시드 데이터를 넣는다 (연결 #3, docs/tech-guide.md 3-4 "시드 데이터"). 내용은 scripts/seed-data.mjs.
// 모두가 같이 보는 데이터라 nnoinn·강규민만 실행한다: npm run db:seed -- --yes
// 시드 계정(@seed.test)의 데이터만 지우고 다시 넣는다. 팀원이 만든 데이터와 DB 구조는 건드리지 않는다.
// 시드 계정은 비밀번호가 없다. 내 컴퓨터와 미리보기 주소의 개발용 로그인 화면(/dev/login)에서만 들어갈 수 있다(12/22 nnoinn).
// 디자이너·매니저와 샵이 없는 계정만 처음 상태로 되돌리기: npm run db:seed -- --staff-only (다른 시드 데이터는 그대로)

import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';

import {
  bookingRows,
  DAY,
  HOLD_MINUTES,
  HOUR,
  insertBookings,
  openDevDb,
  PUBLISH_BEFORE_HOURS,
  salePrice,
  SLOT_TIME_STEP_MINUTES,
} from './dev-db.mjs';
import {
  ROLLING_SLOTS,
  SEED_ACCOUNTS,
  SEED_AD_IMAGES,
  SEED_AD_LINK,
  SEED_ADS,
  SEED_CUSTOMERS,
  SEED_DESIGNERS,
  SEED_EMAIL_DOMAIN,
  SEED_SHOPS,
  SEED_STAFF,
  SETTLEMENT_SAMPLE_FEE_RATE,
  SETTLEMENT_SAMPLES,
  WINDOW_SAMPLES,
} from './seed-data.mjs';

export { salePrice };

const pad = (n, width) => String(n).padStart(width, '0');
const KST_OFFSET = 9 * HOUR;

/**
 * 국세청 검증번호 가중치. src/lib/business-number.ts와 같은 계산이다
 * (스크립트에서 TS 파일을 부르면 Node 경고가 떠서 여기 다시 둔다. 같은지는 tests/db/seed.test.ts가 본다)
 */
const CHECK_WEIGHTS = [1, 3, 7, 1, 3, 7, 1, 3, 5];

/** 시드 샵 n번의 가짜 사업자등록번호(숫자 10자리). 검증번호가 맞아서 원장님 화면에서 그대로 다시 저장할 수 있다(#242) */
export function seedBusinessNumber(n) {
  const first9 = `00000${pad(n, 4)}`;
  const sum =
    CHECK_WEIGHTS.reduce((acc, weight, i) => acc + Number(first9[i]) * weight, 0) +
    Math.floor((Number(first9[8]) * 5) / 10);
  return `${first9}${(10 - (sum % 10)) % 10}`;
}

/** 계속 쓰는 시험 매물의 시작 시각(ROLLING_SLOTS). 넣는 날의 한국 날짜 기준이고, 그 샵이 쉬는 요일은 뺀다 */
export function rollingStarts(base, hours) {
  const kstMidnight = Math.floor((base + KST_OFFSET) / DAY) * DAY - KST_OFFSET;
  const closed = new Set(hours.filter((h) => h.closed).map((h) => h.weekday));
  const starts = [];
  for (let day = ROLLING_SLOTS.fromDay; day <= ROLLING_SLOTS.toDay; day += 1) {
    const midnight = kstMidnight + day * DAY;
    if (closed.has(new Date(midnight + KST_OFFSET).getUTCDay())) continue;
    for (const hour of ROLLING_SLOTS.times) starts.push(new Date(midnight + hour * HOUR));
  }
  return starts;
}

/** 시각(ms)이 든 한국 날짜의 0시(ms) */
function kstMidnightOf(ms) {
  return Math.floor((ms + KST_OFFSET) / DAY) * DAY - KST_OFFSET;
}

/** 시각(ms)이 든 한국 날짜 'YYYY-MM-DD' */
function kstDateKey(ms) {
  return new Date(ms + KST_OFFSET).toISOString().slice(0, 10);
}

const THURSDAY = 4;

/**
 * 샘플 정산 지급일(SETTLEMENT_SAMPLES의 payout)의 한국 날짜 0시(ms). 넣는 날 바로 전 목요일이 1, 그 전 목요일이 2다.
 * 넣는 날이 목요일이면 바로 전 목요일은 7일 전이다
 */
export function samplePayoutMidnight(base, payout) {
  const today = kstMidnightOf(base);
  const weekday = new Date(today + KST_OFFSET).getUTCDay();
  const back = (weekday - THURSDAY + 7) % 7 || 7;
  return today - (back + (payout - 1) * 7) * DAY;
}

/** 시간대 매물 샘플(WINDOW_SAMPLES) 하나의 시간 범위들. rollingDays는 넣은 날로부터 그 날째의 from~to이고 쉬는 요일은 뺀다 */
export function windowRanges(base, hours, sample) {
  if (sample.rollingDays === undefined) {
    const start = base + sample.at * HOUR;
    return [{ start: new Date(start), end: new Date(start + sample.hours * HOUR) }];
  }
  const clock = (hhmm) => {
    const [hour, minute] = hhmm.split(':').map(Number);
    return hour * HOUR + minute * 60 * 1000;
  };
  const closed = new Set(hours.filter((h) => h.closed).map((h) => h.weekday));
  return sample.rollingDays
    .map((day) => kstMidnightOf(base) + day * DAY)
    .filter((midnight) => !closed.has(new Date(midnight + KST_OFFSET).getUTCDay()))
    .map((midnight) => ({
      start: new Date(midnight + clock(sample.from)),
      end: new Date(midnight + clock(sample.to)),
    }));
}

/** 시드 계정(userIds)의 데이터를 지운다. 로그인 정보(auth.users)와 profiles는 다음 시드에서 다시 쓰려고 남긴다 */
async function clearSeedData(sql, userIds) {
  // 조각(fragment)은 쿼리마다 새로 만든다
  const seedOwners = () => sql`select id from owners where user_id in ${sql(userIds)}`;
  const seedShops = () => sql`select id from shops where owner_id in (${seedOwners()})`;
  const seedCustomers = () => sql`select id from customers where user_id in ${sql(userIds)}`;
  const seedSlots = () =>
    sql`select id from slots where shop_id in (${seedShops()}) or created_by in ${sql(userIds)}`;
  const seedOrders = () =>
    sql`select id from orders where slot_id in (${seedSlots()}) or customer_id in (${seedCustomers()})`;
  const seedReservations = () =>
    sql`select id from reservations where slot_id in (${seedSlots()}) or customer_id in (${seedCustomers()})`;
  const seedPenalties = () =>
    sql`select id from owner_penalties where shop_id in (${seedShops()}) or reservation_id in (${seedReservations()})`;
  // 결제·예약·정산·알림(W1b): 시드 매물·고객·샵을 가리키는 행부터 지운다
  await sql`delete from refunds where order_id in (${seedOrders()}) or reservation_id in (${seedReservations()})`;
  await sql`delete from disputes where reservation_id in (${seedReservations()})`;
  // 문의하기(C-109·S-413, #702)는 시드 고객·원장님 계정과 시드 예약을 가리킨다. 사진은 버킷에 남아도 매일 정리 작업이 지운다
  await sql`delete from inquiries where customer_id in (${seedCustomers()}) or owner_id in (${seedOwners()}) or reservation_id in (${seedReservations()})`;
  // 별점(C-508, #616)은 시드 예약을 가리킨다
  await sql`delete from reservation_ratings where reservation_id in (${seedReservations()})`;
  // 11/22: 그 뒤에 생긴 표도 시드 예약·샵을 가리킬 수 있다(팀원이 시드 샵으로 시험한 합의 후 취소 요청·정산 보류·계좌 변경 기록)
  await sql`delete from agreed_cancel_requests where reservation_id in (${seedReservations()})`;
  await sql`delete from settlement_holds where reservation_id in (${seedReservations()}) or shop_id in (${seedShops()})`;
  await sql`delete from penalty_collections where penalty_id in (${seedPenalties()}) or settlement_id in (select id from settlements where shop_id in (${seedShops()}))`;
  await sql`delete from owner_penalties where id in (${seedPenalties()})`;
  await sql`delete from settlement_items where shop_id in (${seedShops()}) or order_id in (${seedOrders()})`;
  await sql`delete from settlements where shop_id in (${seedShops()})`;
  // 지울 쿠폰을 쓴 주문은 시드가 아니어도 쿠폰 연결을 먼저 끊는다(시드 예약에서 받은 보상 쿠폰을 팀원 고객이 다른 샵에서 쓴 경우)
  const seedCoupons = () =>
    sql`select id from coupons where customer_id in (${seedCustomers()}) or source_reservation_id in (${seedReservations()}) or used_order_id in (${seedOrders()})`;
  await sql`update orders set coupon_id = null where id in (${seedOrders()}) or coupon_id in (${seedCoupons()})`;
  await sql`delete from coupons where id in (${seedCoupons()})`;
  await sql`delete from reservations where id in (${seedReservations()})`;
  await sql`delete from orders where id in (${seedOrders()})`;
  await sql`delete from favorites where customer_id in (${seedCustomers()}) or shop_id in (${seedShops()})`;
  // 신고(C-311, #616): 시드 고객이 한 신고와 시드 샵·매물·시간대를 가리키는 신고를 매물·시간대·샵보다 먼저 지운다
  await sql`delete from reports where customer_id in (${seedCustomers()}) or shop_id in (${seedShops()}) or slot_id in (select id from slots where shop_id in (${seedShops()}) or created_by in ${sql(userIds)})`;
  // 관심 매물(C-211, #616): 시드 고객의 관심과, 시드 샵 매물·시간대를 가리키는 관심을 매물·시간대보다 먼저 지운다
  await sql`delete from slot_interests where customer_id in (${seedCustomers()}) or slot_id in (select id from slots where shop_id in (${seedShops()}) or created_by in ${sql(userIds)}) or window_id in (select id from slot_windows where shop_id in (${seedShops()}))`;
  await sql`delete from interest_areas where customer_id in (${seedCustomers()})`;
  // 조건 알림(C-604, 0032)도 시드 고객을 가리킨다
  await sql`delete from alert_conditions where customer_id in (${seedCustomers()})`;
  // 시드 광고(A-110 ③)와 시드 운영자가 운영자 화면에서 시험으로 만든 광고
  await clearSeedAds(sql, userIds);
  await sql`delete from notifications where user_id in ${sql(userIds)}`;
  await sql`delete from push_subscriptions where user_id in ${sql(userIds)}`;
  await sql`update slots set hold_customer_id = null, hold_expires_at = null where hold_customer_id in (${seedCustomers()})`;
  // 홀딩 기록(X-305, 0033)은 매물·시간대를 가리켜서 매물보다 먼저 지운다
  await sql`delete from slot_hold_logs where slot_id in (select id from slots where shop_id in (${seedShops()}) or created_by in ${sql(userIds)}) or window_id in (select id from slot_windows where shop_id in (${seedShops()}))`;
  // 지울 매물을 재등록한 매물이 남으면(디자이너 계정만 되돌릴 때 원장님이 재등록한 매물) 원래 매물 연결만 끊는다
  await sql`update slots set relisted_from_slot_id = null where relisted_from_slot_id in (${seedSlots()}) and id not in (${seedSlots()})`;
  await sql`delete from slots where shop_id in (${seedShops()}) or created_by in ${sql(userIds)}`;
  // 시간대 매물(#308)은 그 안에서 만든 매물(slots.window_id)을 지운 뒤에 지운다
  // 시간대 부분 마감(S-210, 0029)도 시간대보다 먼저 지운다
  await sql`delete from slot_window_blocks where window_id in (select id from slot_windows where shop_id in (${seedShops()}))`;
  await sql`delete from slot_window_menus where window_id in (select id from slot_windows where shop_id in (${seedShops()}))`;
  await sql`delete from slot_windows where shop_id in (${seedShops()})`;
  await sql`delete from shop_images where shop_id in (${seedShops()})`;
  await sql`delete from payout_account_changes where shop_id in (${seedShops()})`;
  await sql`delete from payout_accounts where shop_id in (${seedShops()})`;
  // 정가 변경 기록(A-113, 0033)은 팀원이 시드 메뉴 정가를 고치면 생기고 메뉴를 가리킨다
  await sql`delete from menu_price_changes where menu_id in (select id from menus where shop_id in (${seedShops()}))`;
  await sql`delete from menus where shop_id in (${seedShops()})`;
  // 디자이너 목록(S-414, 0035)은 샵을 가리키고 메뉴·매물·시간대 서비스·부분 마감이 가리켜서 그것들 뒤, 샵 앞에 지운다
  await sql`delete from designers where shop_id in (${seedShops()})`;
  // 탈퇴 기록(#154)은 샵·계정을 가리키므로 먼저 지운다
  await sql`delete from account_withdrawals where user_id in ${sql(userIds)}`;
  // AI 입점 심사 결과(A-115, 0034)는 샵을, AI 호출 기록(0034)은 원장님 계정을 가리킨다(시드 샵으로 다시 신청하거나 메뉴판을 읽으면 생긴다)
  await sql`delete from shop_reviews where shop_id in (${seedShops()})`;
  await sql`delete from ai_calls where owner_id in (${seedOwners()})`;
  await sql`delete from shops where owner_id in (${seedOwners()})`;
  await sql`delete from owners where user_id in ${sql(userIds)}`;
  await sql`delete from customers where user_id in ${sql(userIds)}`;
  await sql`delete from terms_agreements where user_id in ${sql(userIds)}`;
  await sql`delete from location_use_logs where user_id in ${sql(userIds)}`;
}

/**
 * 시드 계정의 profiles. 운영자 시드(admin: true)만 운영자 권한을 켜고, 다른 시드 계정은 끈 채로 둔다.
 * @param {import('postgres').Sql | import('postgres').TransactionSql} sql
 * @param {readonly { key: string, email: string, admin?: boolean }[]} accounts
 * @param {Record<string, string>} userIds
 */
export async function upsertSeedProfiles(sql, accounts, userIds) {
  const profiles = accounts.map((account) => ({
    id: userIds[account.key],
    email: account.email,
    is_admin: account.admin === true,
  }));
  await sql`insert into profiles ${sql(profiles)} on conflict (id) do update set is_admin = excluded.is_admin`;
  // 운영자 시드는 운영자 프로필(#372 4장)도 둔다. 프로필은 지울 수 없어서(트리거) 이름만 맞춘다
  const adminProfiles = accounts
    .filter((account) => account.admin === true)
    .map((account) => ({
      user_id: userIds[account.key],
      // 예: admin-a → 샘플 운영자 A
      name: `샘플 운영자 ${account.key.replace('admin-', '').toUpperCase()}`,
    }));
  if (adminProfiles.length > 0) {
    await sql`insert into admin_profiles ${sql(adminProfiles)} on conflict (user_id) do update set name = excluded.name`;
  }
}

/**
 * 시드 데이터를 지우고 다시 넣는다. 트랜잭션 안에서 부른다(중간에 실패하면 모두 되돌린다).
 * @param {import('postgres').TransactionSql} sql
 * @param {{ now: Date, userIds: Record<string, string> }} options userIds: SEED_ACCOUNTS의 key → auth.users id
 */
export async function seedDevData(sql, { now, userIds }) {
  const ids = SEED_ACCOUNTS.map((account) => {
    const id = userIds[account.key];
    if (!id) throw new Error(`시드 계정 ${account.key}의 로그인 정보 id가 없어요.`);
    return id;
  });
  await clearSeedData(sql, ids);

  // 시드를 넣는 시각을 30분 단위로 내려서 매물 시작 시각이 정책 단위(#108)에 맞게 한다(14:37 → 14:30)
  const step = SLOT_TIME_STEP_MINUTES * 60 * 1000;
  const base = Math.floor(now.getTime() / step) * step;
  const at = (hours) => new Date(base + hours * HOUR);
  const ago = (ms) => new Date(now.getTime() - ms);

  await upsertSeedProfiles(sql, SEED_ACCOUNTS, userIds);

  const customers = SEED_CUSTOMERS.map((c, i) => ({
    id: crypto.randomUUID(),
    user_id: userIds[`customer-${c.key}`],
    // 예약자 이름(#375). 원장님 화면에 닉네임 대신 이 이름이 보여야 한다
    name: c.name,
    nickname: c.nickname,
    // 가입 때 휴대폰 번호를 받는다(11/2, #183). 원장님 예약 상세에 연락처가 보이게
    phone: `010-0001-${pad(i + 1, 4)}`,
    // 첫 로그인 안내(C-107)는 본 것으로 넣는다. PR 사진(npm run screenshot)·직접 확인에 안내 창이 덮이지 않게(#643).
    // 안내가 저절로 뜨는지는 E2E guide.spec.ts가 손님 C를 '안 봄'으로 바꾼 뒤 본다
    onboarding_seen_at: now,
  }));
  await sql`insert into customers ${sql(customers)}`;
  const holdCustomerId = customers[0].id;
  const customerIdByKey = Object.fromEntries(SEED_CUSTOMERS.map((c, i) => [c.key, customers[i].id]));
  const bookings = [];

  const owners = [];
  const shops = [];
  const designers = [];
  const menus = [];
  const slots = [];
  const windows = [];
  const windowMenus = [];
  const sampleBookings = [];
  const shopIdByKey = {};
  SEED_SHOPS.forEach((shop, i) => {
    const n = i + 1;
    const ownerUserId = userIds[`owner-${shop.key}`];
    const ownerName = `샘플 원장 ${shop.key.toUpperCase()}`;
    const ownerId = crypto.randomUUID();
    owners.push({ id: ownerId, user_id: ownerUserId, name: ownerName, phone: `010-0000-${pad(n, 4)}` });

    const shopId = crypto.randomUUID();
    shopIdByKey[shop.key] = shopId;
    const reviewed = shop.status !== 'pending';
    shops.push({
      id: shopId,
      owner_id: ownerId,
      name: shop.name,
      category: shop.category,
      phone: `031-000-${pad(n, 4)}`,
      road_address: `경기 ${shop.area.sigungu} 샘플로 ${n}`,
      jibun_address: n % 2 ? `경기 ${shop.area.sigungu} ${shop.dong} ${100 + n}` : null,
      address_detail: n % 3 ? `${n}층` : null,
      sido: shop.area.sido,
      sigungu: shop.area.sigungu,
      sigungu_code: shop.area.sigunguCode,
      location: `SRID=4326;POINT(${shop.lng} ${shop.lat})`,
      business_hours: sql.json(shop.hours),
      description: shop.description ?? null,
      instagram_url: shop.links.instagram ?? null,
      naver_place_url: shop.links.naver ?? null,
      business_name: shop.name,
      representative_name: ownerName,
      business_registration_number: seedBusinessNumber(n),
      opened_on: '2021-03-02',
      business_doc_path: `seed/${shop.key}/business-doc.jpg`,
      status: shop.status,
      rejection_reason: shop.rejectionReason ?? null,
      applied_at: ago(reviewed ? 7 * DAY : DAY),
      reviewed_at: reviewed ? ago(6 * DAY) : null,
    });

    // 디자이너 목록(S-414): 메뉴에 나오는 순서대로. 앱이 메뉴를 저장할 때처럼 이름과 designer_id를 같이 넣는다(연결 33)
    const designerIds = new Map();
    for (const { designer } of shop.menus) {
      if (!designer || designerIds.has(designer)) continue;
      const id = crypto.randomUUID();
      designers.push({ id, shop_id: shopId, name: designer, sort_order: designerIds.size });
      designerIds.set(designer, id);
    }

    const menuByKey = {};
    shop.menus.forEach((menu, sortOrder) => {
      const row = {
        id: crypto.randomUUID(),
        shop_id: shopId,
        service_type: menu.serviceType,
        name: menu.name,
        list_price: menu.price,
        duration_minutes: menu.minutes,
        sort_order: sortOrder,
        hidden_at: menu.hidden ? ago(3 * DAY) : null,
        // 디자이너 이름(S-110). 디자이너 비교용 샵(m·n·o)만 있고 나머지는 비어 있다
        designer_name: menu.designer ?? null,
        designer_id: designerIds.get(menu.designer) ?? null,
      };
      menuByKey[menu.key] = row;
      menus.push(row);
    });

    /** 매물 한 줄. 정가·소요 시간·디자이너 이름은 메뉴에서(앱이 올릴 때처럼 복사), 할인가는 정가 × (1 − 할인율) */
    const slotRow = (menu, startAt, rate, newOnly, status) => ({
      id: crypto.randomUUID(),
      shop_id: shopId,
      menu_id: menu.id,
      service_type: menu.service_type,
      menu_name: menu.name,
      designer_name: menu.designer_name,
      designer_id: menu.designer_id,
      list_price: menu.list_price,
      duration_minutes: menu.duration_minutes,
      discount_rate: rate,
      sale_price: salePrice(menu.list_price, rate),
      new_customer_only: newOnly,
      start_at: startAt,
      end_at: new Date(startAt.getTime() + menu.duration_minutes * 60 * 1000),
      publish_at: new Date(startAt.getTime() - PUBLISH_BEFORE_HOURS * HOUR),
      status,
      // 여러 줄을 한 번에 넣을 때 모든 줄의 칸이 같아야 해서 빈 값도 적는다
      hold_customer_id: null,
      hold_expires_at: null,
      closed_at: null,
      close_reason: null,
      relisted_from_slot_id: null,
      created_by: ownerUserId,
    });

    const slotIdByKey = {};
    for (const slot of shop.slots) {
      const row = slotRow(
        menuByKey[slot.menu],
        at(slot.at),
        slot.rate,
        slot.newOnly ?? false,
        slot.status ?? 'published',
      );
      if (slot.id) slotIdByKey[slot.id] = row.id;
      slots.push({
        ...row,
        hold_customer_id: slot.hold
          ? slot.hold === true
            ? holdCustomerId
            : customerIdByKey[slot.hold]
          : null,
        hold_expires_at: slot.hold ? new Date(now.getTime() + HOLD_MINUTES * 60 * 1000) : null,
        closed_at: slot.closeReason ? ago(HOUR) : null,
        close_reason: slot.closeReason ?? null,
        relisted_from_slot_id: slot.relistOf ? slotIdByKey[slot.relistOf] : null,
      });
      if (slot.book) bookings.push({ row: slots.at(-1), slot, ownerUserId });
    }

    // 계속 쓰는 시험 매물(ROLLING_SLOTS). 매물이 있는 승인된 샵만(승인 대기·반려·시흥시 샵은 그대로 비워 둔다)
    if (shop.status === 'approved' && shop.slots.length > 0) {
      const visible = shop.menus.filter((menu) => !menu.hidden).map((menu) => menuByKey[menu.key]);
      rollingStarts(base, shop.hours).forEach((startAt, k) => {
        const { rates, newOnlyEvery } = ROLLING_SLOTS;
        const newOnly = (k + 1) % newOnlyEvery === 0;
        slots.push(slotRow(visible[k % visible.length], startAt, rates[k % rates.length], newOnly, 'scheduled'));
      });
    }

    // 시간대 매물 샘플(WINDOW_SAMPLES, #308)
    for (const sample of WINDOW_SAMPLES.filter((w) => w.shop === shop.key)) {
      for (const { start, end } of windowRanges(base, shop.hours, sample)) {
        const windowId = crypto.randomUUID();
        const publishAt = new Date(start.getTime() - PUBLISH_BEFORE_HOURS * HOUR);
        windows.push({
          id: windowId,
          shop_id: shopId,
          start_at: start,
          end_at: end,
          publish_at: publishAt,
          status: publishAt <= now ? 'published' : 'scheduled',
          new_customer_only: false,
          created_by: ownerUserId,
        });
        for (const { menu: key, rate } of sample.menus) {
          const menu = menuByKey[key];
          windowMenus.push({
            window_id: windowId,
            menu_id: menu.id,
            service_type: menu.service_type,
            menu_name: menu.name,
            designer_name: menu.designer_name,
            designer_id: menu.designer_id,
            list_price: menu.list_price,
            duration_minutes: menu.duration_minutes,
            discount_rate: rate,
            sale_price: salePrice(menu.list_price, rate),
          });
        }
      }
    }

    // 샘플 정산 거래(SETTLEMENT_SAMPLES). 지난 매물이라 위 매물·시험 매물과 시간이 겹치지 않는다
    SETTLEMENT_SAMPLES.forEach((sample, sampleIndex) => {
      if (sample.shop !== shop.key) return;
      const payoutMidnight = samplePayoutMidnight(base, sample.payout);
      for (const item of sample.items) {
        const startAt = new Date(payoutMidnight - item.day * DAY + item.hour * HOUR);
        const status = item.result === 'cancelled' ? 'cancelled' : 'completed';
        const row = slotRow(menuByKey[item.menu], startAt, item.rate, false, status);
        slots.push(row);
        sampleBookings.push({ row, item, sampleIndex, ownerUserId });
      }
    });
  });

  await sql`insert into owners ${sql(owners)}`;
  await sql`insert into shops ${sql(shops)}`;
  if (designers.length > 0) await sql`insert into designers ${sql(designers)}`;
  await sql`insert into menus ${sql(menus)}`;
  await sql`insert into slots ${sql(slots)}`;
  await sql`insert into slot_windows ${sql(windows)}`;
  await sql`insert into slot_window_menus ${sql(windowMenus)}`;

  // 예약된·완료된·취소된 매물마다 주문(결제)과 예약을 하나씩. 취소된 매물은 고객 취소와 환불 기록까지
  const booked = bookings.map(({ row, slot, ownerUserId }) =>
    bookingRows({
      slot: row,
      customerId: customerIdByKey[slot.book],
      recordedBy: ownerUserId,
      now,
      visit: slot.visit,
      paymentPrefix: 'seed_',
      policyVersion: 'seed',
    }),
  );
  // 샘플 정산 거래는 모두 고객 B의 예약이다. 위약금 거래는 시작 cancelHours시간 전에 취소했다
  const sampleEntries = sampleBookings.map(({ row, item, sampleIndex, ownerUserId }) => ({
    item,
    sampleIndex,
    booking: bookingRows({
      slot: row,
      customerId: customerIdByKey.b,
      recordedBy: ownerUserId,
      now,
      visit: item.result === 'no_show' ? 'no_show' : 'visited',
      cancelledAt:
        item.result === 'cancelled'
          ? new Date(row.start_at.getTime() - item.cancelHours * HOUR)
          : undefined,
      paymentPrefix: 'seed_',
      policyVersion: 'seed',
    }),
  }));
  await insertBookings(sql, [...booked, ...sampleEntries.map((entry) => entry.booking)]);

  const sample = sampleSettlementRows(base, sampleEntries, shopIdByKey);
  await sql`insert into settlements ${sql(sample.settlements)}`;
  await sql`insert into settlement_items ${sql(sample.items)}`;

  const ads = await insertSeedAds(sql, { now, adminId: userIds['admin-a'] });
  const staff = await insertSeedStaff(sql, { now, userIds });

  return {
    accounts: SEED_ACCOUNTS.length,
    shops: shops.length,
    menus: menus.length,
    slots: slots.length,
    windows: windows.length,
    reservations: booked.length + sampleEntries.length,
    settlements: sample.settlements.length,
    ads,
    staff: staff.inserted,
  };
}

/** 디자이너·매니저와 샵이 없는 계정(SEED_STAFF)만 */
const STAFF_ACCOUNTS = SEED_ACCOUNTS.filter((account) => account.staff);
const STAFF_JOINED_DAYS_AGO = 5;
const STAFF_ENDED_DAYS_AGO = 1;

/** 디자이너 비교용 샵(m·n·o)의 샵 id와 원장님 쪽 계정 id. 시드 샵이 아직 없으면 멈춘다 */
async function readDesignerShops(sql) {
  const keys = [...new Set(SEED_DESIGNERS.map((designer) => designer.shop))];
  const emailOf = (key) => `owner-${key}@${SEED_EMAIL_DOMAIN}`;
  const rows = await sql`
    select p.email, s.id as shop_id, s.owner_id
    from shops s join owners o on o.id = s.owner_id join profiles p on p.id = o.user_id
    where p.email in ${sql(keys.map(emailOf))} and o.withdrawn_at is null`;
  const byEmail = new Map(rows.map((row) => [row.email, row]));
  return new Map(
    keys.map((key) => {
      const row = byEmail.get(emailOf(key));
      if (!row) {
        throw new Error(`시드 샵 ${key}가 없어요. 먼저 npm run db:seed -- --yes로 시드를 넣어 주세요.`);
      }
      return [key, { shopId: row.shop_id, ownerId: row.owner_id }];
    }),
  );
}

/**
 * 시드 디자이너 한 명의 직급·소개를 맞추고 id를 돌려준다. 보이는 디자이너를 먼저 찾고, 시험하다 숨겼으면 다시 보이게 하고,
 * 이름을 바꿔서 없으면 새로 만든다(목록 맨 뒤)
 */
async function ensureSeedDesigner(sql, shopId, { name, title = null, intro = null }) {
  const [found] = await sql`
    select id from designers where shop_id = ${shopId} and name = ${name}
    order by hidden_at is not null, created_at limit 1`;
  if (found) {
    await sql`update designers set title = ${title}, intro = ${intro}, hidden_at = null, updated_at = now() where id = ${found.id}`;
    return found.id;
  }
  const [last] = await sql`select max(sort_order) as sort_order from designers where shop_id = ${shopId}`;
  const id = crypto.randomUUID();
  await sql`insert into designers ${sql({
    id,
    shop_id: shopId,
    name,
    title,
    intro,
    sort_order: (last.sort_order ?? -1) + 1,
  })}`;
  return id;
}

/**
 * 디자이너·매니저와 샵이 없는 계정(SEED_STAFF)을 넣고 디자이너 직급·소개(SEED_DESIGNERS)를 채운다. 시드 샵이 먼저 있어야 한다.
 * 이 계정들의 예전 줄은 지운 뒤에 부른다(clearSeedData). 연결할 디자이너에 다른 계정(팀원이 초대로 들어온 계정)이 이미 있으면
 * 그 연결은 건드리지 않고 건너뛴다(skipped). 건너뛴 계정은 샵이 없는 계정이 된다
 */
async function insertSeedStaff(sql, { now, userIds }) {
  const shops = await readDesignerShops(sql);
  const designerIds = new Map();
  for (const designer of SEED_DESIGNERS) {
    const { shopId } = shops.get(designer.shop);
    designerIds.set(`${designer.shop}/${designer.name}`, await ensureSeedDesigner(sql, shopId, designer));
  }

  const owners = SEED_STAFF.map((staff, i) => ({
    id: crypto.randomUUID(),
    user_id: userIds[staff.key],
    name: staff.name,
    phone: `010-0002-${pad(i + 1, 4)}`,
  }));
  await sql`insert into owners ${sql(owners)}`;

  const taken = new Set(
    (
      await sql`select designer_id from shop_members where ended_at is null and designer_id in ${sql([...designerIds.values()])}`
    ).map((row) => row.designer_id),
  );
  const members = [];
  const skipped = [];
  SEED_STAFF.forEach((staff, i) => {
    const { shopId, ownerId: shopOwnerId } = shops.get(staff.shop);
    const designerId = staff.designer ? designerIds.get(`${staff.shop}/${staff.designer}`) : null;
    if (!staff.ended && taken.has(designerId)) {
      skipped.push(staff.key);
      return;
    }
    const daysAgo = (days) => new Date(now.getTime() - days * DAY);
    members.push({
      shop_id: shopId,
      owner_id: owners[i].id,
      role: 'staff',
      is_manager: staff.manager ?? false,
      designer_id: designerId,
      invited_by: shopOwnerId,
      joined_at: daysAgo(STAFF_JOINED_DAYS_AGO),
      ended_at: staff.ended ? daysAgo(STAFF_ENDED_DAYS_AGO) : null,
      end_reason: staff.ended ?? null,
      // 나간 것은 본인이, 내보낸 것은 원장님이 끝냈다
      ended_by: staff.ended ? (staff.ended === 'left' ? owners[i].id : shopOwnerId) : null,
    });
  });
  if (members.length > 0) await sql`insert into shop_members ${sql(members)}`;
  return { inserted: owners.length, skipped };
}

/**
 * 디자이너·매니저와 샵이 없는 계정(SEED_STAFF)만 처음 상태로 되돌린다. 트랜잭션 안에서 부른다.
 * 이 계정들이 올린 매물과 그 예약, 받은 알림, 낸 입점 신청은 지운다. 다른 시드 계정과 팀원 계정의 데이터는 그대로다
 * @param {import('postgres').TransactionSql} sql
 * @param {{ now: Date, userIds: Record<string, string> }} options userIds: SEED_STAFF의 key → auth.users id
 */
export async function resetSeedStaff(sql, { now, userIds }) {
  await upsertSeedProfiles(sql, STAFF_ACCOUNTS, userIds);
  await clearSeedData(
    sql,
    STAFF_ACCOUNTS.map((account) => userIds[account.key]),
  );
  return insertSeedStaff(sql, { now, userIds });
}

/** 시드 계정(userIds)이 만든 광고와 그 날짜별 숫자를 지운다. 운영자가 만든 광고는 남긴다 */
async function clearSeedAds(sql, userIds) {
  const seedAds = () => sql`select id from ads where created_by in ${sql(userIds)}`;
  await sql`delete from ad_daily_stats where ad_id in (${seedAds()})`;
  await sql`delete from ads where created_by in ${sql(userIds)}`;
}

/**
 * 시드 광고(SEED_ADS)를 넣고 개수를 돌려준다. 기간은 넣은 때 하루 전부터 1년 뒤, 날짜별 숫자는 한국 날짜로 넣는다.
 * 그림 파일은 uploadSeedAdImages가 버킷에 올린다(테스트 DB에는 저장소가 없어서 여기서는 경로만 쓴다)
 * @param {import('postgres').Sql | import('postgres').TransactionSql} sql
 * @param {{ now: Date; adminId: string | undefined }} input
 */
export async function insertSeedAds(sql, { now, adminId }) {
  if (!adminId) throw new Error('시드 운영자(admin-a)의 로그인 정보 id가 없어요.');
  const rows = SEED_ADS.map((ad) => ({
    id: crypto.randomUUID(),
    audience: ad.audience,
    placement: ad.placement,
    image_path: SEED_AD_IMAGES[ad.image].path,
    title: ad.title,
    description: ad.description ?? null,
    link_url: SEED_AD_LINK,
    starts_at: new Date(now.getTime() - DAY),
    ends_at: new Date(now.getTime() + 365 * DAY),
    sort_order: ad.sortOrder,
    enabled: true,
    created_by: adminId,
  }));
  await sql`insert into ads ${sql(rows)}`;
  const stats = SEED_ADS.flatMap((ad, i) =>
    ad.stats.map(([daysAgo, impressions, clicks]) => ({
      ad_id: rows[i].id,
      stat_date: kstDate(new Date(now.getTime() - daysAgo * DAY)),
      impressions,
      clicks,
    })),
  );
  if (stats.length > 0) await sql`insert into ad_daily_stats ${sql(stats)}`;
  return rows.length;
}

/** 한국 날짜(YYYY-MM-DD) */
function kstDate(at) {
  return new Date(at.getTime() + KST_OFFSET).toISOString().slice(0, 10);
}

/** 관리 권한 Supabase 연결(로그인 정보 만들기, 버킷에 파일 올리기) */
export async function adminClient(supabaseUrl, secretKey) {
  const { createClient } = await import('@supabase/supabase-js');
  return createClient(supabaseUrl, secretKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

/** 시드 광고 그림(투리 표지)을 ad-images 버킷 seed/ 아래에 덮어써서 올린다 */
async function uploadSeedAdImages(supabaseUrl, secretKey) {
  const admin = await adminClient(supabaseUrl, secretKey);
  for (const image of Object.values(SEED_AD_IMAGES)) {
    const body = await readFile(image.file);
    const { error } = await admin.storage
      .from('ad-images')
      .upload(image.path, body, { contentType: 'image/png', upsert: true });
    if (error) throw new Error(`시드 광고 그림 ${image.path}을 올리지 못했어요: ${error.message}`);
  }
}

/**
 * 시드 디자이너 사진(scripts/seed-images/, 직접 그린 그림)을 shop-images 버킷에 올리고 사진이 비어 있는 디자이너에 잇는다.
 * 경로는 앱이 만드는 모양({샵 id}/{uuid}.png)과 같고, 이름을 디자이너 id로 해서 다시 넣어도 파일이 늘지 않는다.
 * 팀원이 바꿔 올린 사진은 그대로 둔다. 파일을 올린 뒤에 잇기 때문에 DB만 있는 E2E·DB 테스트에는 사진이 없다
 */
async function attachSeedDesignerPhotos(sql, supabaseUrl, secretKey) {
  const shops = await readDesignerShops(sql);
  const admin = await adminClient(supabaseUrl, secretKey);
  let attached = 0;
  for (const { shop, name, photo } of SEED_DESIGNERS) {
    if (!photo) continue;
    const { shopId } = shops.get(shop);
    const [designer] = await sql`
      select id from designers
      where shop_id = ${shopId} and name = ${name} and hidden_at is null and photo_path is null`;
    if (!designer) continue;
    const path = `${shopId}/${designer.id}.png`;
    const { error } = await admin.storage
      .from('shop-images')
      .upload(path, await readFile(`scripts/seed-images/${photo}`), {
        contentType: 'image/png',
        upsert: true,
      });
    if (error) throw new Error(`시드 디자이너 사진 ${photo}을 올리지 못했어요: ${error.message}`);
    await sql`update designers set photo_path = ${path}, updated_at = now() where id = ${designer.id} and photo_path is null`;
    attached += 1;
  }
  return attached;
}

/**
 * 샘플 정산 묶음(SETTLEMENT_SAMPLES)의 정산·정산 줄. 계산은 목요일 정산 묶기(src/server/settlements/batch-rules.ts의
 * buildShopSettlement)와 같고 오픈 기간(플랫폼 수수료 0%)이다. 같은지는 tests/db/seed.test.ts가 본다
 * (스크립트에서 TS 파일을 부르지 않으려고 여기 다시 둔다). entries: { item, sampleIndex, booking(bookingRows) }
 */
function sampleSettlementRows(base, entries, shopIdByKey) {
  const settlements = [];
  const items = [];
  SETTLEMENT_SAMPLES.forEach((sample, sampleIndex) => {
    const shopId = shopIdByKey[sample.shop];
    const settlementId = crypto.randomUUID();
    const payoutMidnight = samplePayoutMidnight(base, sample.payout);
    // 같은 샵의 더 이른 샘플 지급일이 직전 지급일이다(payout 숫자가 클수록 이르다)
    const earlier = SETTLEMENT_SAMPLES.filter(
      (other) => other.shop === sample.shop && other.payout > sample.payout,
    ).map((other) => samplePayoutMidnight(base, other.payout));
    const mine = entries.filter((entry) => entry.sampleIndex === sampleIndex);
    const rows = mine.map(({ item, booking }) => {
      const kind =
        item.result === 'visited' ? 'sale' : item.result === 'no_show' ? 'no_show' : 'penalty';
      const sale = booking.order.sale_price;
      // 기준 금액: 이용 완료·노쇼는 판매가, 고객 취소는 판매가 × 위약금 비율(원 미만 버림)
      const baseAmount =
        kind === 'penalty' ? Math.floor((sale * booking.refund.penalty_rate) / 100) : sale;
      const paymentFee = Math.floor((baseAmount * SETTLEMENT_SAMPLE_FEE_RATE) / 100);
      const paymentFeeVat = Math.floor(paymentFee / 10);
      return {
        shop_id: shopId,
        order_id: booking.order.id,
        kind,
        base_amount: baseAmount,
        fee_rate: 0,
        fee_amount: 0,
        fee_vat: 0,
        payment_fee_rate: SETTLEMENT_SAMPLE_FEE_RATE,
        payment_fee: paymentFee,
        payment_fee_vat: paymentFeeVat,
        payout_amount: baseAmount - paymentFee - paymentFeeVat,
        coupon_amount: 0,
        settlement_id: settlementId,
      };
    });
    // 첫 정산은 처음 묶이는 거래가 끝난 날(방문·노쇼 처리나 취소 시각)부터
    const occurred = mine.map(({ booking }) =>
      (booking.reservation.cancelled_at ?? booking.reservation.visit_recorded_at).getTime(),
    );
    const sum = (key) => rows.reduce((total, row) => total + row[key], 0);
    settlements.push({
      id: settlementId,
      shop_id: shopId,
      period_start:
        earlier.length > 0
          ? kstDateKey(Math.max(...earlier) + DAY)
          : kstDateKey(Math.min(...occurred)),
      period_end: kstDateKey(payoutMidnight),
      item_count: rows.length,
      total_base_amount: sum('base_amount'),
      total_fee_amount: sum('payment_fee') + sum('payment_fee_vat'),
      penalty_deducted: 0,
      payout_amount: sum('payout_amount'),
      status: sample.status,
      paid_at: sample.status === 'paid' ? new Date(payoutMidnight + 10 * HOUR) : null,
      payout_ref: sample.status === 'pending' ? null : `seed_payout_${sampleIndex + 1}`,
      memo: null,
    });
    items.push(...rows);
  });
  return { settlements, items };
}

/**
 * 시드 계정의 로그인 정보(auth.users)를 찾고, 없으면 Supabase 관리 기능으로 비밀번호 없이 만든다.
 * accounts를 주면 그 계정만 본다(운영자 시드나 디자이너·매니저 계정만 만들 때)
 */
export async function ensureSeedUsers(sql, supabaseUrl, secretKey, accounts = SEED_ACCOUNTS) {
  const emails = accounts.map((account) => account.email);
  const rows = await sql`select id, email from auth.users where email in ${sql(emails)}`;
  const idByEmail = new Map(rows.map((row) => [row.email, row.id]));

  const missing = accounts.filter((account) => !idByEmail.has(account.email));
  if (missing.length > 0) {
    const admin = await adminClient(supabaseUrl, secretKey);
    for (const account of missing) {
      const { data, error } = await admin.auth.admin.createUser({
        email: account.email,
        email_confirm: true,
        user_metadata: { seed: true },
      });
      if (error) throw new Error(`시드 계정 ${account.email}을 만들지 못했어요: ${error.message}`);
      idByEmail.set(account.email, data.user.id);
    }
  }
  return Object.fromEntries(accounts.map((account) => [account.key, idByEmail.get(account.email)]));
}

/** 운영자 시드만 만든다(다른 시드 데이터는 건드리지 않는다). npm run db:seed -- --admin-only */
async function seedAdminsOnly() {
  const admins = SEED_ACCOUNTS.filter((account) => account.admin);
  const { sql, supabaseUrl, secretKey } = await openDevDb('운영자 시드');
  try {
    const userIds = await ensureSeedUsers(sql, supabaseUrl, secretKey, admins);
    await upsertSeedProfiles(sql, admins, userIds);
    console.log(`운영자 시드를 만들었어요: ${admins.map((account) => account.key).join(', ')}`);
  } finally {
    await sql.end();
  }
}

/**
 * 시드 광고만 다시 넣는다(다른 시드 데이터는 건드리지 않는다). npm run db:seed -- --ads-only
 * 시드 운영자가 만든 광고(운영자 화면에서 시험으로 만든 것 포함)를 지우고 SEED_ADS를 다시 넣는다
 */
async function seedAdsOnly() {
  const admins = SEED_ACCOUNTS.filter((account) => account.admin);
  const { sql, supabaseUrl, secretKey } = await openDevDb('광고 시드');
  try {
    const userIds = await ensureSeedUsers(sql, supabaseUrl, secretKey, admins);
    await uploadSeedAdImages(supabaseUrl, secretKey);
    const ads = await sql.begin(async (tx) => {
      await upsertSeedProfiles(tx, admins, userIds);
      await clearSeedAds(tx, Object.values(userIds));
      return insertSeedAds(tx, { now: new Date(), adminId: userIds['admin-a'] });
    });
    console.log(`시드 광고를 넣었어요: ${ads}개`);
  } finally {
    await sql.end();
  }
}

/**
 * 디자이너·매니저와 샵이 없는 계정만 처음 상태로 되돌린다(다른 시드 데이터는 건드리지 않는다). npm run db:seed -- --staff-only
 */
async function seedStaffOnly() {
  const { sql, supabaseUrl, secretKey } = await openDevDb('디자이너·매니저 시드');
  try {
    const userIds = await ensureSeedUsers(sql, supabaseUrl, secretKey, STAFF_ACCOUNTS);
    const result = await sql.begin((tx) => resetSeedStaff(tx, { now: new Date(), userIds }));
    const photos = await attachSeedDesignerPhotos(sql, supabaseUrl, secretKey);
    console.log(
      `디자이너·매니저와 샵이 없는 계정을 넣었어요: 계정 ${result.inserted}, 새로 이은 디자이너 사진 ${photos}`,
    );
    if (result.skipped.length > 0) {
      console.log(
        `다른 계정이 이미 연결된 디자이너라 샵에 연결하지 않은 계정: ${result.skipped.join(', ')}`,
      );
    }
  } finally {
    await sql.end();
  }
}

async function main() {
  if (process.argv.includes('--staff-only')) {
    await seedStaffOnly();
    return;
  }
  if (process.argv.includes('--admin-only')) {
    await seedAdminsOnly();
    return;
  }
  if (process.argv.includes('--ads-only')) {
    await seedAdsOnly();
    return;
  }
  if (!process.argv.includes('--yes')) {
    console.log(
      `개발 DB의 시드 데이터(@${SEED_EMAIL_DOMAIN} 계정의 샵·메뉴·매물·예약·광고)를 지우고 다시 넣어요. 팀원 모두가 보는 데이터예요.\n` +
        '실행하려면: npm run db:seed -- --yes',
    );
    process.exitCode = 1;
    return;
  }
  const { sql, supabaseUrl, secretKey } = await openDevDb('시드');
  try {
    const userIds = await ensureSeedUsers(sql, supabaseUrl, secretKey);
    await uploadSeedAdImages(supabaseUrl, secretKey);
    const result = await sql.begin((tx) => seedDevData(tx, { now: new Date(), userIds }));
    await attachSeedDesignerPhotos(sql, supabaseUrl, secretKey);
    console.log(
      `시드를 넣었어요: 계정 ${result.accounts}(디자이너·매니저 ${result.staff}), 샵 ${result.shops}, 메뉴 ${result.menus}, 매물 ${result.slots}, 시간대 매물 ${result.windows}, 예약 ${result.reservations}, 샘플 정산 ${result.settlements}, 광고 ${result.ads}`,
    );
  } finally {
    await sql.end();
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  });
}
