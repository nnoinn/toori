import { expect, test } from './support/zz-dialog-measure';

import { signInAs, withDb } from './support/seed';

// 이용 만족도 별점(C-508). 서비스가 끝난 뒤 7일 안이면 내 예약 상세(별점 알림이 여는 주소)의 예약 요약 바로 아래에서
// 별 1~5개를 누르면 바로 남고, 7일 안에는 다른 별을 눌러 고친다(12/2 nnoinn). 7일이 지나면 남긴 별 수만 보인다.
// 노쇼·아직 안 끝난 예약에는 칸이 없다.
// 시드 고객 B에게는 끝난 지 하루쯤 된 이용 완료 예약, 노쇼 예약, 내일 시작하는 예약, 지난 정산의 이용 완료 예약이 있다
// (scripts/seed-data.mjs). PC·폰이 같은 예약을 쓰므로 테스트 앞뒤로 B의 별점을 지운다
const CUSTOMER = 'customer-b';
const EMAIL = `${CUSTOMER}@seed.test`;
// 기댓값 출처: docs/stage3-spec.md C-508 "7일 안에 남길 수 있다", "7일 안에는 다른 별을 눌러 고칠 수 있다"
const RATING_WINDOW_DAYS = 7;

async function clearRatings() {
  await withDb(async (sql) => {
    await sql`
      delete from reservation_ratings
      where reservation_id in (
        select r.id from reservations r
        join customers c on c.id = r.customer_id
        join auth.users u on u.id = c.user_id
        where u.email = ${EMAIL}
      )`;
  });
}

test.beforeEach(clearRatings);
test.afterEach(clearRatings);

/** B의 예약 중 끝난 지 7일이 안 됐고 취소·무효·노쇼가 아닌 것(가장 최근에 끝난 것) */
async function ratableReservation(): Promise<{ id: string; endAt: Date }> {
  const [row] = await withDb(
    (sql) => sql<{ id: string; endAt: Date }[]>`
      select r.id, s.end_at as "endAt"
      from reservations r
      join slots s on s.id = r.slot_id
      join customers c on c.id = r.customer_id
      join auth.users u on u.id = c.user_id
      where u.email = ${EMAIL}
        and r.status <> 'cancelled' and r.voided_at is null
        and r.visit_result is distinct from 'no_show'
        and s.end_at <= now() - interval '10 minutes'
        and s.end_at > now() - interval '6 days'
      order by s.end_at desc
      limit 1`,
  );
  expect(row, '끝난 지 7일이 안 된 시드 고객 B의 예약').toBeDefined();
  return row;
}

/** B의 노쇼 예약과 아직 시작하지 않은 예약 */
async function unratableReservationIds(): Promise<{ noShow: string; upcoming: string }> {
  return withDb(async (sql) => {
    const [noShow] = await sql<{ id: string }[]>`
      select r.id from reservations r
      join customers c on c.id = r.customer_id
      join auth.users u on u.id = c.user_id
      where u.email = ${EMAIL} and r.visit_result = 'no_show' and r.voided_at is null
      limit 1`;
    const [upcoming] = await sql<{ id: string }[]>`
      select r.id from reservations r
      join slots s on s.id = r.slot_id
      join customers c on c.id = r.customer_id
      join auth.users u on u.id = c.user_id
      where u.email = ${EMAIL} and r.status = 'confirmed' and s.start_at > now()
      order by s.start_at
      limit 1`;
    expect(noShow, '시드 고객 B의 노쇼 예약').toBeDefined();
    expect(upcoming, '시드 고객 B의 시작 전 예약').toBeDefined();
    return { noShow: noShow.id, upcoming: upcoming.id };
  });
}

async function savedScore(reservationId: string): Promise<number | null> {
  return withDb(async (sql) => {
    const [row] = await sql<{ score: number }[]>`
      select score from reservation_ratings where reservation_id = ${reservationId}`;
    return row?.score ?? null;
  });
}

/** 마감 안내에 나올 한국 시각. 예: "12/9(수) 13:00" */
function kstLabel(date: Date): string {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('ko-KR', {
      timeZone: 'Asia/Seoul',
      month: 'numeric',
      day: 'numeric',
      weekday: 'short',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    })
      .formatToParts(date)
      .map((part) => [part.type, part.value]),
  );
  return `${parts.month}/${parts.day}(${parts.weekday}) ${parts.hour}:${parts.minute}`;
}

