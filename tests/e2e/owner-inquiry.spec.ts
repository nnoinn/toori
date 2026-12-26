import { expect, type Locator, type Page, test } from './support/zz-dialog-measure';

import { signInAs, withDb } from './support/seed';

// 원장님 문의하기(S-413). 왼쪽 메뉴 아래 [문의하기]로 보낸 문의 목록(/owner/inquiries)을 열고 [새 문의 쓰기]에서
// 원장님 유형 6가지 중 하나와 내용을 적어 보내면 문의 상세(답변 알림이 여는 주소 /owner/inquiries/{문의 id})로 가고,
// 목록에 '접수됨'으로 남는다. 예약 상세 맨 아래 [이 예약 문의하기]는 그 예약이 붙은 쓰기 창을 열고, 남의 샵 예약은 붙지 않는다.
// 쓰기 창·목록·상세는 고객 문의(inquiry.spec.ts)와 같은 공통 부품이라 입력 검사·사진은 그쪽 테스트가 본다.
// 테스트 앞뒤로 시드 원장님 A의 문의를 지운다
const OWNER = 'owner-a';
const EMAIL = `${OWNER}@seed.test`;
const INQUIRY_PATH = /\/owner\/inquiries\/[0-9a-f-]{36}$/;
const NEW_PATH = /\/owner\/inquiries\/new$/;
const OWNER_CATEGORIES = ['입점·가입', '매물 등록', '예약·정산', '오류 신고', '의견·제안', '기타'];

// 원장님 화면의 폰 배치는 사이클 5단계에서 만들어서, 그 전까지 PC에서만 본다(#592 3차 폰 크기 실행에서 건너뛴다)
test.skip(
  ({ isMobile }) => isMobile,
  '원장님 화면의 폰 배치는 사이클 5단계에서 만들어서, 그 전까지 PC에서만 본다',
);

async function clearInquiries() {
  await withDb(async (sql) => {
    await sql`
      delete from inquiries
      where owner_id in (
        select o.id from owners o join auth.users u on u.id = o.user_id
        where u.email = ${EMAIL}
      )`;
  });
}

test.beforeEach(clearInquiries);
test.afterEach(clearInquiries);

/** 시드 원장님 A가 보낸 문의(보낸 순서) */
async function inquiriesOfOwner() {
  return withDb(
    (sql) => sql<
      {
        id: string;
        category: string;
        body: string;
        status: string;
        reservation_id: string | null;
        customer_id: string | null;
      }[]
    >`
      select i.id, i.category, i.body, i.status, i.reservation_id, i.customer_id
      from inquiries i join owners o on o.id = i.owner_id join auth.users u on u.id = o.user_id
      where u.email = ${EMAIL}
      order by i.created_at`,
  );
}

type SeedReservation = { id: string; shopName: string; menuName: string; startAt: Date };

/** 이용 완료 예약 하나(다른 테스트가 바꾸지 않는 시드 예약). mine이면 원장님 A 샵, 아니면 다른 샵 */
async function completedReservation(mine: boolean): Promise<SeedReservation> {
  const [row] = await withDb(
    (sql) => sql<SeedReservation[]>`
      select r.id, sh.name as "shopName", s.menu_name as "menuName", s.start_at as "startAt"
      from reservations r
      join slots s on s.id = r.slot_id
      join shops sh on sh.id = s.shop_id
      where r.status = 'completed' and r.visit_result = 'visited' and r.voided_at is null
        and (sh.owner_id in (
          select o.id from owners o join auth.users u on u.id = o.user_id where u.email = ${EMAIL}
        )) = ${mine}
      order by s.start_at
      limit 1`,
  );
  expect(row, mine ? '원장님 A 샵의 이용 완료 예약' : '다른 샵의 이용 완료 예약').toBeDefined();
  return row;
}

/** 관련 예약 한 줄에 나올 한국 시각. 예: "12/5(토) 15:00" */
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

/** 유형 칩은 글자를 누른다(라디오는 화면 읽기용으로 숨겨 두었다) */
async function pickCategory(page: Page, label: string) {
  const categories = page.getByRole('group', { name: '어떤 문의인가요?' });
  await categories.getByText(label, { exact: true }).click();
  await expect(categories.getByRole('radio', { name: label })).toBeChecked();
}

/**
 * 링크를 눌러 그 주소로 간다. 화면이 막 열려 링크가 아직 동작하기 전에 누르면 클릭이 사라질 때가 있어서
 * (GitHub 검사에서 가끔, inquiry.spec.ts와 같다) 주소가 바뀔 때까지 다시 누른다
 */
async function clickUntilUrl(page: Page, link: Locator, url: RegExp) {
  await expect(async () => {
    if (!url.test(page.url())) await link.click({ timeout: 2_000 });
    await expect(page).toHaveURL(url, { timeout: 2_000 });
  }).toPass({ timeout: 15_000 });
}

