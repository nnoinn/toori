// 이용 매뉴얼 사진(admin-manual.spec.ts)에 보일 예시 데이터. 시드에 없는 것(이의제기, 신고, 문의, 막힌 결제 등)을 하나씩 넣는다.
// 매뉴얼 사진은 다른 E2E가 모두 끝난 뒤 찍어서(playwright.config.ts의 manual), 넣은 데이터를 지우지 않아도 된다.
// 사진은 공개되므로 진짜 이름·전화번호·이메일을 넣지 않는다.

import type postgres from 'postgres';

const ADMIN_EMAIL = 'admin-a@seed.test';
const OPTION_ID = 'manual-long-hair';

export type ManualIds = {
  pendingShop: string;
  shop: string;
  /** 서비스가 시작됐고 아직 방문 처리를 하지 않은 예약 */
  startedReservation: string;
  /** 서비스 시작 전 예약 */
  upcomingReservation: string;
  /** 받지 않은 옵션 환불 신청이 운영자에게 넘어온 예약 */
  optionReservation: string;
  dispute: string;
  inquiry: string;
};

const one = <T>(rows: readonly T[], what: string): T => {
  if (!rows[0]) throw new Error(`매뉴얼 사진에 쓸 시드가 없어요: ${what}`);
  return rows[0];
};

/** 원장님 A 샵의 예약 하나. 시드(scripts/seed-data.mjs)의 매물 상태로 고른다 */
async function shopReservation(sql: postgres.Sql, shopId: string, where: postgres.Fragment) {
  const rows = await sql<{ id: string; order_id: string; customer_id: string; slot_id: string }[]>`
    select r.id, r.order_id, r.customer_id, r.slot_id
    from reservations r join slots s on s.id = r.slot_id
    where s.shop_id = ${shopId} and ${where}
    order by s.start_at limit 1`;
  return one(rows, '원장님 A 샵의 예약');
}

