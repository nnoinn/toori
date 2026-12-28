import { expect, type Locator, type Page, test } from '@playwright/test';

import { loseNextReply } from './support/lost-reply';
import { signInAs, withDb } from './support/seed';

// 고객 문의하기(C-109). 내 정보 '고객센터'의 [문의하기]로 쓰기 창(메뉴 없는 화면)을 열어 유형·내용을 적어 보내면
// 내 문의 상세(답변 알림이 여는 주소 /me/inquiries/{문의 id})로 바뀌어 가고, 내 문의 목록에 '접수됨'으로 남는다.
// 내 예약 상세 맨 아래 [이 예약 문의하기]는 그 예약이 붙은 쓰기 창을 열고, 남의 예약은 붙지 않는다.
// [보내기]의 답을 못 받아 다시 눌러도 한 건이고, 보낸 뒤 뒤로 가면 열어 두었던 내 문의 목록에 바로 보인다(#1127).
// 사진은 로컬 Supabase에 저장소를 켜지 않아서(supabase/config.toml) 여기서 보지 않는다(단위 테스트와 손 점검).
// PC·폰이 차례로 같은 고객을 쓰므로 테스트 앞뒤로 시드 고객 B의 문의를 지운다
const CUSTOMER = 'customer-b';
const EMAIL = `${CUSTOMER}@seed.test`;
// 남의 예약으로 쓸 고객(예정·이용 완료·취소 예약이 하나씩 있다, scripts/seed-data.mjs)
const OTHER_EMAIL = 'customer-c@seed.test';
const INQUIRY_PATH = /\/me\/inquiries\/[0-9a-f-]{36}$/;
const NEW_PATH = /\/me\/inquiries\/new$/;

async function clearInquiries() {
  await withDb(async (sql) => {
    await sql`
      delete from inquiries
      where customer_id in (
        select c.id from customers c join auth.users u on u.id = c.user_id
        where u.email = ${EMAIL}
      )`;
  });
}

test.beforeEach(clearInquiries);
test.afterEach(clearInquiries);

/** 시드 고객 B가 보낸 문의(보낸 순서) */
async function inquiriesOfCustomer() {
  return withDb(
    (sql) => sql<
      {
        id: string;
        category: string;
        body: string;
        status: string;
        reservation_id: string | null;
        owner_id: string | null;
      }[]
    >`
      select i.id, i.category, i.body, i.status, i.reservation_id, i.owner_id
      from inquiries i join customers c on c.id = i.customer_id join auth.users u on u.id = c.user_id
      where u.email = ${EMAIL}
      order by i.created_at`,
  );
}

type SeedReservation = { id: string; shopName: string; menuName: string; startAt: Date };