test('메뉴 아래 [문의하기]에서 원장님 유형으로 보낸 문의는 상세에서 답변을 기다리고, 보낸 문의 목록에 접수됨으로 남는다', async ({
  page,
  context,
  baseURL,
}) => {
  await signInAs(context, OWNER, baseURL!);
  await page.goto('/owner');

  // 왼쪽 메뉴 아래(로그아웃 위) [문의하기] → 보낸 문의가 아직 없다
  const menu = page.getByRole('complementary', { name: '원장님 메뉴' });
  await clickUntilUrl(
    page,
    menu.getByRole('link', { name: '문의하기', exact: true }),
    /\/owner\/inquiries$/,
  );
  await expect(page.getByRole('heading', { name: '문의하기', level: 1 })).toBeVisible();
  await expect(menu.getByRole('link', { name: '문의하기', exact: true })).toHaveAttribute(
    'aria-current',
    'page',
  );
  await expect(page.getByRole('list', { name: '보낸 문의' })).toHaveCount(0);

  await clickUntilUrl(page, page.getByRole('link', { name: '새 문의 쓰기' }), NEW_PATH);
  await expect(page.getByRole('heading', { name: '새 문의 쓰기', level: 1 })).toBeVisible();

  // 원장님 유형 6가지만 고를 수 있다(고객 유형 '이용 방법'은 없다)
  const categories = page.getByRole('group', { name: '어떤 문의인가요?' });
  await expect(categories.getByRole('radio')).toHaveCount(OWNER_CATEGORIES.length);
  for (const label of OWNER_CATEGORIES) {
    await expect(categories.getByRole('radio', { name: label })).toHaveCount(1);
  }
  await expect(categories.getByRole('radio', { name: '이용 방법' })).toHaveCount(0);

  await pickCategory(page, '매물 등록');
  const text = '시간대 매물을 여러 개 한 번에 올리는 방법이 궁금해요.\n주말만 올리고 싶어요.';
  await page.getByRole('textbox', { name: '내용' }).fill(text);
  await page.getByRole('button', { name: '보내기', exact: true }).click();

  // 답변 알림이 여는 주소(문의 상세)로 바뀌어 간다
  await expect(page).toHaveURL(INQUIRY_PATH);
  const inquiryId = page.url().split('/').pop()!;
  const detail = page.getByRole('article');
  await expect(detail.getByRole('heading', { name: '매물 등록', level: 2 })).toBeVisible();
  await expect(detail.getByText('접수됨', { exact: true })).toBeVisible();
  await expect(
    detail.getByText('답변을 기다리고 있어요. 답변이 오면 알림으로 알려 드려요.'),
  ).toBeVisible();
  // 원장님 문의로 남는다(고객 칸은 비어 있다)
  expect(await inquiriesOfOwner()).toEqual([
    {
      id: inquiryId,
      category: 'listing',
      body: text,
      status: 'open',
      reservation_id: null,
      customer_id: null,
    },
  ]);

  // 내 계정 '고객센터'의 [보낸 문의] → 보낸 문의 한 줄 → 누르면 그 상세
  await page.goto('/owner/account');
  const support = page.getByRole('region', { name: '고객센터' });
  await expect(support.getByRole('link', { name: '새 문의 쓰기' })).toHaveAttribute(
    'href',
    '/owner/inquiries/new',
  );
  await clickUntilUrl(
    page,
    support.getByRole('link', { name: '보낸 문의' }),
    /\/owner\/inquiries$/,
  );
  const rows = page.getByRole('list', { name: '보낸 문의' }).getByRole('listitem');
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toContainText('접수됨');
  await expect(rows.first()).toContainText('매물 등록');
  await rows.first().getByRole('link').click();
  await expect(page).toHaveURL(new RegExp(`/owner/inquiries/${inquiryId}$`));
});

test('예약 상세의 [이 예약 문의하기]로 열면 그 예약이 붙어 보내지고, 남의 샵 예약은 붙지 않는다', async ({
  page,
  context,
  baseURL,
}) => {
  await signInAs(context, OWNER, baseURL!);

  // 남의 샵 예약 id를 주소에 넣으면 붙이지 않고, 예약 없이 보낼 수 있다고 알린다
  const others = await completedReservation(false);
  await page.goto(`/owner/inquiries/new?reservation=${others.id}`);
  await expect(page.getByRole('heading', { name: '새 문의 쓰기', level: 1 })).toBeVisible();
  await expect(
    page
      .getByRole('status')
      .filter({ hasText: '그 예약을 찾을 수 없어요. 예약 없이 보낼 수 있어요.' }),
  ).toBeVisible();
  await expect(page.getByRole('region', { name: '관련 예약' })).toHaveCount(0);
  await expect(page.getByText(others.shopName)).toHaveCount(0);

  // 예약 상세 맨 아래 [이 예약 문의하기]
  const mine = await completedReservation(true);
  const line = `${mine.shopName} · ${kstLabel(mine.startAt)} · ${mine.menuName}`;
  await page.goto(`/owner/reservations/${mine.id}`);
  await clickUntilUrl(
    page,
    page.getByRole('link', { name: '이 예약 문의하기' }),
    new RegExp(`/owner/inquiries/new\\?reservation=${mine.id}$`),
  );
  await expect(page.getByRole('region', { name: '관련 예약' })).toContainText(line);

  await pickCategory(page, '예약·정산');
  await page.getByRole('textbox', { name: '내용' }).fill('이 예약의 정산 예정일이 궁금해요.');
  await page.getByRole('button', { name: '보내기', exact: true }).click();

  // 상세에 관련 예약 줄이 보이고, 누르면 원장님 예약 상세로 간다
  await expect(page).toHaveURL(INQUIRY_PATH);
  const related = page.getByRole('link', { name: /관련 예약/ });
  await expect(related).toContainText(line);
  const [saved] = await inquiriesOfOwner();
  expect(saved).toMatchObject({ category: 'booking_settlement', reservation_id: mine.id });
  await related.click();
  await expect(page).toHaveURL(new RegExp(`/owner/reservations/${mine.id}$`));
});