export async function insertManualSamples(sql: postgres.Sql): Promise<ManualIds> {
  const admin = one(
    await sql<{ id: string }[]>`select id from auth.users where email = ${ADMIN_EMAIL}`,
    '운영자 A',
  ).id;
  const shop = one(
    await sql<{ id: string; owner_user: string }[]>`
      select s.id, o.user_id as owner_user from shops s join owners o on o.id = s.owner_id
      join auth.users u on u.id = o.user_id where u.email = 'owner-a@seed.test'`,
    '원장님 A 샵',
  );
  const pendingShop = one(
    await sql<{ id: string }[]>`select id from shops where status = 'pending' limit 1`,
    '승인 대기 샵',
  ).id;
  const started = await shopReservation(
    sql,
    shop.id,
    sql`r.status = 'confirmed' and s.start_at < now()`,
  );
  const upcoming = await shopReservation(
    sql,
    shop.id,
    sql`r.status = 'confirmed' and s.start_at > now()`,
  );
  const visited = await shopReservation(sql, shop.id, sql`r.visit_result = 'visited'`);
  const noShow = await shopReservation(sql, shop.id, sql`r.visit_result = 'no_show'`);
  const cancelled = await shopReservation(sql, shop.id, sql`r.status = 'cancelled'`);

  // 노쇼에 이의를 낸 손님
  const dispute = one(
    await sql<{ id: string }[]>`
      insert into disputes (reservation_id, type, content, status, channel, received_at)
      values (${noShow.id}, 'no_show', '예약 시각에 매장에 갔는데 노쇼로 되어 있어요.', 'open', 'app',
        now() - interval '3 hours')
      returning id`,
    '이의제기',
  ).id;

  // 받지 않은 옵션 환불 신청. 원장님이 답하지 않아 운영자에게 넘어왔다
  await sql`
    update orders set
      extra_options = ${sql.json([{ id: OPTION_ID, name: '기장 추가', amount: 10000 }])},
      options_amount = 10000,
      amount = amount + 10000
    where id = ${visited.order_id}`;
  const request = one(
    await sql<{ id: string }[]>`
      insert into option_refund_requests (reservation_id, requested_at, answer_due_at, status, escalated_at)
      values (${visited.id}, now() - interval '25 hours', now() - interval '1 hour', 'admin_review',
        now() - interval '1 hour')
      returning id`,
    '옵션 환불 신청',
  );
  await sql`
    insert into option_refund_request_items (request_id, option_id) values (${request.id}, ${OPTION_ID})`;

  await sql`
    insert into reports (customer_id, shop_id, slot_id, reason, memo)
    values (${upcoming.customer_id}, ${shop.id}, ${upcoming.slot_id}, 'fake_info',
      '사진과 매장이 달라 보여요.')`;
  const inquiry = one(
    await sql<{ id: string }[]>`
      insert into inquiries (customer_id, category, body, reservation_id, created_at)
      values (${upcoming.customer_id}, 'booking_payment', '예약 시간을 바꾸고 싶은데 어떻게 하나요?',
        ${upcoming.id}, now() - interval '2 hours')
      returning id`,
    '문의',
  ).id;

  // 정리되지 않은 결제와 금액 확인이 필요한 환불
  await sql`
    insert into orders (payment_id, slot_id, customer_id, sale_price, amount, refund_policy_version,
      refund_policy_agreed_at, status, paid_at, created_at)
    select 'manual_stuck_payment', s.id, ${started.customer_id}, s.sale_price, s.sale_price, 'manual',
      now() - interval '2 hours', 'paid', now() - interval '2 hours', now() - interval '2 hours'
    from slots s where s.status = 'published' and s.shop_id <> ${shop.id} order by s.start_at desc limit 1`;
  await sql`
    update refunds set review_reason = '포트원이 돌려준 금액이 계산한 금액과 달라요'
    where reservation_id = ${cancelled.id}`;

  // 정가를 올린 뒤 올린 매물
  await sql`
    insert into menu_price_changes (menu_id, previous_list_price, list_price, created_at)
    select m.id, (m.list_price * 0.7)::int, m.list_price, now() - interval '2 days'
    from menus m join slots s on s.menu_id = m.id
    where m.shop_id = ${shop.id} and s.status = 'published' limit 1`;

  // 매물을 오래 올리지 않은 샵
  await sql`
    with quiet as (
      select s.id from shops s where s.status = 'approved' and s.id <> ${shop.id}
      order by s.name limit 2
    ), moved as (
      update slots set created_at = now() - interval '40 days' where shop_id in (select id from quiet)
    )
    update shops set reviewed_at = now() - interval '45 days', created_at = now() - interval '50 days'
    where id in (select id from quiet)`;

  await sql`
    insert into notifications (user_id, account_type, event, channel, dedupe_key, payload, status, error)
    values (${shop.owner_user}, 'owner', 'reservation.confirmed', 'web_push', 'manual:failed',
      ${sql.json({ title: '새 예약이 들어왔어요', body: '여성 커트 · 내일 오후 3시', url: '/owner' })},
      'failed', '푸시 서버가 답하지 않았어요')`;
  await sql`
    insert into notices (title, body, audience, banner_ends_at, created_by)
    values ('설 연휴 고객센터 안내', '연휴에는 답변이 늦을 수 있어요.', 'customer', now() + interval '7 days', ${admin})`;
  await sql`
    insert into cron_runs (job, started_at, finished_at, ok, error) values
      ('payments-sweep', now() - interval '3 minutes', now() - interval '3 minutes', true, null),
      ('reminders', now() - interval '4 minutes', now() - interval '4 minutes', true, null),
      ('settlements', now() - interval '1 day', now() - interval '1 day', false, 'TimeoutError: DB 응답이 늦었어요')`;
  await sql`
    insert into admin_actions (admin_id, action, target_type, target_id, memo, created_at) values
      (${admin}, 'shop.approve', 'shop', ${shop.id}, null, now() - interval '1 day'),
      (${admin}, 'dispute.register', 'reservation', ${noShow.id}, '카카오톡 채널로 받음', now() - interval '2 hours')`;

  return {
    pendingShop,
    shop: shop.id,
    startedReservation: started.id,
    upcomingReservation: upcoming.id,
    optionReservation: visited.id,
    dispute,
    inquiry,
  };
}
