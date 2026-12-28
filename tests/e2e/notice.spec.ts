import { expect, type Page, test } from '@playwright/test';

import { openSeedSlotIds, signInAs, withDb } from './support/seed';

// 고객 공지 띠와 공지 본문(A-107, 연결 24, #683, NOTI-14).
// 운영자 화면으로 공지를 쓰면 모든 계정 알림함에 알림이 들어가서, 테스트 안에서 공지 표에만 직접 넣고(띠는 하루) 끝나면 지운다.
// E2E는 한 번에 하나씩 돌아서(workers 1) 이 공지 띠가 다른 테스트 화면에 끼지 않는다
// src/server/notices/dismissed.ts NOTICE_DISMISSED_COOKIE(E2E는 앱 코드를 가져오지 않는다)
const DISMISSED_COOKIE = 'toori_closed_notices';
const TITLE = 'E2E 시험 공지: 12월 점검 안내';
const OWNER_TITLE = 'E2E 시험 공지: 원장님 정산 안내';
const BODY_LINES = [
  '12월 10일 새벽 2시부터 4시까지 점검해요.',
  '점검 중에는 예약과 결제를 할 수 없어요.',
];

// 이 테스트가 넣은 공지. 끝나면 지운다
const inserted: string[] = [];

/** 공지 표에만 한 줄 넣는다(알림함 알림 없음). 쓴 사람은 시드 운영자, 띠는 지금부터 하루 */
async function insertNotice(audience: 'all' | 'customer' | 'owner', title: string) {
  const id = await withDb(async (sql) => {
    const [row] = await sql<{ id: string }[]>`
      insert into notices (title, body, audience, banner_ends_at, created_by)
      values (
        ${title}, ${BODY_LINES.join('\n')}, ${audience}, now() + interval '1 day',
        (select id from profiles where is_admin order by created_at limit 1)
      )
      returning id`;
    return row!.id;
  });
  inserted.push(id);
  return id;
}

test.afterEach(async () => {
  const ids = inserted.splice(0);
  if (ids.length > 0) await withDb((sql) => sql`delete from notices where id in ${sql(ids)}`);
});

function noticeBanner(page: Page) {
  return page.getByRole('region', { name: '공지', exact: true });
}

test('공지가 있으면 메뉴가 있는 화면 위에 띠가 보이고, 제목을 누르면 본문이 열리고, 닫으면 새로 열어도 다시 보이지 않는다', async ({
  page,
  context,
  baseURL,
}) => {
  const noticeId = await insertNotice('customer', TITLE);
  await signInAs(context, 'customer-b', baseURL!);

  // 내 정보(메뉴가 있는 화면) 위에 공지 띠
  await page.goto('/me');
  await expect(page.getByRole('heading', { level: 1, name: '내 정보' })).toBeVisible();
  await expect(noticeBanner(page).getByRole('link', { name: TITLE })).toBeVisible();

  // 띠의 제목을 누르면 공지 본문: 제목 줄 "공지" 아래 공지 제목과 줄바꿈 그대로의 본문, 탭 제목. 본문 화면에서는 같은 공지의 띠를 숨긴다
  await noticeBanner(page).getByRole('link', { name: TITLE }).click();
  await expect(page).toHaveURL(new RegExp(`/notices/${noticeId}$`));
  await expect(page.getByRole('heading', { level: 1, name: '공지', exact: true })).toBeVisible();
  const article = page.getByRole('article');
  await expect(article.getByRole('heading', { level: 2, name: TITLE })).toBeVisible();
  await expect
    .poll(() => article.locator('xpath=./p').innerText(), { message: '본문 줄바꿈' })
    .toBe(BODY_LINES.join('\n'));
  await expect(page).toHaveTitle(new RegExp(`^${TITLE}`));
  await expect(noticeBanner(page)).toHaveCount(0);

  // 다른 화면으로 가면 띠가 다시 보이고, [공지 닫기]를 누르면 바로 사라진다
  await page.goto('/me');
  await expect(noticeBanner(page)).toBeVisible();
  await noticeBanner(page).getByRole('button', { name: '공지 닫기' }).click();
  await expect(noticeBanner(page)).toHaveCount(0);

  // 닫은 공지는 이 기기 쿠키에 남아서, 새로 열어도 다른 메뉴 화면에서도 다시 보이지 않는다.
  // 쿠키를 먼저 본다: 새로고침 직후 띠가 늦게 그려져도 "띠 없음" 확인이 그냥 지나가지 않게
  await expect
    .poll(
      async () =>
        (await context.cookies(`${baseURL}/me`)).find((cookie) => cookie.name === DISMISSED_COOKIE)
          ?.value ?? '',
      { message: '닫은 공지 쿠키' },
    )
    .toContain(noticeId);
  await page.reload();
  await expect(page.getByRole('heading', { level: 1, name: '내 정보' })).toBeVisible();
  await expect(noticeBanner(page)).toHaveCount(0);
  await page.goto('/notifications');
  await expect(page.getByRole('heading', { level: 1, name: '알림' })).toBeVisible();
  await expect(noticeBanner(page)).toHaveCount(0);
});

