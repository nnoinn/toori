// 디자인을 볼 때 쓰는 샘플과 앞으로 한 달 치 매물을 개발 DB에 더한다(12/29 nnoinn). 내용은 scripts/seed-more-data.mjs.
// **아무것도 지우지 않는다.** 시드(npm run db:seed)는 지우고 다시 넣어서 팀원이 샘플 샵에서 시험한 예약까지 지우기 때문이다.
// 여러 번 실행해도 된다: 샵과 계정은 한 번만 만들고, 매물은 비어 있는 시간에만 더한다. 모두가 같이 보는 데이터라 nnoinn·강규민만 실행한다.
// 실행: npm run db:seed:more -- --yes      넣어 보고 모두 되돌리기(확인용): npm run db:seed:more -- --dry-run

import { readdir, readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';

import { bookingRows, DAY, HOUR, openDevDb, PUBLISH_BEFORE_HOURS, salePrice } from './dev-db.mjs';
import {
  adminClient,
  ensureSeedUsers,
  seedBusinessNumber,
  upsertSeedProfiles,
} from './seed.mjs';
import { SEED_EMAIL_DOMAIN } from './seed-data.mjs';
import { MORE_ACCOUNTS, MORE_CUSTOMERS, MORE_PHOTOS, MORE_SHOPS } from './seed-more-data.mjs';

const KST = 9 * HOUR;
const HALF_HOUR = HOUR / 2;
const RATES = [10, 20, 30, 40, 50];
/** 매물을 올리는 시각 후보(한국 시간). 샵마다 다른 것을 돌아가며 써서 하루 종일 6시간 안에 시작하는 매물이 있다 */
const START_HOURS = [10, 11.5, 13, 14.5, 16, 17.5, 19];
/** 하루에 올릴 매물 수를 따로 정하지 않은 샵 */
const DEFAULT_LISTINGS = [2, 3, 1];
const CHUNK = 500;
const PAYMENT_PREFIX = 'seed_more_';
/** 매물이 하나도 없는 화면을 보는 샵(시흥시 L). 여기에는 매물을 더하지 않는다 */
const EMPTY_SHOPS = ['l'];

const kstMidnight = (ms) => Math.floor((ms + KST) / DAY) * DAY - KST;
const clockHours = (text) => Number(text.slice(0, 2)) + Number(text.slice(3)) / 60;

/** 그날 여는 시각과 닫는 시각(ms). 쉬는 날이면 null, 영업시간을 적지 않은 샵은 10~20시로 본다 */
export function openRange(hours, midnight) {
  const weekday = new Date(midnight + KST).getUTCDay();
  const day = hours.find((h) => h.weekday === weekday);
  if (day?.closed) return null;
  if (!day) return hours.length === 0 ? { open: midnight + 10 * HOUR, close: midnight + 20 * HOUR } : null;
  return { open: midnight + clockHours(day.open) * HOUR, close: midnight + clockHours(day.close) * HOUR };
}

/** 이미 쓰는 시간. 같은 디자이너이거나 한쪽이라도 디자이너가 비어 있으면 겹친 것으로 본다(S-110의 '같은 묶음') */
export function createBusy(taken = []) {
  const list = [...taken];
  return {
    isFree: (start, end, designerId) =>
      !list.some(
        (b) =>
          b.start < end &&
          start < b.end &&
          (!b.designerId || !designerId || b.designerId === designerId),
      ),
    add: (start, end, designerId) => list.push({ start, end, designerId }),
  };
}

async function insertRows(sql, table, rows) {
  for (let i = 0; i < rows.length; i += CHUNK) {
    await sql`insert into ${sql(table)} ${sql(rows.slice(i, i + CHUNK))}`;
  }
}

/** 새 샵과 원장님 계정, 디자이너, 메뉴. 이미 있으면 그대로 둔다 */
async function addShops(sql, { now, userIds }) {
  const added = [];
  for (const [i, shop] of MORE_SHOPS.entries()) {
    const userId = userIds[`owner-${shop.key}`];
    const [exists] = await sql`select id from owners where user_id = ${userId}`;
    if (exists) continue;
    const ownerId = crypto.randomUUID();
    const shopId = crypto.randomUUID();
    const ownerName = `샘플 원장 ${shop.key.toUpperCase()}`;
    const tail = String(i + 1).padStart(4, '0');
    await sql`insert into owners ${sql({ id: ownerId, user_id: userId, name: ownerName, phone: `010-0002-${tail}` })}`;
    await sql`insert into shops ${sql({
      id: shopId,
      owner_id: ownerId,
      name: shop.name,
      category: shop.category,
      phone: `031-001-${tail}`,
      road_address: `경기 ${shop.area.sigungu} 샘플대로 ${i + 1}`,
      jibun_address: `경기 ${shop.area.sigungu} ${shop.dong} ${200 + i}`,
      address_detail: shop.addressDetail ?? null,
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
      business_registration_number: seedBusinessNumber(901 + i),
      opened_on: '2020-05-01',
      business_doc_path: `seed/${shop.key}/business-doc.jpg`,
      status: 'approved',
      applied_at: new Date(now.getTime() - 50 * DAY),
      reviewed_at: new Date(now.getTime() - 49 * DAY),
    })}`;
    const designers = (shop.designers ?? []).map((designer, sortOrder) => ({
      id: crypto.randomUUID(),
      shop_id: shopId,
      ...designer,
      sort_order: sortOrder,
    }));
    await insertRows(sql, 'designers', designers);
    await insertRows(
      sql,
      'menus',
      shop.menus.map((menu, sortOrder) => ({
        shop_id: shopId,
        service_type: menu.serviceType,
        name: menu.name,
        description: menu.description ?? null,
        list_price: menu.price,
        duration_minutes: menu.minutes,
        sort_order: sortOrder,
        hidden_at: menu.hidden ? now : null,
        designer_name: menu.designer ?? null,
        designer_id: designers.find((d) => d.name === menu.designer)?.id ?? null,
        extra_options: sql.json((menu.options ?? []).map((o) => ({ id: crypto.randomUUID(), ...o }))),
      })),
    );
    added.push(shop.key);
  }
  return added;
}

async function addCustomers(sql, { now, userIds }) {
  for (const [i, customer] of MORE_CUSTOMERS.entries()) {
    const userId = userIds[`customer-${customer.key}`];
    const [exists] = await sql`select id from customers where user_id = ${userId}`;
    if (exists) continue;
    await sql`insert into customers ${sql({
      user_id: userId,
      name: customer.name,
      nickname: customer.nickname,
      phone: `010-0003-${String(i + 1).padStart(4, '0')}`,
      onboarding_seen_at: now,
    })}`;
  }
}

/** 승인된 샘플 샵 전부와 메뉴, 이미 쓰는 시간. key는 owner-<key>@seed.test의 key */
async function readShops(sql, now) {
  const shops = await sql`
    select s.id, s.business_hours as hours, o.user_id as owner_user_id,
      split_part(split_part(p.email, '@', 1), 'owner-', 2) as key
    from shops s join owners o on o.id = s.owner_id join profiles p on p.id = o.user_id
    where s.status = 'approved' and p.email like ${`owner-%@${SEED_EMAIL_DOMAIN}`}
    order by p.email`;
  const ids = shops.map((shop) => shop.id);
  const menus = await sql`
    select id, shop_id, service_type, name, description, list_price, duration_minutes, designer_name, designer_id, extra_options
    from menus where shop_id in ${sql(ids)} and hidden_at is null order by sort_order`;
  const since = new Date(now.getTime() - 60 * DAY);
  const taken = await sql`
    select shop_id, start_at, end_at, designer_id from slots
    where shop_id in ${sql(ids)} and start_at > ${since} and status in ('scheduled', 'published', 'reserved', 'completed')
    union all
    select w.shop_id, w.start_at, w.end_at, m.designer_id
    from slot_windows w join slot_window_menus m on m.window_id = w.id
    where w.shop_id in ${sql(ids)} and w.start_at > ${since} and w.status in ('scheduled', 'published')`;
  return shops.map((shop) => ({
    ...shop,
    menus: menus.filter((menu) => menu.shop_id === shop.id),
    busy: createBusy(
      taken
        .filter((row) => row.shop_id === shop.id)
        .map((row) => ({ start: row.start_at.getTime(), end: row.end_at.getTime(), designerId: row.designer_id })),
    ),
  }));
}

/** 앱이 매물을 올릴 때처럼 메뉴 내용을 복사한 값(매물과 시간대 서비스가 같이 쓴다) */
const copyMenu = (sql, menu, rate) => ({
  menu_id: menu.id,
  service_type: menu.service_type,
  menu_name: menu.name,
  menu_description: menu.description,
  designer_name: menu.designer_name,
  designer_id: menu.designer_id,
  list_price: menu.list_price,
  duration_minutes: menu.duration_minutes,
  extra_options: sql.json(menu.extra_options),
  discount_rate: rate,
  sale_price: salePrice(menu.list_price, rate),
});

const publishAtOf = (start) => new Date(start - PUBLISH_BEFORE_HOURS * HOUR);

function slotRow(sql, { shop, menu, start, rate, status, now, newOnly = false, closeReason = null }) {
  return {
    id: crypto.randomUUID(),
    shop_id: shop.id,
    ...copyMenu(sql, menu, rate),
    new_customer_only: newOnly,
    start_at: new Date(start),
    end_at: new Date(start + menu.duration_minutes * 60 * 1000),
    publish_at: publishAtOf(start),
    status: status ?? (publishAtOf(start) <= now ? 'published' : 'scheduled'),
    closed_at: closeReason ? new Date(Math.min(now.getTime(), start) - HOUR) : null,
    close_reason: closeReason,
    created_by: shop.owner_user_id,
  };
}

/** 오늘부터 days일 동안의 매물과 시간대 매물. 이미 쓰는 시간은 건너뛴다 */
export function planListings(sql, shops, { now, days }) {
  const slots = [];
  const windows = [];
  const windowMenus = [];
  const earliest = now.getTime() + HALF_HOUR;
  shops.forEach((shop, i) => {
    if (shop.menus.length === 0 || EMPTY_SHOPS.includes(shop.key)) return;
    const perDay = MORE_SHOPS.find((s) => s.key === shop.key)?.listings;
    for (let d = 0; d < days; d += 1) {
      const range = openRange(shop.hours, kstMidnight(now.getTime()) + d * DAY);
      if (!range) continue;

      // 나흘에 하루는 오후에 시간대 매물을 연다. 메뉴가 하나뿐인 샵은 빼고, 서비스는 여섯 개까지만 담는다
      if ((i + d) % 4 === 0 && shop.menus.length > 1) {
        const start = range.open + 3 * HOUR;
        const end = start + (2 + (i % 3)) * HOUR;
        const inWindow = shop.menus
          .filter((menu) => menu.duration_minutes * 60 * 1000 <= end - start)
          .slice(0, 6);
        if (
          start > earliest &&
          inWindow.length > 0 &&
          inWindow.every((menu) => shop.busy.isFree(start, end, menu.designer_id))
        ) {
          const id = crypto.randomUUID();
          windows.push({
            id,
            shop_id: shop.id,
            start_at: new Date(start),
            end_at: new Date(end),
            publish_at: publishAtOf(start),
            status: publishAtOf(start) <= now ? 'published' : 'scheduled',
            new_customer_only: (i + d) % 8 === 0,
            created_by: shop.owner_user_id,
          });
          inWindow.forEach((menu, k) => {
            windowMenus.push({ window_id: id, ...copyMenu(sql, menu, RATES[(i + d + k) % RATES.length]) });
            shop.busy.add(start, end, menu.designer_id);
          });
        }
      }

      const count = perDay ?? DEFAULT_LISTINGS[(i + d) % DEFAULT_LISTINGS.length];
      for (let k = 0; k < count; k += 1) {
        const menu = shop.menus[(i + d + k * 3) % shop.menus.length];
        const start = kstMidnight(range.open) + START_HOURS[(i * 3 + d * 2 + k * 2) % START_HOURS.length] * HOUR;
        const end = start + menu.duration_minutes * 60 * 1000;
        if (start < Math.max(earliest, range.open) || end > range.close) continue;
        if (!shop.busy.isFree(start, end, menu.designer_id)) continue;
        shop.busy.add(start, end, menu.designer_id);
        slots.push(
          slotRow(sql, {
            shop,
            menu,
            start,
            rate: RATES[(i * 2 + d + k) % RATES.length],
            newOnly: (i + d + k) % 9 === 0,
            now,
          }),
        );
      }
    }
  });
  return { slots, windows, windowMenus };
}

/** 그 시각에서 가장 가까운 빈 시간. 지난 예약은 앞으로 당기고(step이 음수) 앞으로의 예약은 뒤로 민다 */
function freeStart(shop, menu, from, step = HALF_HOUR) {
  const minutes = menu.duration_minutes * 60 * 1000;
  let start = Math.floor(from / HALF_HOUR) * HALF_HOUR;
  while (!shop.busy.isFree(start, start + minutes, menu.designer_id)) start += step;
  shop.busy.add(start, start + minutes, menu.designer_id);
  return start;
}

/** 손님 E와 샵 P에 상태마다 다른 예약, 쿠폰, 이의제기, 문의, 알림을 넣는다. 앞으로의 예약이 남아 있으면 넣지 않는다 */
async function addCases(sql, { now, userIds, shops, adminId, withHistory }) {
  const [e] = await sql`select id from customers where user_id = ${userIds['customer-e']}`;
  const [coming] = await sql`
    select 1 from reservations r join slots s on s.id = r.slot_id
    where r.customer_id = ${e.id} and r.status = 'confirmed' and s.start_at > ${now} limit 1`;
  if (coming) return 0;
  const others = await sql`
    select c.id from customers c join profiles p on p.id = c.user_id
    where p.email in ${sql(['b', 'c', 'd'].map((key) => `customer-${key}@${SEED_EMAIL_DOMAIN}`))} order by p.email`;
  const p = shops.find((shop) => shop.key === 'p');
  const s = shops.find((shop) => shop.key === 's');
  const longest = p.menus.reduce((a, b) => (b.name.length > a.name.length ? b : a));
  const withOptions = p.menus.filter((menu) => menu.extra_options.length > 0);
  const t = now.getTime();
  /** 오늘부터 n일 뒤 hour시, 적어도 한 시간 전에 지나간 n일 전 hour시(한국 시간) */
  const comingAt = (n, hour) => kstMidnight(t) + n * DAY + hour * HOUR;
  const pastAt = (n, hour) => {
    const at = kstMidnight(t) - n * DAY + hour * HOUR;
    return at > t - HOUR ? at - DAY : at;
  };

  const slots = [];
  const bookings = [];
  const refunds = [];
  /** 예약 하나. change로 주문·예약·환불을 상황에 맞게 고친다 */
  const book = ({ shop = p, menu, at, status = 'reserved', rate = 30, customerId = e.id, visit, cancelHours, options = [], coupon = 0, change }) => {
    // 지난 예약은 뒤로 물러나며 빈 시간을 찾는다(앞으로 가면 아직 시작하지 않은 예약이 될 수 있다)
    const start = freeStart(shop, menu, at, at < t ? -HALF_HOUR : HALF_HOUR);
    const slot = slotRow(sql, { shop, menu, start, rate, status, now });
    const booking = bookingRows({
      slot,
      customerId,
      recordedBy: shop.owner_user_id,
      now,
      visit,
      cancelledAt: cancelHours === undefined ? undefined : new Date(Math.min(start - cancelHours * HOUR, t - HALF_HOUR)),
      paymentPrefix: PAYMENT_PREFIX,
      policyVersion: 'seed',
    });
    const optionsAmount = options.reduce((sum, o) => sum + o.amount, 0);
    Object.assign(booking.order, {
      extra_options: sql.json(options),
      options_amount: optionsAmount,
      coupon_amount: coupon,
      amount: slot.sale_price + optionsAmount - coupon,
    });
    Object.assign(booking.reservation, { voided_at: null, new_customer: false });
    change?.(booking, slot);
    slots.push(slot);
    bookings.push(booking);
    if (booking.refund) refunds.push(booking.refund);
    return { slot, ...booking };
  };
  /** 손님이 취소한 것이 아닌 환불(원장님 사정·합의·무효) */
  const refundOf = (booking, reason, penaltyRate, processedAt) => {
    const amount = booking.order.amount;
    const refund = Math.floor((amount * (100 - penaltyRate)) / 100);
    return {
      order_id: booking.order.id,
      reservation_id: booking.reservation.id,
      reason,
      band: null,
      penalty_rate: penaltyRate,
      refund_amount: refund,
      penalty_amount: amount - refund,
      processed_at: processedAt,
    };
  };

  // 앞으로의 예약: 곧 시작, 내일(옵션 셋), 이름이 가장 긴 메뉴, 합의 후 취소 요청을 받은 예약
  book({ menu: p.menus[0], at: comingAt(1, 11), rate: 20 });
  book({ menu: withOptions[1], at: comingAt(1, 18.5), options: withOptions[1].extra_options.slice(0, 3) });
  book({ menu: longest, at: comingAt(2, 15), rate: 50 });
  const asked = book({ shop: s, menu: s.menus[0], at: comingAt(1, 16) });
  // 시작했는데 아직 방문 처리를 하지 않은 예약
  book({ menu: p.menus[2], at: pastAt(0, 18.5), customerId: others[0].id });
  book({ menu: p.menus[5], at: pastAt(0, 14.5) });
  // 끝난 예약: 이용 완료, 쿠폰을 쓴 예약(별점 있음), 노쇼(이의제기 중), 이용 완료(이의제기 끝남)
  book({ menu: p.menus[9], at: pastAt(1, 13), status: 'completed', visit: 'visited' });
  const withCoupon = book({ menu: p.menus[14], at: pastAt(3, 16), status: 'completed', visit: 'visited', coupon: 3000 });
  const noShow = book({ menu: p.menus[6], at: pastAt(1, 17.5), status: 'completed', visit: 'no_show' });
  const settled = book({ shop: s, menu: s.menus[1], at: pastAt(6, 14), status: 'completed', visit: 'visited', options: s.menus[1].extra_options.slice(0, 1) });
  // 손님 취소 세 구간(70%·50% 환불, 환불 없음)
  book({ menu: p.menus[1], at: comingAt(2, 14.5), status: 'cancelled', cancelHours: 31 });
  book({ menu: p.menus[10], at: comingAt(1, 13), status: 'cancelled', cancelHours: 10 });
  book({ menu: p.menus[15], at: pastAt(0, 19), status: 'cancelled', cancelHours: 4 });
  // 원장님 사정 취소, 합의 후 취소, 무효
  const canceledAt = new Date(t - 2 * DAY);
  const cancelBy = (actor, reason, refundReason, penaltyRate, extra = {}) => (booking, slot) => {
    Object.assign(booking.reservation, {
      cancel_actor: actor,
      cancel_reason: reason,
      cancelled_at: canceledAt,
      hours_before_start_at_cancel: Math.round(((slot.start_at.getTime() - canceledAt.getTime()) / HOUR) * 10) / 10,
      ...extra,
    });
    booking.refund = refundOf(booking, refundReason, penaltyRate, canceledAt);
  };
  const ownerFault = book({ menu: p.menus[3], at: pastAt(1, 15), status: 'cancelled', cancelHours: 24, change: cancelBy('owner_fault', '디자이너가 갑자기 아파서 시술할 수 없게 됐어요', 'owner_fault', 0) });
  const agreed = book({ menu: p.menus[8], at: pastAt(1, 11), status: 'cancelled', cancelHours: 12, change: cancelBy('agreed', null, 'agreed_cancel', 50) });
  book({ menu: p.menus[4], at: pastAt(1, 19), status: 'cancelled', cancelHours: 1, change: cancelBy('admin', null, 'void', 0, { voided_at: canceledAt }) });

  // 샵 P의 지난 6주: 통계와 정산을 볼 거래, 팔리지 않은 매물과 직접 마감한 매물. 샵을 처음 만들 때만 넣는다
  for (let k = 0; k < (withHistory ? 45 : 0); k += 1) {
    const at = kstMidnight(t) - (2 + Math.floor(k * 0.9)) * DAY + START_HOURS[(k * 3) % START_HOURS.length] * HOUR;
    const cancelled = k % 9 === 4;
    book({
      menu: p.menus[(k * 5) % p.menus.length],
      at,
      status: cancelled ? 'cancelled' : 'completed',
      visit: k % 11 === 6 ? 'no_show' : 'visited',
      cancelHours: cancelled ? [30, 12, 3][k % 3] : undefined,
      rate: RATES[(k * 2) % RATES.length],
      customerId: others[k % others.length].id,
    });
    if (k % 3 !== 0) continue;
    const menu = p.menus[(k * 7 + 3) % p.menus.length];
    const start = freeStart(p, menu, at + 2 * HOUR, -HALF_HOUR);
    slots.push(slotRow(sql, { shop: p, menu, start, rate: RATES[k % 5], now, ...(k % 2 ? { status: 'closed', closeReason: 'other_channel' } : { status: 'published' }) }));
  }

  await insertRows(sql, 'slots', slots);
  const coupon = (rest) => ({ id: crypto.randomUUID(), customer_id: e.id, amount: 3000, reason: 'owner_fault_compensation', source_reservation_id: null, used_order_id: null, used_at: null, ...rest });
  const usedCoupon = coupon({ issued_at: new Date(t - 20 * DAY), expires_at: new Date(t + 70 * DAY) });
  await sql`insert into coupons ${sql(usedCoupon)}`;
  await insertRows(sql, 'orders', bookings.map((b) => ({ ...b.order, coupon_id: b.order.id === withCoupon.order.id ? usedCoupon.id : null })));
  await sql`update coupons set used_order_id = ${withCoupon.order.id}, used_at = ${withCoupon.order.paid_at} where id = ${usedCoupon.id}`;
  await insertRows(sql, 'reservations', bookings.map((b) => b.reservation));
  await insertRows(sql, 'refunds', refunds);

  await insertRows(sql, 'coupons', [
    coupon({ source_reservation_id: ownerFault.reservation.id, issued_at: canceledAt, expires_at: new Date(t + 88 * DAY) }),
    coupon({ issued_at: new Date(t - 87 * DAY), expires_at: new Date(t + 3 * DAY) }),
    coupon({ issued_at: new Date(t - 92 * DAY), expires_at: new Date(t - 2 * DAY) }),
  ]);
  await sql`insert into owner_penalties ${sql({ shop_id: p.id, reservation_id: ownerFault.reservation.id, amount: 5000, created_at: canceledAt })}`;
  await insertRows(sql, 'agreed_cancel_requests', [
    { reservation_id: asked.reservation.id, requested_by: s.owner_user_id, reason: 'other', reason_text: '원하시는 디자인이 예약한 서비스로는 어려워요. 전화로 이야기한 대로 취소를 부탁드려요.', status: 'requested', requested_at: new Date(t - HOUR), expires_at: new Date(t + 23 * HOUR), responded_at: null },
    { reservation_id: agreed.reservation.id, requested_by: p.owner_user_id, reason: 'style_mismatch', reason_text: null, status: 'agreed', requested_at: new Date(canceledAt.getTime() - HOUR), expires_at: new Date(canceledAt.getTime() + 23 * HOUR), responded_at: canceledAt },
  ]);
  await insertRows(sql, 'disputes', [
    { reservation_id: noShow.reservation.id, type: 'no_show', channel: 'app', content: '예약한 시간에 샵에 갔는데 문이 닫혀 있었어요. 10분쯤 기다리다가 전화를 두 번 했는데 받지 않으셨어요. 그런데 노쇼로 처리됐다는 알림을 받았어요. 샵 앞에서 찍은 사진과 통화 기록이 있어요.', status: 'open', received_at: new Date(t - 3 * HOUR), handled_by: null, handled_at: null, outcome: null, result: null },
    { reservation_id: settled.reservation.id, type: 'after_start', channel: 'app', content: '고른 옵션을 다 해 주지 않은 것 같아요.', status: 'resolved', received_at: new Date(t - 5 * DAY), handled_by: adminId, handled_at: new Date(t - 4 * DAY), outcome: 'no_change', result: '샵과 손님에게 확인했고, 옵션을 모두 한 사진이 있어서 그대로 두기로 했어요.' },
  ]);
  await sql`insert into reservation_ratings ${sql([{ reservation_id: withCoupon.reservation.id, score: 5 }])}`;

  const longQuestion = '예약을 바꾸고 싶은데 어디에서 하는지 찾지 못했어요. 시간만 한 시간 뒤로 미루고 싶고, 안 되면 취소하고 다시 예약하면 얼마를 돌려받는지 알고 싶어요. '.repeat(3).trim();
  await insertRows(sql, 'inquiries', [
    { customer_id: e.id, owner_id: null, category: 'booking_payment', body: longQuestion, status: 'open', answer: null, answered_by: null, answered_at: null, created_at: new Date(t - 2 * HOUR) },
    { customer_id: e.id, owner_id: null, category: 'how_to', body: '쿠폰은 어디에서 볼 수 있어요?', status: 'answered', answer: '내 정보의 쿠폰에서 볼 수 있어요. 쓸 수 있는 쿠폰은 예약 확인 화면에서 저절로 골라져요.', answered_by: adminId, answered_at: new Date(t - 3 * DAY), created_at: new Date(t - 4 * DAY) },
    { customer_id: null, owner_id: (await sql`select owner_id from shops where id = ${p.id}`)[0].owner_id, category: 'onboarding', body: '사업자등록증의 주소가 바뀌었는데 어디에서 고치나요?', status: 'open', answer: null, answered_by: null, answered_at: null, created_at: new Date(t - 6 * HOUR) },
  ]);
  const [listing] = await sql`select id from slots where shop_id = ${p.id} and status = 'published' and start_at > ${now} order by start_at limit 1`;
  await insertRows(sql, 'reports', [
    { customer_id: e.id, shop_id: p.id, slot_id: listing?.id ?? null, reason: 'undisclosed_extra_charge', memo: '메뉴에 적혀 있지 않은 기장 추가 요금을 매장에서 더 내라고 했어요.', created_at: new Date(t - 5 * HOUR) },
    { customer_id: e.id, shop_id: s.id, slot_id: null, reason: 'fake_info', memo: null, created_at: new Date(t - 30 * HOUR) },
  ]);
  await sql`insert into favorites ${sql(shops.slice(0, 7).map((shop) => ({ customer_id: e.id, shop_id: shop.id })))} on conflict do nothing`;
  await sql`
    insert into slot_interests (customer_id, slot_id)
    select ${e.id}, id from slots where status in ('scheduled', 'published') and start_at > ${now} and publish_at <= ${now}
      and shop_id in ${sql(shops.map((shop) => shop.id))} order by start_at limit 6 on conflict do nothing`;

  const notice = (userId, accountType, event, title, body, url, hoursAgo, read) => ({
    user_id: userId,
    account_type: accountType,
    event,
    channel: 'web_push',
    dedupe_key: `seed-more:${crypto.randomUUID()}`,
    payload: sql.json({ title, body, url }),
    status: 'inbox_only',
    created_at: new Date(t - hoursAgo * HOUR),
    read_at: read ? new Date(t - (hoursAgo - 0.5) * HOUR) : null,
  });
  const first = bookings[0].reservation.id;
  const eUser = userIds['customer-e'];
  await insertRows(sql, 'notifications', [
    notice(eUser, 'customer', 'reservation.reminder', '예약 2시간 전이에요', `${MORE_SHOPS[0].name} · 잠시 뒤 시작해요`, `/reservations/${first}`, 0.2, false),
    notice(eUser, 'customer', 'reservation.rating_prompt', '오늘 이용하신 서비스는 어떠셨어요?', `${MORE_SHOPS[0].name} · 별점을 남겨 주세요`, `/reservations/${withCoupon.reservation.id}`, 70, true),
    notice(p.owner_user_id, 'owner', 'reservation.confirmed', '새 예약이 들어왔어요', longest.name, `/owner/reservations/${bookings[2].reservation.id}`, 1, false),
    notice(p.owner_user_id, 'owner', 'reservation.visit_prompt', '방문 처리해 주세요', p.menus[2].name, `/owner/reservations/${bookings[4].reservation.id}`, 0.5, false),
    notice(p.owner_user_id, 'owner', 'slot.weekly_suggest', '이번 주 빈 시간을 올려 보세요', '비어 있는 시간을 할인 매물로 올려 보세요', '/owner/slots/new', 50, true),
  ]);
  return bookings.length;
}

/**
 * 샘플을 더한다. 트랜잭션 안에서 부른다(중간에 실패하면 모두 되돌린다).
 * @param {import('postgres').TransactionSql} sql
 * @param {{ now: Date, userIds: Record<string, string>, adminId: string, days?: number }} options userIds: MORE_ACCOUNTS의 key → auth.users id
 */
export async function addMoreSamples(sql, { now, userIds, adminId, days = 34 }) {
  await upsertSeedProfiles(sql, MORE_ACCOUNTS, userIds);
  const addedShops = await addShops(sql, { now, userIds });
  await addCustomers(sql, { now, userIds });
  const shops = await readShops(sql, now);
  // 예약을 먼저 넣어 시간을 잡아 두고, 남은 시간에 매물을 올린다
  const reservations = await addCases(sql, { now, userIds, shops, adminId, withHistory: addedShops.includes('p') });
  const plan = planListings(sql, shops, { now, days });
  await insertRows(sql, 'slots', plan.slots);
  await insertRows(sql, 'slot_windows', plan.windows);
  await insertRows(sql, 'slot_window_menus', plan.windowMenus);
  return { shops: addedShops.length, reservations, slots: plan.slots.length, windows: plan.windows.length };
}

/** 사진이 하나도 없는 샘플 샵에 그린 사진(scripts/seed-images/shop)을 붙인다. 첫 장이 대표 사진이다 */
async function addPhotos(sql, supabaseUrl, secretKey) {
  const folder = 'scripts/seed-images/shop';
  const files = (await readdir(folder)).filter((name) => name.endsWith('.jpg')).sort();
  const wanted = { ...MORE_PHOTOS, ...Object.fromEntries(MORE_SHOPS.map((shop) => [shop.key, shop.photos])) };
  const shops = await sql`
    select s.id, split_part(split_part(p.email, '@', 1), 'owner-', 2) as key
    from shops s join owners o on o.id = s.owner_id join profiles p on p.id = o.user_id
    where p.email like ${`owner-%@${SEED_EMAIL_DOMAIN}`} and not exists (select 1 from shop_images i where i.shop_id = s.id)
    order by p.email`;
  const admin = await adminClient(supabaseUrl, secretKey);
  let count = 0;
  for (const [i, shop] of shops.entries()) {
    const rows = await Promise.all(
      Array.from({ length: wanted[shop.key] ?? 0 }, async (_, k) => {
        const storagePath = `${shop.id}/${crypto.randomUUID()}.jpg`;
        const { error } = await admin.storage
          .from('shop-images')
          .upload(storagePath, await readFile(`${folder}/${files[(i + k) % files.length]}`), { contentType: 'image/jpeg' });
        if (error) throw new Error(`샘플 사진을 올리지 못했어요: ${error.message}`);
        return { shop_id: shop.id, kind: k === 0 ? 'main' : 'style', storage_path: storagePath, sort_order: k === 0 ? 0 : k - 1 };
      }),
    );
    if (rows.length > 0) await sql`insert into shop_images ${sql(rows)}`;
    count += rows.length;
  }
  return count;
}

const DRY_RUN = Symbol('dry-run');

async function main() {
  const dryRun = process.argv.includes('--dry-run');
  if (!dryRun && !process.argv.includes('--yes')) {
    console.log('개발 DB에 샘플 샵·매물·예약을 더해요(지우는 것은 없어요). 팀원 모두가 같이 보는 데이터예요.\n실행하려면: npm run db:seed:more -- --yes\n넣어 보고 되돌리려면: npm run db:seed:more -- --dry-run');
    process.exitCode = 1;
    return;
  }
  const { sql, supabaseUrl, secretKey } = await openDevDb('샘플 더 넣기');
  try {
    const userIds = await ensureSeedUsers(sql, supabaseUrl, secretKey, MORE_ACCOUNTS);
    const [admin] = await sql`select id from profiles where email = ${`admin-a@${SEED_EMAIL_DOMAIN}`}`;
    let result;
    try {
      await sql.begin(async (tx) => {
        result = await addMoreSamples(tx, { now: new Date(), userIds, adminId: admin.id });
        if (dryRun) throw DRY_RUN;
      });
    } catch (error) {
      if (error !== DRY_RUN) throw error;
    }
    const photos = dryRun ? 0 : await addPhotos(sql, supabaseUrl, secretKey);
    console.log(`${dryRun ? '넣어 보고 되돌렸어요' : '샘플을 더했어요'}: 새 샵 ${result.shops}, 매물 ${result.slots}, 시간대 매물 ${result.windows}, 예약 ${result.reservations}, 사진 ${photos}`);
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
