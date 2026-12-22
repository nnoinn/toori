// 시나리오 명령: 내 계정에 테스트 상황을 만든다 (연결 #3, docs/tech-guide.md 3-4 "시나리오 명령").
// 각자 자기 계정(앱에서 한 번 로그인한 계정)에 상황을 만든다. 누구나 실행해도 된다.
// 화면만 보면 되면 시드 계정으로 바로 들어가는 개발용 로그인 화면(/dev/login)이 빠르다(12/22).
//   npm run scenario -- <명령> --email <로그인 이메일> [값]
// 안전장치: .env.local의 개발 DB에서만 돈다(scripts/dev-db.mjs). 이메일로 찾은 내 계정과 이 명령이 만든 데이터만
// 만들고 지운다. 다른 사람의 데이터, 시드 전체, DB 구조는 건드리지 않는다.
// 이 명령이 만든 것 표시: 매물 menu_description '[시나리오] <내 id>', 주문 payment_id 'scenario_<내 id>_',
// 샵 business_doc_path 'scenario/<내 id>/', 계정 이름 '[시나리오] …', 쿠폰은 원인 예약(source_reservation_id)이 빈 내 쿠폰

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
} from './dev-db.mjs';
import { SEED_EMAIL_DOMAIN, SEED_SHOPS } from './seed-data.mjs';

const TAG = '[시나리오]';

export const COMMANDS = {
  status: '지금 내 계정 상태 보기',
  'customer-existing': '<샵> 그 샵의 기존 고객으로 만들기(이용 완료 이력 하나). 신규 고객 전용 매물이 안 보이게 된다',
  'customer-new': '<샵> 그 샵의 신규 고객으로 되돌리기(이 명령이 만든 이력을 지움)',
  'my-reservations': '[샵] 내 예약 탭용 예약 만들기: 예정·지난(이용 완료)·취소·노쇼 하나씩. 샵을 비우면 d, m·n·o를 고르면 디자이너 이름이 붙는다',
  'my-coupons': '내 고객 계정에 쿠폰 3장 넣기: 기한 넉넉·기한 3일 남음·기한 지남(쿠폰 고르기 C-407 확인용)',
  'hold-by-other': '원장님 A 샵 게시중 매물 하나를 다른 고객이 결제 중으로(10분 뒤 풀림)',
  'seed-holds': '시드가 넣어 둔 결제 중 매물(고객 A는 원장님 A 샵, 고객 D는 디자이너 샵 본오)을 다시 10분 결제 중으로. 시드를 다시 넣지 않아서 매물 주소가 그대로다',
  'owner-shop': '<pending|approved|rejected> 내 원장님 샵 만들기와 입점 상태 바꾸기',
  'owner-slots': '내 샵에 매물 상태 6가지와 예약된 매물(시작 전, 시작 지나 처리 필요) 만들기',
  reset: '이 명령이 내 계정에 만든 것 모두 지우기',
};

const SHOP_STATUSES = ['pending', 'approved', 'rejected'];
const SHOP_STATUS_LABEL = { pending: '승인 대기', approved: '승인', rejected: '반려' };