test('로그인하지 않아도 띠와 본문이 보이고, 로그인 화면에는 띠가 없고, 원장님만 대상인 공지와 없는 공지는 찾을 수 없다고 보여 준다', async ({
  page,
  isMobile,
}) => {
  const noticeId = await insertNotice('all', TITLE);
  // 더 최근에 썼어도 원장님만 대상인 공지는 고객 띠에 보이지 않는다
  const ownerNoticeId = await insertNotice('owner', OWNER_TITLE);
  const [slotId] = await openSeedSlotIds();
  expect(slotId, '로그인 없이 볼 수 있는 시드 매물').toBeDefined();

  // 로그인 없이 매물 상세(메뉴가 있는 화면) 위에 전체 대상 공지 띠
  await page.goto(`/slots/${slotId}`);
  await expect(noticeBanner(page).getByRole('link', { name: TITLE })).toBeVisible();
  await expect(noticeBanner(page)).not.toContainText(OWNER_TITLE);

  // PC는 [자세히 보기], 폰은 제목을 눌러 본문을 연다([자세히 보기]는 PC에만 있다).
  // [자세히 보기]는 제목과 같은 곳으로 가는 마우스용 링크라 키보드·화면 읽기에서 빼 두어서 글자로 찾는다
  const banner = noticeBanner(page);
  await (
    isMobile
      ? banner.getByRole('link', { name: TITLE })
      : banner.getByText('자세히 보기', { exact: true })
  ).click();
  await expect(page).toHaveURL(new RegExp(`/notices/${noticeId}$`));
  await expect(
    page.getByRole('article').getByRole('heading', { level: 2, name: TITLE }),
  ).toBeVisible();

  // 로그인 화면((focus) 화면)에는 띠를 넣지 않는다
  await page.goto('/login');
  await expect(page.getByRole('heading', { level: 1, name: /시작하기$/ })).toBeVisible();
  await expect(noticeBanner(page)).toHaveCount(0);

  // 원장님만 대상인 공지, 없는 공지, 공지 번호 모양이 아닌 주소는 고객 본문 화면에서 찾을 수 없다
  for (const id of [ownerNoticeId, '00000000-0000-4000-8000-000000000000', 'not-a-notice']) {
    await page.goto(`/notices/${id}`);
    // 탭 제목(<title>공지를 찾을 수 없어요 | 투리</title>)도 같은 글자로 시작해서 화면 글자와 정확히 같은 것만 찾는다
    await expect(page.getByText('공지를 찾을 수 없어요', { exact: true }), id).toBeVisible();
    await expect(page.getByRole('article'), id).toHaveCount(0);
  }
});

test('공지 띠가 떠 있어도 PC 필터 창의 맨 아래 [매물 N개 보기]가 화면 안에 다 보인다', async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, '폰의 필터는 아래에서 올라오는 창이라 띠와 상관없다');
  await insertNotice('all', TITLE);
  // 작은 노트북(1366×768)에서 브라우저 위쪽 줄을 뺀 크기. 필터 창이 화면보다 길어서 가운데만 내려 본다
  await page.setViewportSize({ width: 1366, height: 650 });
  for (const path of ['/home/list?region=41273', '/home/map?region=41273']) {
    await page.goto(path);
    await expect(noticeBanner(page), path).toBeVisible();
    await page.getByRole('button', { name: '필터', exact: true }).click();
    const filter = page.getByRole('dialog', { name: '필터' });
    await expect(filter.getByRole('button', { name: /^매물 (\d+개 )?보기$/ }), path).toBeInViewport(
      { ratio: 1 },
    );
  }
});