/** 그 고객의 이용 완료 예약 하나(다른 테스트가 바꾸지 않는 시드 예약) */
async function completedReservationOf(email: string): Promise<SeedReservation> {
  const [row] = await withDb(
    (sql) => sql<SeedReservation[]>`
      select r.id, sh.name as "shopName", s.menu_name as "menuName", s.start_at as "startAt"
      from reservations r
      join slots s on s.id = r.slot_id
      join shops sh on sh.id = s.shop_id
      join customers c on c.id = r.customer_id
      join auth.users u on u.id = c.user_id
      where u.email = ${email}
        and r.status = 'completed' and r.visit_result = 'visited' and r.voided_at is null
      order by s.start_at
      limit 1`,
  );
  expect(row, `${email}의 이용 완료 예약`).toBeDefined();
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
 * (GitHub 검사에서 가끔, guide.spec.ts와 같다) 주소가 바뀔 때까지 다시 누른다
 */
async function clickUntilUrl(page: Page, link: Locator, url: RegExp) {
  await expect(async () => {
    if (!url.test(page.url())) await link.click({ timeout: 2_000 });
    await expect(page).toHaveURL(url, { timeout: 2_000 });
  }).toPass({ timeout: 15_000 });
}

/** 내 정보 고객센터의 링크를 눌러 그 화면으로 간다 */
async function openFromSupport(page: Page, name: string, url: RegExp) {
  const support = page.getByRole('region', { name: '고객센터' });
  await clickUntilUrl(page, support.getByRole('link', { name, exact: true }), url);
}

test('내 정보 고객센터에서 보낸 문의는 내 문의 상세에서 답변을 기다리고, 내 문의 목록에 접수됨으로 남는다', async ({
  page,
  context,
  baseURL,
}) => {
  await signInAs(context, CUSTOMER, baseURL!);
  await page.goto('/me');
  await openFromSupport(page, '문의하기', NEW_PATH);
  await expect(page.getByRole('heading', { name: '문의하기', level: 1 })).toBeVisible();

  const send = page.getByRole('button', { name: '보내기', exact: true });
  const body = page.getByRole('textbox', { name: '내용' });
  // 유형을 고르기 전에는 보내지 않는다
  await send.click();
  await expect(
    page.getByRole('alert').filter({ hasText: '문의 유형을 골라 주세요' }),
  ).toBeVisible();
  await pickCategory(page, '이용 방법');
  await expect(page.getByRole('alert').filter({ hasText: '문의 유형을 골라 주세요' })).toHaveCount(
    0,
  );
  // 내용이 빈칸뿐이면 보내지 않고 내용 칸으로 간다
  await body.fill('  \n ');
  await send.click();
  await expect(page.getByRole('alert').filter({ hasText: '내용을 적어 주세요' })).toBeVisible();
  await expect(body).toBeFocused();
  expect(await inquiriesOfCustomer()).toHaveLength(0);

  const text = '관심 동네를 바꾸는 방법이 궁금해요.\n두 군데를 같이 볼 수 있나요?';
  await body.fill(text);
  await send.click();

  // 답변 알림이 여는 주소(내 문의 상세)로 바뀌어 간다. 답변 전이라 기다린다는 안내가 보인다
  await expect(page).toHaveURL(INQUIRY_PATH);
  const inquiryId = page.url().split('/').pop()!;
  // 떠난 쓰기 창도 숨겨진 채 남아 있어서(Next) 그 내용 칸에 같은 글이 잠깐 남을 수 있다. 상세(article) 안에서 찾는다
  const detail = page.getByRole('article');
  await expect(detail.getByRole('heading', { name: '이용 방법', level: 2 })).toBeVisible();
  await expect(detail.getByText('접수됨', { exact: true })).toBeVisible();
  // 내용은 줄바꿈 그대로 보인다
  const shown = detail.getByText('두 군데를 같이 볼 수 있나요?');
  await expect(shown).toBeVisible();
  expect(await shown.innerText()).toBe(text);
  await expect(
    detail.getByText('답변을 기다리고 있어요. 답변이 오면 알림으로 알려 드려요.'),
  ).toBeVisible();
  // 고객 문의로, 적은 그대로(앞뒤 빈칸만 빼고) 남는다
  expect(await inquiriesOfCustomer()).toEqual([
    {
      id: inquiryId,
      category: 'how_to',
      body: text,
      status: 'open',
      reservation_id: null,
      owner_id: null,
    },
  ]);

  // 쓰기 창은 바꿔 갔으므로 뒤로 가면 내 정보다. 다시 [문의하기]를 열면 빈 창이다
  await page.goBack();
  await expect(page).toHaveURL(/\/me$/);
  await openFromSupport(page, '문의하기', NEW_PATH);
  await expect(body).toHaveValue('');
  await expect(
    page.getByRole('group', { name: '어떤 문의인가요?' }).getByRole('radio', { checked: true }),
  ).toHaveCount(0);

  // 내 정보 [내 문의] → 보낸 문의 한 줄 → 누르면 그 상세
  await page.goto('/me');
  await openFromSupport(page, '내 문의', /\/me\/inquiries$/);
  const rows = page.getByRole('list', { name: '보낸 문의' }).getByRole('listitem');
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toContainText('접수됨');
  await expect(rows.first()).toContainText('이용 방법');
  // 줄바꿈은 빈칸 하나로 보인다
  await expect(rows.first()).toContainText(
    '관심 동네를 바꾸는 방법이 궁금해요. 두 군데를 같이 볼 수 있나요?',
  );
  await rows.first().getByRole('link').click();
  await expect(page).toHaveURL(new RegExp(`/me/inquiries/${inquiryId}$`));
});

test('[보내기]의 답을 못 받아 다시 눌러도 문의는 한 건이고, 뒤로 가면 내 문의 목록에 바로 보인다', async ({
  page,
  context,
  baseURL,
}) => {
  await signInAs(context, CUSTOMER, baseURL!);
  // 비어 있는 내 문의를 먼저 열어 둔다. 뒤로 가면 이 화면으로 돌아온다
  await page.goto('/me/inquiries');
  await expect(page.getByText('보낸 문의가 없어요')).toBeVisible();
  await clickUntilUrl(
    page,
    page.getByRole('link', { name: '문의하기', exact: true }).first(),
    NEW_PATH,
  );
  await pickCategory(page, '오류 신고');
  const text = '지도가 열리지 않아요';
  await page.getByRole('textbox', { name: '내용' }).fill(text);

  // 저장은 서버에서 끝났는데 답만 끊긴다
  await loseNextReply(page, '/me/inquiries/new');
  const send = page.getByRole('button', { name: '보내기', exact: true });
  await send.click();
  await expect(
    page
      .getByRole('alert')
      .filter({ hasText: '문의를 보내지 못했어요. 잠시 후 다시 시도해 주세요' }),
  ).toBeVisible();
  const [saved, ...more] = await inquiriesOfCustomer();
  expect(saved).toMatchObject({ category: 'bug', body: text });
  expect(more).toEqual([]);

  // 다시 누르면 앞에서 보낸 그 문의의 상세로 간다
  await send.click();
  await expect(page).toHaveURL(new RegExp(`/me/inquiries/${saved.id}$`));
  await expect(page.getByRole('article').getByText('접수됨', { exact: true })).toBeVisible();
  expect(await inquiriesOfCustomer()).toHaveLength(1);

  // 뒤로 가면 보내기 전에 열어 둔 빈 목록이 아니라 방금 보낸 문의가 보인다
  await page.goBack();
  await expect(page).toHaveURL(/\/me\/inquiries$/);
  const rows = page.getByRole('list', { name: '보낸 문의' }).getByRole('listitem');
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toContainText(text);
});

test('내 예약 상세의 [이 예약 문의하기]로 열면 그 예약이 붙어 보내지고, 남의 예약은 붙지 않는다', async ({
  page,
  context,
  baseURL,
}) => {
  await signInAs(context, CUSTOMER, baseURL!);

  // 남의 예약 id를 주소에 넣으면 붙이지 않고, 예약 없이 보낼 수 있다고 알린다
  const others = await completedReservationOf(OTHER_EMAIL);
  await page.goto(`/me/inquiries/new?reservation=${others.id}`);
  await expect(page.getByRole('heading', { name: '문의하기', level: 1 })).toBeVisible();
  await expect(
    page
      .getByRole('status')
      .filter({ hasText: '그 예약을 찾을 수 없어요. 예약 없이 보낼 수 있어요.' }),
  ).toBeVisible();
  await expect(page.getByRole('region', { name: '관련 예약' })).toHaveCount(0);
  await expect(page.getByText(others.shopName)).toHaveCount(0);

  // 내 예약 상세 맨 아래 [이 예약 문의하기]
  const mine = await completedReservationOf(EMAIL);
  const line = `${mine.shopName} · ${kstLabel(mine.startAt)} · ${mine.menuName}`;
  await page.goto(`/reservations/${mine.id}`);
  await clickUntilUrl(
    page,
    page.getByRole('link', { name: '이 예약 문의하기' }),
    new RegExp(`/me/inquiries/new\\?reservation=${mine.id}$`),
  );
  await expect(page.getByRole('region', { name: '관련 예약' })).toContainText(line);

  await pickCategory(page, '예약·결제·환불');
  await page.getByRole('textbox', { name: '내용' }).fill('방문 뒤 영수증을 받을 수 있나요?');
  await page.getByRole('button', { name: '보내기', exact: true }).click();

  // 상세에 관련 예약 줄이 보이고, 누르면 그 예약 상세로 간다
  await expect(page).toHaveURL(INQUIRY_PATH);
  const related = page.getByRole('link', { name: /관련 예약/ });
  await expect(related).toContainText(line);
  const [saved] = await inquiriesOfCustomer();
  expect(saved).toMatchObject({ category: 'booking_payment', reservation_id: mine.id });
  await related.click();
  await expect(page).toHaveURL(new RegExp(`/reservations/${mine.id}$`));
});