const floorHour = (d) => new Date(Math.floor(d.getTime() / HOUR) * HOUR);
const fmt = (d) =>
  new Intl.DateTimeFormat('ko-KR', {
    timeZone: 'Asia/Seoul',
    month: 'numeric',
    day: 'numeric',
    weekday: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(d);

class ScenarioError extends Error {}

// 쿠폰(C-407, #300). 금액·기한은 정책값 OWNER_FAULT_COUPON_AMOUNT·COUPON_VALID_DAYS와 같게 둔다
const COUPON_AMOUNT = 3000;
const COUPON_VALID_DAYS = 90;

async function findMe(sql, email) {
  if (!email) throw new ScenarioError('--email <로그인 이메일>을 넣어 주세요.');
  if (email.endsWith(`@${SEED_EMAIL_DOMAIN}`)) {
    throw new ScenarioError('시드 계정에는 쓰지 않아요. 내가 로그인한 이메일을 넣어 주세요.');
  }
  const [me] = await sql`select id, email from profiles where lower(email) = lower(${email})`;
  if (!me) {
    throw new ScenarioError(
      `${email}로 로그인한 기록이 없어요. 앱에서 이 계정으로 한 번 로그인한 뒤 다시 실행해 주세요.`,
    );
  }
  return me;
}

const myTag = (userId) => `${TAG} ${userId}`;
const myPayment = (userId) => `scenario_${userId}_`;
const myShopDoc = (userId) => `scenario/${userId}/`;

async function ensureCustomer(sql, userId) {
  const [c] = await sql`select id from customers where user_id = ${userId}`;
  if (c) return c.id;
  const [created] =
    await sql`insert into customers ${sql({ user_id: userId, name: `${TAG} 고객`, nickname: `${TAG} 고객` })} returning id`;
  return created.id;
}

/**
 * 그 샵의 보이는 메뉴(정렬 순서). 매물을 여러 개 만들 때 차례로 돌려 써서, 메뉴마다 디자이너 이름이 있으면
 * 여러 디자이너가 섞인다(S-110, 12/6)
 */
const visibleMenus = (sql, shopId) => sql`
  select id, service_type, name, list_price, duration_minutes, designer_name, designer_id from menus
  where shop_id = ${shopId} and hidden_at is null order by sort_order`;

/** 시드 샵(a~o). 고객 화면에 보이도록 승인된 샵이어야 한다. menu는 첫 메뉴, menus는 보이는 메뉴 전체 */
async function seedShop(sql, key) {
  const shop = SEED_SHOPS.find((s) => s.key === key);
  if (!shop) {
    throw new ScenarioError(
      `샵은 시드 샵 글자로 골라 주세요: ${SEED_SHOPS.filter((s) => s.status === 'approved')
        .map((s) => `${s.key}(${s.name})`)
        .join(', ')}`,
    );
  }
  const [row] = await sql`
    select s.id, s.name, s.status, o.user_id as owner_user_id from shops s
    join owners o on o.id = s.owner_id join profiles p on p.id = o.user_id
    where p.email = ${`owner-${key}@${SEED_EMAIL_DOMAIN}`}`;
  if (!row) throw new ScenarioError('시드 샵이 없어요. nnoinn·강규민에게 시드를 넣어 달라고 해 주세요.');
  if (row.status !== 'approved') throw new ScenarioError(`${row.name}은 승인된 샵이 아니에요.`);
  const menus = await visibleMenus(sql, row.id);
  return { ...row, menu: menus[0], menus };
}

async function seedCustomer(sql, key) {
  const [c] = await sql`
    select c.id from customers c join profiles p on p.id = c.user_id
    where p.email = ${`customer-${key}@${SEED_EMAIL_DOMAIN}`}`;
  if (!c) throw new ScenarioError('시드 고객이 없어요. nnoinn·강규민에게 시드를 넣어 달라고 해 주세요.');
  return c.id;
}

function slotRow({ shopId, menu, startAt, status, description, createdBy, rate = 30, closeReason = null, now }) {
  return {
    id: crypto.randomUUID(),
    shop_id: shopId,
    menu_id: menu.id,
    service_type: menu.service_type,
    menu_name: menu.name,
    // 디자이너 이름은 앱이 매물을 올릴 때처럼 메뉴에서 복사한다(S-110)
    designer_name: menu.designer_name ?? null,
    designer_id: menu.designer_id ?? null,
    menu_description: description,
    list_price: menu.list_price,
    duration_minutes: menu.duration_minutes,
    discount_rate: rate,
    sale_price: salePrice(menu.list_price, rate),
    new_customer_only: false,
    start_at: startAt,
    end_at: new Date(startAt.getTime() + menu.duration_minutes * 60 * 1000),
    publish_at: new Date(startAt.getTime() - PUBLISH_BEFORE_HOURS * HOUR),
    status,
    closed_at: closeReason ? new Date(now.getTime() - HOUR) : null,
    close_reason: closeReason,
    created_by: createdBy,
  };
}

/** 안내 문구의 메뉴 이름과 디자이너 이름(있을 때만) */
const designerLabel = (slot) => `${slot.menu_name}${slot.designer_name ? ` · 디자이너 ${slot.designer_name}` : ''}`;

/**
 * 매물을 넣는다. 같은 묶음의 예약과 시간이 겹치거나(slots_same_time_reserved) 같은 서비스·같은 시작 시각의 매물이 있으면
 * (slots_same_menu_start_unique, S-110) 1시간씩 미뤄서 다시 넣는다
 */
async function insertSlot(sql, row) {
  for (let i = 0; i < 24; i++) {
    try {
      await sql.savepoint((sp) => sp`insert into slots ${sp(row)}`);
      return row;
    } catch (error) {
      const sameMenuStart = error?.code === '23505' && error?.constraint_name === 'slots_same_menu_start_unique';
      if (error?.code !== '23P01' && !sameMenuStart) throw error;
      row.start_at = new Date(row.start_at.getTime() + HOUR);
      row.end_at = new Date(row.end_at.getTime() + HOUR);
      row.publish_at = new Date(row.publish_at.getTime() + HOUR);
    }
  }
  throw new ScenarioError('겹치지 않는 시간을 찾지 못했어요. reset 뒤 다시 해 주세요.');
}

/** 주문 조건(fragment)에 걸린 환불·예약·주문을 지운다 */
/**
 * 예약·주문을 지울 때 같이 정리하는 외래 키(표.컬럼)와 처리 방법(#301).
 * delete: 지운다 / unlink: 연결만 끊는다 / stop: 있으면 아무것도 지우지 않고 멈춘다(정산은 시나리오가 고치지 않는다).
 * 예약·주문(또는 여기서 지우는 표)을 가리키는 표가 새로 생기면 여기와 deleteBookings에 같이 더한다.
 * tests/db/scenario.test.ts가 DB의 외래 키와 이 목록이 맞는지 확인해서, 빠뜨리면 PR 검사가 실패한다
 */
export const BOOKING_LINKS = {
  'reservations.order_id': 'delete',
  'refunds.order_id': 'delete',
  'refunds.reservation_id': 'delete',
  // 옵션 환불 신청으로 돌려준 환불(S-111 ③, #844)도 주문의 환불이라 같이 지운다
  'refunds.option_request_id': 'delete',
  'agreed_cancel_requests.reservation_id': 'delete',
  // 옵션 환불 신청(S-111 ③, #844)은 그 예약 것만 지운다. 신청한 옵션은 신청을 지우면 같이 지워진다(ON DELETE CASCADE)
  'option_refund_requests.reservation_id': 'delete',
  'option_refund_request_items.request_id': 'delete',
  'disputes.reservation_id': 'delete',
  // 이용 만족도 별점(C-508, #616)은 그 예약 것만 지운다
  'reservation_ratings.reservation_id': 'delete',
  'owner_penalties.reservation_id': 'delete',
  // 운영자 정산 보류(#373 ②)는 그 예약 것만 지운다. 샵 전체 보류(shop_id)는 예약을 가리키지 않아 그대로다
  'settlement_holds.reservation_id': 'delete',
  // 정산 전 항목은 지우고, 정산에 들어간 항목이 있으면 멈춘다
  'settlement_items.order_id': 'delete',
  // 패널티를 정산에서 뗀 기록은 정산에 들어간 것이라 멈춘다
  'penalty_collections.penalty_id': 'stop',
  // 쿠폰은 고객의 것이라 지우지 않는다. 쓴 쿠폰은 다시 쓸 수 있게, 보상 쿠폰은 원인 예약만 비운다
  'coupons.used_order_id': 'unlink',
  'coupons.source_reservation_id': 'unlink',
  // 문의(C-109·S-413, #702)는 고객·원장님이 보낸 기록이라 지우지 않고 관련 예약만 비운다
  'inquiries.reservation_id': 'unlink',
};

/**
 * 주문(orderIds가 고르는 주문)과 그 예약을 지운다. 예약·주문을 가리키는 기록을 먼저 정리해야 외래 키에 걸리지 않는다(BOOKING_LINKS).
 * 정산에 들어간 기록이 있으면 아무것도 지우기 전에 멈춘다. 명령은 트랜잭션 안에서 돌아서 멈추면 그 명령 전체가 되돌려진다
 */
async function deleteBookings(sql, orderIds) {
  const reservationIds = () => sql`select id from reservations where order_id in (${orderIds()})`;
  const [settled] = await sql`
    select
      (select count(*)::int from settlement_items where order_id in (${orderIds()}) and settlement_id is not null)
      + (select count(*)::int from penalty_collections where penalty_id in (
          select id from owner_penalties where reservation_id in (${reservationIds()}))) as n`;
  if (settled.n > 0) {
    throw new ScenarioError(
      '정산에 들어간 시나리오 예약이 있어서 아무것도 지우지 않았어요. 정산 기록은 시나리오가 고치지 않아요. 단톡방으로 nnoinn에게 알려 주세요.',
    );
  }
  await sql`delete from agreed_cancel_requests where reservation_id in (${reservationIds()})`;
  await sql`delete from disputes where reservation_id in (${reservationIds()})`;
  await sql`delete from reservation_ratings where reservation_id in (${reservationIds()})`;
  await sql`delete from owner_penalties where reservation_id in (${reservationIds()})`;
  await sql`delete from settlement_holds where reservation_id in (${reservationIds()})`;
  await sql`delete from settlement_items where order_id in (${orderIds()})`;
  await sql`update coupons set used_order_id = null, used_at = null where used_order_id in (${orderIds()})`;
  await sql`update coupons set source_reservation_id = null where source_reservation_id in (${reservationIds()})`;
  await sql`update inquiries set reservation_id = null where reservation_id in (${reservationIds()})`;
  await sql`delete from refunds where order_id in (${orderIds()})`;
  // 신청으로 돌려준 환불을 먼저 지워야 신청을 지울 수 있다. 신청한 옵션은 같이 지워진다
  await sql`delete from option_refund_requests where reservation_id in (${reservationIds()})`;
  await sql`delete from reservations where order_id in (${orderIds()})`;
  await sql`delete from orders where id in (${orderIds()})`;
}

/**
 * 매물 조건(fragment)에 걸린 매물을 지운다. 그 매물로 재등록한 매물(또 재등록했으면 그 뒤까지)도 예약·주문과 같이 지운다.
 * 재등록한 매물은 시나리오 표시 없이 원래 매물을 가리켜서(relisted_from_slot_id), 남겨 두면 원래 매물을 지우지 못한다(#224)
 */
async function deleteSlots(sql, slotIds) {
  const withRelisted = () => sql`
    with recursive chain as (
      select id from slots where id in (${slotIds()})
      union
      select s.id from slots s join chain c on s.relisted_from_slot_id = c.id
    )
    select id from chain`;
  await deleteBookings(sql, () => sql`select id from orders where slot_id in (${withRelisted()})`);
  // 팀원이 시나리오 매물에 남긴 관심(C-211)·신고(C-311, #616)도 같이 지운다(남아 있으면 매물을 지우지 못한다)
  await sql`delete from slot_interests where slot_id in (${withRelisted()})`;
  await sql`delete from reports where slot_id in (${withRelisted()})`;
  // 홀딩 기록(X-305, 0033)도 매물을 가리킨다
  await sql`delete from slot_hold_logs where slot_id in (${withRelisted()})`;
  // 원래 매물과 재등록한 매물을 한 번에 지워야 서로 가리키는 제약에 걸리지 않는다
  await sql`delete from slots where id in (${withRelisted()})`;
}

async function myShop(sql, userId) {
  const [row] = await sql`
    select s.id, s.name, s.status, s.business_doc_path from shops s
    join owners o on o.id = s.owner_id where o.user_id = ${userId}`;
  return row ?? null;
}

// ── 명령 ────────────────────────────────────────────────────────────────

async function status(sql, me, now) {
  const out = [`계정: ${me.email}`];
  const [customer] = await sql`select id, nickname from customers where user_id = ${me.id}`;
  if (!customer) {
    out.push('고객 계정: 없음');
  } else {
    out.push(`고객 계정: 있음${customer.nickname.startsWith(TAG) ? '(시나리오가 만듦)' : ''}`);
    const rows = await sql`
      select r.status, r.visit_result, s.name as shop, sl.start_at from reservations r
      join slots sl on sl.id = r.slot_id join shops s on s.id = sl.shop_id
      where r.customer_id = ${customer.id} order by sl.start_at`;
    out.push(`  내 예약 ${rows.length}건`);
    const [coupon] = await sql`
      select count(*)::int as n from coupons
      where customer_id = ${customer.id} and used_order_id is null and expires_at > ${now}`;
    out.push(`  쓸 수 있는 쿠폰 ${coupon.n}장`);
    for (const r of rows) {
      const label = r.status === 'confirmed' ? '예정' : r.status === 'cancelled' ? '취소' : r.visit_result === 'no_show' ? '노쇼' : '이용 완료';
      out.push(`  - ${label} · ${r.shop} · ${fmt(r.start_at)}`);
    }
  }
  const shop = await myShop(sql, me.id);
  const [owner] = await sql`select id from owners where user_id = ${me.id}`;
  if (!owner) {
    out.push('원장님 계정: 없음');
  } else if (!shop) {
    out.push('원장님 계정: 있음, 샵 없음');
  } else {
    out.push(`원장님 샵: ${shop.name} · ${SHOP_STATUS_LABEL[shop.status]}`);
    const counts = await sql`select status, count(*)::int as n from slots where shop_id = ${shop.id} group by status order by status`;
    out.push(`  매물: ${counts.map((c) => `${c.status} ${c.n}`).join(', ') || '없음'}`);
  }
  return out;
}

async function customerExisting(sql, me, key, now) {
  const customerId = await ensureCustomer(sql, me.id);
  const shop = await seedShop(sql, key);
  const [{ n }] = await sql`
    select count(*)::int as n from reservations r join slots sl on sl.id = r.slot_id
    where r.customer_id = ${customerId} and sl.shop_id = ${shop.id} and r.status in ('confirmed', 'completed')`;
  if (n > 0) return [`이미 ${shop.name}의 기존 고객이에요.`];
  const slot = await insertSlot(
    sql,
    slotRow({
      shopId: shop.id,
      menu: shop.menu,
      startAt: new Date(floorHour(now).getTime() - 3 * DAY),
      status: 'completed',
      description: `${myTag(me.id)} history`,
      createdBy: shop.owner_user_id,
      now,
    }),
  );
  await insertBookings(sql, [
    bookingRows({ slot, customerId, recordedBy: shop.owner_user_id, now, paymentPrefix: myPayment(me.id), policyVersion: 'scenario' }),
  ]);
  return [`${shop.name}의 기존 고객이 됐어요(3일 전 이용 완료). 이 샵의 신규 고객 전용 매물은 이제 안 보여야 해요.`];
}

async function customerNew(sql, me, key) {
  const shop = await seedShop(sql, key);
  const mine = () => sql`
    select o.id from orders o join slots sl on sl.id = o.slot_id
    where o.payment_id like ${`${myPayment(me.id)}%`} and sl.shop_id = ${shop.id}`;
  await deleteBookings(sql, mine);
  await deleteSlots(
    sql,
    () => sql`select id from slots where shop_id = ${shop.id} and menu_description like ${`${myTag(me.id)}%`}`,
  );
  const [{ n }] = await sql`
    select count(*)::int as n from reservations r join slots sl on sl.id = r.slot_id
    join customers c on c.id = r.customer_id
    where c.user_id = ${me.id} and sl.shop_id = ${shop.id} and r.status in ('confirmed', 'completed')`;
  if (n > 0) return [`이 명령이 만들지 않은 ${shop.name} 이용 이력이 ${n}건 있어서 신규 고객으로 되돌리지 못했어요.`];
  return [`${shop.name}의 신규 고객이 됐어요. 이 샵의 신규 고객 전용 매물이 보여야 해요.`];
}

async function myReservations(sql, me, key, now) {
  const customerId = await ensureCustomer(sql, me.id);
  const shop = await seedShop(sql, key);
  const tag = `${myTag(me.id)} reservations`;
  // 지난번에 만든 내 예약 세트를 먼저 지운다(다시 실행해도 한 벌만)
  const prev = () => sql`
    select o.id from orders o join slots sl on sl.id = o.slot_id
    where o.payment_id like ${`${myPayment(me.id)}%`} and sl.menu_description = ${tag}`;
  await deleteBookings(sql, prev);
  await deleteSlots(sql, () => sql`select id from slots where menu_description = ${tag}`);

  const base = floorHour(now).getTime();
  const plan = [
    { label: '예정', status: 'reserved', at: base + 4 * DAY },
    { label: '이용 완료', status: 'completed', at: base - 2 * DAY },
    { label: '취소', status: 'cancelled', at: base + 5 * DAY },
    { label: '노쇼', status: 'completed', at: base - DAY, visit: 'no_show' },
  ];
  const out = [];
  const bookings = [];
  for (const [i, p] of plan.entries()) {
    const menu = shop.menus[i % shop.menus.length];
    const slot = await insertSlot(
      sql,
      slotRow({ shopId: shop.id, menu, startAt: new Date(p.at), status: p.status, description: tag, createdBy: shop.owner_user_id, now }),
    );
    bookings.push(
      bookingRows({ slot, customerId, recordedBy: shop.owner_user_id, now, visit: p.visit, paymentPrefix: myPayment(me.id), policyVersion: 'scenario' }),
    );
    out.push(`- ${p.label} · ${shop.name} · ${fmt(slot.start_at)} · ${designerLabel(slot)}`);
  }
  await insertBookings(sql, bookings);
  return ['내 예약 4건을 만들었어요(내 예약 탭 확인용).', ...out];
}

/**
 * 시나리오가 만든 내 쿠폰. 원장님 귀책 보상 쿠폰(X-207)은 원인 예약이 꼭 있어서, 원인 예약이 빈 내 쿠폰을 시나리오가 만든 것으로 본다
 */
const scenarioCoupons = (sql, customerId) =>
  sql`select id from coupons where customer_id = ${customerId} and source_reservation_id is null`;

/** 시나리오 쿠폰을 지우고 남은 장수를 돌려준다. 테스트 결제 주문이 가리키는 쿠폰은 주문이 남아 있어서 지우지 않는다 */
async function deleteScenarioCoupons(sql, customerId) {
  await sql`
    delete from coupons c where c.id in (${scenarioCoupons(sql, customerId)})
      and not exists (select 1 from orders o where o.coupon_id = c.id)`;
  const [left] = await sql`select count(*)::int as n from coupons where id in (${scenarioCoupons(sql, customerId)})`;
  return left.n;
}

async function myCoupons(sql, me, now) {
  const customerId = await ensureCustomer(sql, me.id);
  // 지난번에 만든 쿠폰을 먼저 지운다(다시 실행해도 한 벌만)
  const kept = await deleteScenarioCoupons(sql, customerId);
  const plan = [
    { label: '쓸 수 있음(기한 넉넉)', expiresAt: new Date(now.getTime() + COUPON_VALID_DAYS * DAY) },
    { label: '쓸 수 있음(기한 3일 남음)', expiresAt: new Date(now.getTime() + 3 * DAY) },
    { label: '기한 지남', expiresAt: new Date(now.getTime() - DAY) },
  ];
  const rows = plan.map((p) => ({
    customer_id: customerId,
    amount: COUPON_AMOUNT,
    reason: 'owner_fault_compensation',
    issued_at: new Date(p.expiresAt.getTime() - COUPON_VALID_DAYS * DAY),
    expires_at: p.expiresAt,
  }));
  await sql`insert into coupons ${sql(rows)}`;
  const out = [
    `내 쿠폰 ${plan.length}장을 넣었어요(쿠폰 고르기 확인용, ${COUPON_AMOUNT.toLocaleString('ko-KR')}원).`,
    ...plan.map((p) => `- ${p.label} · ${fmt(p.expiresAt)}까지`),
  ];
  if (kept > 0) out.push(`테스트 결제에 쓴 시나리오 쿠폰 ${kept}장은 주문이 남아 있어서 그대로 뒀어요.`);
  return out;
}

/**
 * 시드의 결제 중 매물을 다시 10분 결제 중으로 바꾼다(12/6 nnoinn). 시드를 다시 넣으면 매물 id가 모두 바뀌어 확인 주소가 깨져서,
 * 시드 고객이 홀딩했다가 시간이 지나 풀린 매물을 그 고객 그대로 다시 켠다. 한 사람은 하나만 홀딩하므로(C-404) 고객마다 가장 최근에
 * 홀딩한 매물 하나만 본다. 게시중이 아니거나 시작이 지났거나, 같은 묶음(S-110)에 예약이나 다른 사람의 결제 중이 있으면 건너뛴다
 * (같은 묶음 판단은 src/server/slots/same-time.ts의 sameTimeConflict와 같다)
 */
async function seedHolds(sql, now) {
  const expires = new Date(now.getTime() + HOLD_MINUTES * 60 * 1000);
  const rows = await sql`
    with latest as (
      select distinct on (s.hold_customer_id) s.id
      from slots s
      join customers c on c.id = s.hold_customer_id
      join profiles p on p.id = c.user_id
      where p.email like ${`%@${SEED_EMAIL_DOMAIN}`}
      order by s.hold_customer_id, s.hold_expires_at desc nulls last
    )
    update slots s set hold_expires_at = ${expires}
    from latest, shops sh, customers c
    where s.id = latest.id and sh.id = s.shop_id and c.id = s.hold_customer_id
      and s.window_id is null and s.status = 'published' and s.publish_at <= ${now} and s.start_at > ${now}
      and not exists (
        select 1 from slots o
        where o.shop_id = s.shop_id and o.id <> s.id
          and tstzrange(o.start_at, o.end_at) && tstzrange(s.start_at, s.end_at)
          and (o.designer_id is null or s.designer_id is null or o.designer_id = s.designer_id)
          and (o.status = 'reserved'
            or (o.status = 'published' and o.hold_expires_at > ${now}
              and o.hold_customer_id is distinct from s.hold_customer_id))
      )
    returning s.start_at, s.menu_name, s.designer_name, sh.name as shop_name, c.nickname`;
  if (rows.length === 0) {
    return ['다시 켤 시드 결제 중 매물이 없어요. 매물 시작이 지났으면 시드를 다시 넣어 달라고 해 주세요.'];
  }
  return [
    ...rows.map((row) => `${row.shop_name} ${fmt(row.start_at)} ${designerLabel(row)} 매물을 다시 결제 중으로 바꿨어요(결제하는 고객: ${row.nickname}).`),
    `${fmt(expires)}에 풀려요.`,
  ];
}

async function holdByOther(sql, now) {
  const shop = await seedShop(sql, 'a');
  const holder = await seedCustomer(sql, 'a');
  const [slot] = await sql`
    select id, start_at, menu_name from slots
    where shop_id = ${shop.id} and status = 'published' and start_at > ${new Date(now.getTime() + HOUR)}
      and (hold_expires_at is null or hold_expires_at <= ${now})
    order by start_at limit 1`;
  if (!slot) return ['결제 중으로 바꿀 게시중 매물이 없어요. 시드를 다시 넣어 달라고 해 주세요.'];
  const expires = new Date(now.getTime() + HOLD_MINUTES * 60 * 1000);
  await sql`update slots set hold_customer_id = ${holder}, hold_expires_at = ${expires} where id = ${slot.id}`;
  return [`${shop.name} ${fmt(slot.start_at)} ${slot.menu_name} 매물을 다른 고객이 결제 중이에요. ${fmt(expires)}에 풀려요.`];
}

async function ownerShop(sql, me, statusValue, now) {
  if (!SHOP_STATUSES.includes(statusValue)) {
    throw new ScenarioError('입점 상태는 pending(승인 대기), approved(승인), rejected(반려) 중 하나로 넣어 주세요.');
  }
  let [owner] = await sql`select id from owners where user_id = ${me.id}`;
  if (!owner) {
    [owner] = await sql`insert into owners ${sql({ user_id: me.id, name: `${TAG} 원장님`, phone: '000-0000-0000' })} returning id`;
  }
  let shop = await myShop(sql, me.id);
  if (!shop) {
    [shop] = await sql`insert into shops ${sql({
      owner_id: owner.id,
      name: `${TAG} 내 샵`,
      category: 'hair',
      phone: '000-0000-0000',
      road_address: '경기 안산시 상록구 시나리오로 1',
      sido: '경기',
      sigungu: '안산시 상록구',
      sigungu_code: '41271',
      location: 'SRID=4326;POINT(126.8389 37.3006)',
      business_name: `${TAG} 내 샵`,
      representative_name: `${TAG} 원장님`,
      business_registration_number: '000-00-00000',
      opened_on: '2021-03-02',
      business_doc_path: `${myShopDoc(me.id)}business-doc.jpg`,
      applied_at: new Date(now.getTime() - DAY),
    })} returning id, name`;
    await sql`insert into menus ${sql({ shop_id: shop.id, service_type: 'cut', name: `${TAG} 커트`, list_price: 25000, duration_minutes: 60, sort_order: 0 })}`;
  }
  await sql`update shops set
    status = ${statusValue},
    rejection_reason = ${statusValue === 'rejected' ? `${TAG} 사업자등록증 사진이 흐려요. 다시 올려 주세요.` : null},
    reviewed_at = ${statusValue === 'pending' ? null : now},
    updated_at = ${now}
    where id = ${shop.id}`;
  return [`내 샵(${shop.name})을 ${SHOP_STATUS_LABEL[statusValue]} 상태로 바꿨어요.`];
}

async function ownerSlots(sql, me, now) {
  const shop = await myShop(sql, me.id);
  if (!shop) throw new ScenarioError('내 샵이 없어요. 먼저 owner-shop approved를 실행해 주세요.');
  // 보이는 메뉴를 차례로 돌려 쓴다. 메뉴마다 디자이너 이름을 넣어 두면 매물에 여러 디자이너가 섞인다(S-110, 12/6)
  let menus = await visibleMenus(sql, shop.id);
  if (menus.length === 0) {
    menus = await sql`insert into menus ${sql({ shop_id: shop.id, service_type: 'cut', name: `${TAG} 커트`, list_price: 25000, duration_minutes: 60, sort_order: 0 })}
      returning id, service_type, name, list_price, duration_minutes, designer_name, designer_id`;
  }
  const tag = `${myTag(me.id)} owner`;
  const prev = () => sql`select o.id from orders o join slots sl on sl.id = o.slot_id where sl.menu_description = ${tag}`;
  await deleteBookings(sql, prev);
  await deleteSlots(sql, () => sql`select id from slots where menu_description = ${tag}`);

  const [ownerRow] = await sql`select user_id from owners where user_id = ${me.id}`;
  const b = await seedCustomer(sql, 'b');
  const c = await seedCustomer(sql, 'c');
  const base = floorHour(now).getTime();
  const plan = [
    { label: '게시예정', status: 'scheduled', at: base + 72 * HOUR },
    { label: '게시중', status: 'published', at: base + 5 * HOUR },
    { label: '마감(팔리지 않고 시작 지남)', status: 'published', at: base - 3 * HOUR },
    { label: '마감(직접 마감)', status: 'closed', at: base + 10 * HOUR, closeReason: 'other_channel' },
    { label: '예약됨', status: 'reserved', at: base + 8 * HOUR, customer: c },
    { label: '예약됨(시작 지남, 처리 필요)', status: 'reserved', at: base - 12 * HOUR, customer: c },
    { label: '취소(고객 취소)', status: 'cancelled', at: base + 26 * HOUR, customer: b },
    { label: '완료', status: 'completed', at: base - 26 * HOUR, customer: b },
  ];
  const out = [];
  const bookings = [];
  for (const [i, p] of plan.entries()) {
    const menu = menus[i % menus.length];
    const slot = await insertSlot(
      sql,
      slotRow({ shopId: shop.id, menu, startAt: new Date(p.at), status: p.status, description: tag, createdBy: ownerRow.user_id, closeReason: p.closeReason ?? null, now }),
    );
    if (p.customer) {
      bookings.push(
        bookingRows({ slot, customerId: p.customer, recordedBy: me.id, now, paymentPrefix: myPayment(me.id), policyVersion: 'scenario' }),
      );
    }
    out.push(`- ${p.label} · ${fmt(slot.start_at)} · ${designerLabel(slot)}`);
  }
  await insertBookings(sql, bookings);
  if (shop.status !== 'approved') out.push(`※ 내 샵은 지금 ${SHOP_STATUS_LABEL[shop.status]}이라 고객 화면에는 안 보여요.`);
  return [`내 샵에 매물 ${plan.length}개를 만들었어요.`, ...out];
}

async function reset(sql, me) {
  const myOrders = () => sql`select id from orders where payment_id like ${`${myPayment(me.id)}%`}`;
  await deleteBookings(sql, myOrders);
  // 시나리오가 만든 내 샵: 그 샵의 예약·매물·메뉴까지 지운다
  const scenarioShops = () => sql`select id from shops where business_doc_path like ${`${myShopDoc(me.id)}%`}`;
  const shopOrders = () => sql`select o.id from orders o join slots sl on sl.id = o.slot_id where sl.shop_id in (${scenarioShops()})`;
  await deleteBookings(sql, shopOrders);
  await deleteSlots(
    sql,
    () => sql`select id from slots where menu_description like ${`${myTag(me.id)}%`} or shop_id in (${scenarioShops()})`,
  );
  // 시나리오 샵에 남은 샵 신고(C-311, #616)
  await sql`delete from reports where shop_id in (${scenarioShops()})`;
  await sql`delete from shop_images where shop_id in (${scenarioShops()})`;
  await sql`delete from payout_accounts where shop_id in (${scenarioShops()})`;
  // 정가 변경 기록(A-113, 0033)은 시나리오 샵 메뉴의 정가를 고치면 생긴다
  await sql`delete from menu_price_changes where menu_id in (select id from menus where shop_id in (${scenarioShops()}))`;
  await sql`delete from menus where shop_id in (${scenarioShops()})`;
  // 디자이너 목록(S-414, 0035)은 샵을 가리키고 메뉴·매물이 가리켜서 그것들 뒤, 샵 앞에 지운다
  await sql`delete from designers where shop_id in (${scenarioShops()})`;
  // AI 입점 심사 결과(A-115, 0034)는 시나리오 샵이 입점을 신청하면 생긴다
  await sql`delete from shop_reviews where shop_id in (${scenarioShops()})`;
  const removedShops = await sql`delete from shops where id in (${scenarioShops()}) returning id`;
  const out = ['이 명령이 만든 예약·매물을 지웠어요.'];
  if (removedShops.length > 0) out.push('시나리오가 만든 내 샵을 지웠어요.');
  const [myCustomer] = await sql`select id from customers where user_id = ${me.id}`;
  if (myCustomer) {
    const kept = await deleteScenarioCoupons(sql, myCustomer.id);
    if (kept > 0) out.push(`테스트 결제에 쓴 시나리오 쿠폰 ${kept}장은 주문이 남아 있어서 그대로 뒀어요.`);
  }
  // 시나리오가 만든 계정은 다른 데이터가 없을 때만 지운다. AI 호출 기록(0034)은 샵이 없는 시나리오 원장님 것만 같이 지운다
  await sql`
    delete from ai_calls where owner_id in (
      select o.id from owners o where o.user_id = ${me.id} and o.name like ${`${TAG}%`}
        and not exists (select 1 from shops s where s.owner_id = o.id))`;
  const owners = await sql`
    delete from owners o where o.user_id = ${me.id} and o.name like ${`${TAG}%`}
      and not exists (select 1 from shops s where s.owner_id = o.id) returning id`;
  if (owners.length > 0) out.push('시나리오가 만든 원장님 계정을 지웠어요.');
  try {
    const customers = await sql.savepoint((sp) => sp`
      delete from customers c where c.user_id = ${me.id} and c.nickname like ${`${TAG}%`}
        and not exists (select 1 from orders o where o.customer_id = c.id) returning id`);
    if (customers.length > 0) out.push('시나리오가 만든 고객 계정을 지웠어요.');
  } catch {
    out.push('고객 계정은 다른 기록(찜·관심 동네 등)이 있어서 남겨 뒀어요.');
  }
  return out;
}

/**
 * 시나리오 하나를 실행하고 안내 문구 줄을 돌려준다. 트랜잭션 안에서 부른다
 * @param {import('postgres').TransactionSql} sql
 * @param {{ email: string, command: string, arg?: string, now: Date }} options
 */
export async function runScenario(sql, { email, command, arg, now }) {
  if (!COMMANDS[command]) throw new ScenarioError(`모르는 명령이에요: ${command}\n${usage()}`);
  const me = await findMe(sql, email);
  switch (command) {
    case 'status':
      return status(sql, me, now);
    case 'customer-existing':
      return customerExisting(sql, me, arg, now);
    case 'customer-new':
      return customerNew(sql, me, arg);
    case 'my-reservations':
      return myReservations(sql, me, arg ?? 'd', now);
    case 'my-coupons':
      return myCoupons(sql, me, now);
    case 'hold-by-other':
      return holdByOther(sql, now);
    case 'seed-holds':
      return seedHolds(sql, now);
    case 'owner-shop':
      return ownerShop(sql, me, arg, now);
    case 'owner-slots':
      return ownerSlots(sql, me, now);
    case 'reset':
      return reset(sql, me);
  }
  return [];
}

function usage() {
  const lines = Object.entries(COMMANDS).map(([name, desc]) => `  ${name.padEnd(18)} ${desc}`);
  const shops = SEED_SHOPS.filter((s) => s.status === 'approved').map((s) => `${s.key} ${s.name}`).join(', ');
  return `npm run scenario -- <명령> --email <로그인 이메일> [값]\n${lines.join('\n')}\n<샵>: ${shops}`;
}

async function main() {
  const args = process.argv.slice(2);
  const emailAt = args.indexOf('--email');
  const email = emailAt >= 0 ? args[emailAt + 1] : undefined;
  const positional = args.filter((a, i) => !a.startsWith('--') && i !== emailAt + 1);
  const [command, arg] = positional;
  if (!command) {
    console.log(usage());
    return;
  }
  const { sql } = await openDevDb('시나리오 명령');
  try {
    const lines = await sql.begin((tx) => runScenario(tx, { email, command, arg, now: new Date() }));
    console.log(lines.join('\n'));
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
