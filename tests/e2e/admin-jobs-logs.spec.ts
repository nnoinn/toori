import { expect, test } from '@playwright/test';

import { signInAs, withDb } from './support/seed';

// 예약 작업 경고와 운영자 기록 거르기(3-1 점검 89번). 무엇을 실패로 보는지는 src/app/admin/jobs/status.test.ts,
// 거른 결과가 맞는지는 src/app/admin/logs/queries.db.test.ts가 본다. 여기서는 화면에 보이고 이어지는지만 본다.

// 운영자 화면은 PC만 만든다(11/26 nnoinn, #592 3차 폰 크기 실행에서 건너뛴다)
test.skip(({ isMobile }) => isMobile, '운영자 화면은 PC만 만든다');

/** 결제 정리 작업의 실행 기록 하나를 넣고 번호를 돌려준다(몇 분 전에 돌았는지, 성공했는지) */
function addSweepRun(minutesAgo: number, ok: boolean): Promise<string> {
  return withDb(async (sql) => {
    const [row] = await sql<{ id: string }[]>`
      insert into cron_runs (job, started_at, finished_at, ok)
      values ('payments-sweep', now() - make_interval(mins => ${minutesAgo}),
        now() - make_interval(mins => ${minutesAgo}) + interval '1 second', ${ok})
      returning id`;
    return row.id;
  });
}

test('예약 작업이 세 번 이어서 실패하면 운영자 화면 맨 위에 경고가 보이고, 누르면 예약 작업으로 간다. 성공하면 사라진다', async ({
  page,
  context,
  baseURL,
}) => {
  const runIds: string[] = [];
  // 다른 작업은 E2E에서 돌지 않아서 늘 '기록 없음'이다. 결제 정리만 본다
  const warning = page.getByRole('status').filter({ hasText: '예약 작업 확인이 필요해요' });

  try {
    await signInAs(context, 'admin-a', baseURL!);
    runIds.push(await addSweepRun(20, true));
    runIds.push(await addSweepRun(15, false));
    runIds.push(await addSweepRun(10, false));

    // 두 번까지는 경고하지 않는다
    await page.goto('/admin/users');
    await expect(warning).toBeVisible();
    await expect(warning).not.toContainText('결제 정리(');

    runIds.push(await addSweepRun(5, false));
    await page.reload();
    await expect(warning).toContainText('결제 정리(실패 중)');
    await warning.getByRole('link', { name: '예약 작업 보기' }).click();
    await expect(page).toHaveURL(/\/admin\/jobs$/);
    await expect(page.getByRole('heading', { name: '예약 작업', level: 1 })).toBeVisible();

    runIds.push(await addSweepRun(1, true));
    await page.reload();
    await expect(warning).toBeVisible();
    await expect(warning).not.toContainText('결제 정리(');
  } finally {
    await withDb((sql) => sql`delete from cron_runs where id in ${sql(runIds)}`);
  }
});

/** 그날 한 일이 같은 기록. 두 쪽이 된다 */
const ON_DAY = 21;

/**
 * 기록이 없는 지난 날을 골라 그날의 [공지 띠 내리기] 21개와, 거르면 빠져야 하는 둘(같은 날 다른 일, 다음 날 같은 일)을 넣고 날짜를 돌려준다.
 * 운영자 기록은 지울 수 없어서(#372) 그대로 둔다. 다시 돌리면 더 앞의 빈 날을 쓴다
 */
function insertActions(tag: string): Promise<string> {
  return withDb(async (sql) => {
    const [{ day }] = await sql<{ day: string }[]>`
      select to_char(d, 'YYYY-MM-DD') as day
      from generate_series(date '2026-11-20', date '2025-01-01', interval '-3 days') d
      where not exists (
        select 1 from admin_actions a
        where (a.created_at at time zone 'Asia/Seoul')::date between d::date and d::date + 1
      )
      order by d desc
      limit 1`;
    await sql`
      insert into admin_actions (admin_id, action, target_type, target_id, memo, created_at)
      select p.id, t.action, 'notice', gen_random_uuid(), ${tag} || t.memo, t.at
      from profiles p
      cross join (
        select 'notice.end' as action, ' 그날' as memo,
          (${`${day} 10:00+09`})::timestamptz + make_interval(mins => n) as at
        from generate_series(1, ${ON_DAY}) n
        union all
        select 'notice.create', ' 다른 일', (${`${day} 11:00+09`})::timestamptz
        union all
        select 'notice.end', ' 다음 날', (${`${day} 11:00+09`})::timestamptz + interval '1 day'
      ) t
      where p.email = 'admin-a@seed.test'`;
    return day;
  });
}

test('운영자 기록을 운영자·한 일·기간으로 거르면 맞는 기록만 보이고, 다음 쪽으로 넘어가도 조건이 그대로다', async ({
  page,
  context,
  baseURL,
}) => {
  const tag = `E2E기록${Date.now()}`;
  const day = await insertActions(tag);
  await signInAs(context, 'admin-a', baseURL!);

  const main = page.getByRole('main');
  // 이름표가 칸을 감싸서 이름표 글자에 선택지까지 붙는다. 그래서 칸의 종류와 이름으로 찾는다
  const admin = main.getByRole('combobox', { name: '운영자', exact: true });
  const kind = main.getByRole('combobox', { name: '한 일', exact: true });
  const from = main.getByLabel('기간 시작');
  const to = main.getByLabel('기간 끝');
  const rows = main.locator('tbody tr');
  /** 보이는 줄이 모두 그날의 [공지 띠 내리기]이고, 고른 조건이 칸에 그대로 있는지 */
  const expectFiltered = async () => {
    for (const row of await rows.all()) {
      await expect(row).toContainText(day);
      await expect(row.getByRole('cell', { name: '공지 띠 내리기', exact: true })).toBeVisible();
    }
    await expect(admin.locator('option:checked')).toHaveText('샘플 운영자 A');
    await expect(kind.locator('option:checked')).toHaveText('공지 띠 내리기');
    await expect(from).toHaveValue(day);
    await expect(to).toHaveValue(day);
  };

  await page.goto('/admin/logs');
  await admin.selectOption({ label: '샘플 운영자 A' });
  await kind.selectOption({ label: '공지 띠 내리기' });
  await from.fill(day);
  await to.fill(day);
  await main.getByRole('button', { name: '보기', exact: true }).click();
  await expect(page).toHaveURL(/kind=notice\.end/);
  await expect(rows).toHaveCount(20);
  await expect(rows.first()).toContainText(`${tag} 그날`);
  await expectFiltered();

  await main
    .getByRole('navigation', { name: '쪽 번호' })
    .getByRole('link', { name: '2쪽' })
    .click();
  await expect(page).toHaveURL(/page=2/);
  await expect(rows).toHaveCount(ON_DAY - 20);
  await expect(rows.first()).toContainText(`${tag} 그날`);
  await expectFiltered();
});