/** B의 이용 완료 예약 중 끝난 지 8일이 넘은 것(이제 고칠 수 없는 별점을 보여 줄 때) */
async function closedReservationId(): Promise<string> {
  const [row] = await withDb(
    (sql) => sql<{ id: string }[]>`
      select r.id
      from reservations r
      join slots s on s.id = r.slot_id
      join customers c on c.id = r.customer_id
      join auth.users u on u.id = c.user_id
      where u.email = ${EMAIL}
        and r.status = 'completed' and r.visit_result = 'visited' and r.voided_at is null
        and s.end_at < now() - interval '8 days'
      order by s.end_at desc
      limit 1`,
  );
  expect(row, '끝난 지 8일이 넘은 시드 고객 B의 이용 완료 예약').toBeDefined();
  return row.id;
}

test('끝난 지 7일 안 된 예약 상세에서 별을 누르면 바로 남고, 다른 별을 누르면 고쳐지며, 다시 열어도 그대로다', async ({
  page,
  context,
  baseURL,
}) => {
  await signInAs(context, CUSTOMER, baseURL!);
  const reservation = await ratableReservation();

  // 별점 알림이 여는 주소
  await page.goto(`/reservations/${reservation.id}`);
  const card = page.getByRole('region', { name: '별점' });
  await expect(card.getByRole('heading', { name: '이용하신 서비스는 어떠셨어요?' })).toBeVisible();
  const closesAt = new Date(reservation.endAt.getTime() + RATING_WINDOW_DAYS * 24 * 60 * 60 * 1000);
  await expect(card).toContainText(
    `별을 누르면 바로 남겨져요. ${kstLabel(closesAt)}까지 고칠 수 있어요.`,
  );
  await expect(card).toContainText('별점은 원장님과 다른 손님에게 보이지 않아요.');

  // 예약 요약 바로 아래(샵 정보보다 위)라 알림을 누르면 바로 보인다
  const cardBox = await card.boundingBox();
  const shopBox = await page.getByRole('region', { name: '샵 정보' }).boundingBox();
  expect(cardBox && shopBox).toBeTruthy();
  expect(cardBox!.y).toBeLessThan(shopBox!.y);

  // [남기기] 버튼은 없고(12/2 nnoinn), 별 다섯 개는 아직 하나도 눌리지 않았다
  await expect(card.getByRole('button', { name: '남기기' })).toHaveCount(0);
  const stars = card.getByRole('button', { name: /^별 \d개$/ });
  await expect(stars).toHaveCount(5);
  for (const star of await stars.all()) await expect(star).toHaveAttribute('aria-pressed', 'false');

  // 누르면 바로 남는다
  const four = card.getByRole('button', { name: '별 4개' });
  await four.click();
  await expect(card.getByRole('status')).toHaveText('별점을 남겼어요.');
  await expect(four).toHaveAttribute('aria-pressed', 'true');
  await expect.poll(() => savedScore(reservation.id), { message: '저장된 별점' }).toBe(4);

  // 7일 안에는 다른 별을 누르면 고쳐진다
  const two = card.getByRole('button', { name: '별 2개' });
  await two.click();
  await expect(card.getByRole('status')).toHaveText('별점을 고쳤어요.');
  await expect(two).toHaveAttribute('aria-pressed', 'true');
  await expect(four).toHaveAttribute('aria-pressed', 'false');
  await expect.poll(() => savedScore(reservation.id), { message: '고친 별점' }).toBe(2);

  // 다시 열어도 고친 별이 눌려 있고, 아직 고칠 수 있다
  await page.reload();
  await expect(card.getByRole('heading', { name: '이용하신 서비스는 어떠셨어요?' })).toBeVisible();
  await expect(card.getByRole('button', { name: '별 2개' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
});

test('끝난 지 7일이 지난 예약에 남긴 별점은 고칠 수 없게 별 수만 보인다', async ({
  page,
  context,
  baseURL,
}) => {
  await signInAs(context, CUSTOMER, baseURL!);
  const reservationId = await closedReservationId();
  await withDb(async (sql) => {
    await sql`insert into reservation_ratings (reservation_id, score) values (${reservationId}, 5)`;
  });

  await page.goto(`/reservations/${reservationId}`);
  const card = page.getByRole('region', { name: '별점' });
  await expect(card.getByRole('heading', { name: '남긴 별점' })).toBeVisible();
  await expect(card.getByRole('img', { name: '별 5개 중 5개' })).toBeVisible();
  await expect(card.getByRole('button')).toHaveCount(0);
});

test('노쇼 예약과 아직 끝나지 않은 예약 상세에는 별점 칸이 없다', async ({
  page,
  context,
  baseURL,
}) => {
  await signInAs(context, CUSTOMER, baseURL!);
  const { noShow, upcoming } = await unratableReservationIds();

  for (const id of [noShow, upcoming]) {
    await page.goto(`/reservations/${id}`);
    // 별점 칸은 샵 정보와 같이 그려진다. 샵 정보가 보이면 다 그린 것이다
    await expect(page.getByRole('region', { name: '샵 정보' })).toBeVisible();
    await expect(page.getByRole('region', { name: '별점' })).toHaveCount(0);
  }
});
