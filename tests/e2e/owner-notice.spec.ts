import { expect, test } from './support/zz-dialog-measure';

import { signInAs, withDb } from './support/seed';

// 원장님 공지 띠와 공지 본문(A-107, 연결 24, #683, NOTI-12 화면 쪽).
// 공지를 쓰는 서버 규칙(알림함에 넣기·띠 고르기·닫은 공지)은 src/server/notices의 테스트가 보고,
// 여기서는 원장님 화면 틀에 띠가 있고, 띠에서 본문 화면으로 가고, 닫으면 다시 보이지 않는지 본다.
// 공지는 운영자 화면 대신 DB에 바로 넣는다(알림함 줄은 만들지 않는다). 테스트가 끝나면 지운다
const OWNER = 'owner-a';
const ADMIN_EMAIL = 'admin-a@seed.test';

// 원장님 화면의 폰 배치는 사이클 5단계에서 만들어서, 그 전까지 PC에서만 본다(#592 3차 폰 크기 실행에서 건너뛴다)
test.skip(
  ({ isMobile }) => isMobile,
  '원장님 화면의 폰 배치는 사이클 5단계에서 만들어서, 그 전까지 PC에서만 본다',
);

type NoticeSeed = {
  title: string;
  body: string;
  audience: 'owner' | 'customer';
  minutesAgo: number;
};

/** 띠 기간이 7일 남은 공지를 넣고 번호를 돌려준다. 쓴 운영자는 시드 운영자 A */
async function insertNotices(list: NoticeSeed[]): Promise<string[]> {
  return withDb(async (sql) => {
    const [admin] = await sql<{ id: string }[]>`
      select p.id from profiles p join auth.users u on u.id = p.id where u.email = ${ADMIN_EMAIL}`;
    const ids: string[] = [];
    for (const notice of list) {
      const [row] = await sql<{ id: string }[]>`
        insert into notices (title, body, audience, banner_ends_at, created_by, created_at)
        values (${notice.title}, ${notice.body}, ${notice.audience}, now() + interval '7 days', ${admin.id},
          now() - make_interval(mins => ${notice.minutesAgo}))
        returning id`;
      ids.push(row.id);
    }
    return ids;
  });
}

test('원장님 대상 공지는 화면 위 띠에 보이고 누르면 본문이 보이며, 닫으면 다시 보이지 않는다. 고객만 공지는 띠에도 본문에도 없다', async ({
  page,
  context,
  baseURL,
}) => {
  const stamp = Date.now();
  const ownerNotice = {
    title: `E2E 원장님 공지 ${stamp}`,
    body: '12월 정산일 안내예요.\n목요일 오후에 들어가요.',
    audience: 'owner',
    minutesAgo: 2,
  } as const;
  // 고객만 공지가 더 최근이어도 원장님 띠에는 원장님 대상 공지가 보여야 한다
  const customerNotice = {
    title: `E2E 고객 공지 ${stamp}`,
    body: '고객에게만 보이는 공지예요.',
    audience: 'customer',
    minutesAgo: 1,
  } as const;
  const [ownerId, customerId] = await insertNotices([ownerNotice, customerNotice]);

  try {
    await signInAs(context, OWNER, baseURL!);

    // 1. 대시보드 위 띠에 원장님 대상 공지 제목
    await page.goto('/owner');
    const banner = page.getByRole('region', { name: '공지' });
    await expect(banner.getByRole('link', { name: ownerNotice.title })).toBeVisible();
    await expect(banner).not.toContainText(customerNotice.title);

    // 2. 제목을 누르면 공지 본문 화면: 화면 제목 '공지', 공지 제목, 운영자가 쓴 줄바꿈 그대로의 본문
    await banner.getByRole('link', { name: ownerNotice.title }).click();
    await expect(page).toHaveURL(new RegExp(`/owner/notices/${ownerId}$`));
    await expect(page.getByRole('heading', { level: 1, name: '공지' })).toBeVisible();
    const article = page.getByRole('article');
    await expect(article.getByRole('heading', { level: 2, name: ownerNotice.title })).toBeVisible();
    await expect
      .poll(() => article.locator('xpath=./p').innerText(), { message: '본문 줄바꿈' })
      .toBe(ownerNotice.body);

    // 3. [←]는 띠를 누른 대시보드로 돌아간다
    await page.getByRole('button', { name: '뒤로 가기' }).click();
    await expect(page).toHaveURL(/\/owner$/);

    // 4. 띠를 닫으면 사라지고, 새로고침해도 다시 보이지 않는다(이 기기 쿠키)
    await banner.getByRole('button', { name: '공지 닫기' }).click();
    await expect(banner).toHaveCount(0);
    // 새로고침은 화면이 다 내려올 때(load)까지 기다려서, 띠 자리(<Suspense>)도 그때 채워져 있다
    await page.reload();
    await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible();
    await expect(banner).toHaveCount(0);

    // 5. 닫은 공지도 본문은 열린다. 고객만 공지는 주소로 들어가도 찾을 수 없다
    await page.goto(`/owner/notices/${ownerId}`);
    await expect(page.getByRole('heading', { level: 2, name: ownerNotice.title })).toBeVisible();
    await page.goto(`/owner/notices/${customerId}`);
    await expect(page.getByText('공지를 찾을 수 없어요')).toBeVisible();
    await expect(page.getByText(customerNotice.title)).toHaveCount(0);
  } finally {
    await withDb((sql) => sql`delete from notices where id in ${sql([ownerId, customerId])}`);
  }
});
