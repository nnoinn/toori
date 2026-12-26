import { expect, test } from './support/zz-dialog-measure';

import { setRatingPromptSeen, signInAs, withDb } from './support/seed';

// 끝날 즈음 별점 모달(C-508 12/2 nnoinn). 끝난 지 24시간 안이고 별점이 없는 예약이 있으면, 메뉴가 있는 고객 화면을 열 때 모달이 뜬다.
// 별을 누르면 바로 남고 고맙다는 말 뒤에 닫히며, 예약마다 한 번만 뜬다. 그 예약의 상세 화면을 보고 있으면 뜨지 않는다.
// 시드 고객 B에게는 끝난 지 몇 시간 안 된 예약이 있다(scripts/seed-data.mjs). 다른 테스트를 가리지 않게
// signInAs는 모달을 띄운 것으로 해 두므로, 여기서만 ratingPromptSeen: false로 부르고 끝나면 띄운 것으로 되돌린다
const CUSTOMER = 'customer-b';
const EMAIL = `${CUSTOMER}@seed.test`;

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
test.afterEach(async () => {
  await clearRatings();
  await setRatingPromptSeen(CUSTOMER, true);
});

/** 지금 모달이 물을 B의 예약(서버 getRatingPrompt와 같은 조건: 끝났고 24시간 안, 별점 없음, 취소·무효·노쇼 아님, 아직 안 띄움) */
async function promptReservation(): Promise<{ id: string; shopName: string; menuName: string }> {
  const [row] = await withDb(
    (sql) => sql<{ id: string; shopName: string; menuName: string }[]>`
      select r.id, sh.name as "shopName", s.menu_name as "menuName"
      from reservations r
      join slots s on s.id = r.slot_id
      join shops sh on sh.id = s.shop_id
      join customers c on c.id = r.customer_id
      join auth.users u on u.id = c.user_id
      where u.email = ${EMAIL}
        and r.status <> 'cancelled' and r.voided_at is null
        and r.visit_result is distinct from 'no_show'
        and r.rating_prompt_shown_at is null
        and s.end_at <= now() and s.end_at > now() - interval '24 hours'
        and not exists (select 1 from reservation_ratings rr where rr.reservation_id = r.id)
      order by s.end_at desc, r.id desc
      limit 1`,
  );
  expect(row, '끝난 지 24시간 안 된 시드 고객 B의 예약').toBeDefined();
  return row;
}

async function promptState(
  reservationId: string,
): Promise<{ shown: boolean; score: number | null }> {
  return withDb(async (sql) => {
    const [row] = await sql<{ shown: boolean; score: number | null }[]>`
      select r.rating_prompt_shown_at is not null as shown,
        (select score from reservation_ratings rr where rr.reservation_id = r.id) as score
      from reservations r where r.id = ${reservationId}`;
    return row;
  });
}

test('끝난 지 24시간 안 된 예약이 있으면 홈에서 별점 모달이 뜨고, 별을 누르면 바로 남고 닫히며 다시 뜨지 않는다', async ({
  page,
  context,
  baseURL,
}) => {
  await signInAs(context, CUSTOMER, baseURL!, { ratingPromptSeen: false });
  const target = await promptReservation();

  await page.goto('/home');
  const dialog = page.getByRole('dialog', { name: '서비스 이용은 어떠셨어요?' });
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText(`${target.shopName} · ${target.menuName}`);
  // 띄우자마자 띄웠다고 남긴다(예약마다 한 번)
  await expect
    .poll(async () => (await promptState(target.id)).shown, { message: '띄운 기록' })
    .toBe(true);

  await dialog.getByRole('button', { name: '별 4개' }).click();
  await expect(dialog.getByRole('status')).toHaveText('고마워요! 별점을 남겼어요.');
  await expect(dialog).toBeHidden();
  await expect
    .poll(async () => (await promptState(target.id)).score, { message: '저장된 별점' })
    .toBe(4);

  // 다시 열어도 뜨지 않는다
  await page.reload();
  await page.waitForLoadState('networkidle');
  await expect(page.getByRole('dialog')).toHaveCount(0);
});

test('그 예약의 상세 화면을 보고 있으면 별점 모달을 띄우지 않는다', async ({
  page,
  context,
  baseURL,
}) => {
  await signInAs(context, CUSTOMER, baseURL!, { ratingPromptSeen: false });
  const target = await promptReservation();

  await page.goto(`/reservations/${target.id}`);
  // 상세에는 같은 별점 칸이 있다
  await expect(page.getByRole('region', { name: '별점' })).toBeVisible();
  await page.waitForLoadState('networkidle');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect((await promptState(target.id)).shown, '띄우지 않았으니 기록도 없다').toBe(false);
});
