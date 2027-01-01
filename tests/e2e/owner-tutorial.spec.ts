import { expect, type Page, test } from '@playwright/test';

import { CHECKLIST_TITLE } from '@/app/owner/(console)/tutorial/checklist';
import { tutorialMemoryKey } from '@/app/owner/(console)/tutorial/tutorial-memory';

import { dateLabel, firstOpenDateKey } from './support/dates';
import { ownerShopId, signInAs, withDb } from './support/seed';

// 원장님 튜토리얼(#23 원장님 E2E 12번 흐름, S-412, TUTOR-01~03).
// 안내를 한 번도 안 본 브라우저(테스트마다 새 브라우저라 기록이 비어 있다)로 대시보드 "투리 시작하기" 체크 목록 →
// 매물 등록 말풍선(한 시술·시간대) → 체크 목록 건너뛰기 → 내 계정 [사용 안내 다시 보기] → 첫 매물을 올리면 체크 목록이 끝난다.
// 체크 목록 건너뛰기와 본 말풍선은 이 브라우저에만 남는다(localStorage, 새 DB 없음, #618).
// 시드 원장님 L(샘플 헤어 정왕, scripts/seed-data.mjs)로 본다: 승인됐고 메뉴 "커트"(60분)는 있지만 매물이 없어서 체크 목록이 3/4다.
// 원장님 A는 매물이 있어 체크 목록이 다 끝나 보이지 않는다. 샵 L은 시흥시라 고객 화면에 나오지 않고, 월요일 휴무다.
// 예약 상세 말풍선은 샵 L에 예약이 없어서, 두 번째 테스트가 원장님 A의 처리 전 예약으로 본다(처리하지 않고 창만 열었다 닫는다)
const OWNER = 'owner-l';
const OWNER_EMAIL = 'owner-l@seed.test';
const MENU = '커트';
const RATE = '30%';

// 원장님 화면의 폰 배치는 사이클 5단계에서 만들어서, 그 전까지 PC에서만 본다(#592 3차 폰 크기 실행에서 건너뛴다)
test.skip(
  ({ isMobile }) => isMobile,
  '원장님 화면의 폰 배치는 사이클 5단계에서 만들어서, 그 전까지 PC에서만 본다',
);

/** 테스트를 시작한 시각. 이 뒤에 샵 L에 생긴 매물을 끝나면 지운다 */
let startedAt: Date | null = null;

test.beforeEach(() => {
  startedAt = new Date();
});

// 테스트가 올린 첫 매물을 지운다. 남으면 다시 돌 때(GitHub 검사는 한 번 더 돈다) 샵 L의 첫 매물 단계가 이미 끝나 체크 목록이 안 보인다.
// 예약·결제가 없는 매물이라 다른 표가 가리키지 않는다.
// 폰에서 건너뛰면 위 beforeEach는 돌지 않고 이 afterEach만 돌아서, 시작 시각이 없으면 지우지 않는다
test.afterEach(async () => {
  if (!startedAt) return;
  const since = startedAt;
  startedAt = null;
  await withDb(async (sql) => {
    await sql`delete from slots where shop_id = (${ownerShopId(sql, OWNER_EMAIL)}) and created_at >= ${since}`;
  });
});

test('안내를 처음 보는 원장님: 체크 목록에서 매물 등록으로 가면 말풍선이 보이는 칸만 차례로 뜨고, 마치거나 건너뛰면 다시 뜨지 않으며, 건너뛴 체크 목록과 말풍선은 내 계정 [사용 안내 다시 보기]로 돌아오고, 첫 매물을 올리면 체크 목록이 끝난다', async ({
  page,
  context,
  baseURL,
}) => {
  const memoryKey = tutorialMemoryKey(await shopIdOf());
  await signInAs(context, OWNER, baseURL!);

  // 1. 대시보드 맨 위 "투리 시작하기" 3/4: 입점 신청·승인·메뉴 등록은 끝났고 첫 매물이 다음 단계다
  await page.goto('/owner');
  const checklist = page.getByRole('region', { name: new RegExp(`^${CHECKLIST_TITLE}\\s*3/4$`) });
  await expect(checklist).toBeVisible();
  const step = (title: string) => checklist.getByRole('listitem').filter({ hasText: title });
  await expect(checklist.getByRole('listitem')).toHaveCount(4);
  for (const title of ['입점 신청', '입점 승인', '메뉴 등록']) {
    await expect(step(title), title).toContainText('(끝남)');
    await expect(step(title).getByRole('link')).toHaveCount(0);
  }
  await expect(step('첫 매물 올리기')).toContainText('(아직)');
  await expect(step('첫 매물 올리기')).toContainText('비어 있는 시간을 할인해서 올려요');

  // 2. [매물 등록] → 한 시술 매물 말풍선. 지난 매물이 없는 샵이라 "지난 매물로 빠르게 올리기" 칸이 없어서 그 말풍선은 건너뛰고 2개다
  await step('첫 매물 올리기').getByRole('link', { name: '매물 등록', exact: true }).click();
  await expect(page).toHaveURL(/\/owner\/slots\/new$/);
  await expect(bubble(page, '등록 방식 고르기')).toContainText('1/2');
  // 말풍선 밖을 눌러도 안내가 끝나지 않는다(12/21 회의). 화면은 그대로 쓸 수 있어서 ① 서비스가 골라진다
  await chooseMenu(page);
  await expect(bubble(page, '등록 방식 고르기')).toContainText('1/2');
  expect(await memoryOf(page, memoryKey), '밖을 눌러도 본 것으로 남기지 않는다').toBeNull();
  await bubble(page, '등록 방식 고르기').getByRole('button', { name: '다음', exact: true }).click();
  await expect(bubble(page, '서비스 → 시간 → 할인율')).toContainText('2/2');
  // 칸 오른쪽에 띄우는 말풍선이라, 창을 좁혀 자리가 없어지면 칸 위로 옮겨 화면 안에 있다(#1034 133번, 왼쪽으로 잘렸었다)
  const wide = page.viewportSize()!;
  await page.setViewportSize({ width: 768, height: wide.height });
  await expect(bubble(page, '서비스 → 시간 → 할인율')).toBeInViewport({ ratio: 1 });
  await page.setViewportSize(wide);
  await expect(bubble(page, '서비스 → 시간 → 할인율')).toBeInViewport({ ratio: 1 });
  await bubble(page, '서비스 → 시간 → 할인율')
    .getByRole('button', { name: '마치기', exact: true })
    .click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect(await memoryOf(page, memoryKey), '마친 말풍선을 이 브라우저에 남긴다').toEqual({
    checklistHidden: false,
    seenTours: ['slot_single'],
  });

  // 3. 다시 열어도 한 시술 매물 말풍선은 뜨지 않는다(① 서비스를 누를 수 있으면 화면이 기록을 읽은 뒤다)
  await page.reload();
  await chooseMenu(page);
  await expect(page.getByRole('dialog')).toHaveCount(0);

  // 4. [시간대 매물] 탭을 처음 열면 그 탭의 말풍선이 뜬다. [건너뛰기]도 본 것으로 남아 다시 열어도 뜨지 않는다
  await page.getByRole('tab', { name: /^시간대 매물/ }).click();
  await expect(bubble(page, '날짜와 시간대 고르기')).toContainText('1/2');
  await bubble(page, '날짜와 시간대 고르기')
    .getByRole('button', { name: '건너뛰기', exact: true })
    .click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await page.reload();
  await page.getByRole('tab', { name: /^시간대 매물/ }).click();
  await expect(page.getByRole('tab', { name: /^시간대 매물/ })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  await expect(page.getByRole('dialog')).toHaveCount(0);

  // 5. 대시보드 체크 목록 [건너뛰기] → 사라지고, 다시 열어도 보이지 않는다
  await page.goto('/owner');
  await checklist.getByRole('button', { name: '건너뛰기', exact: true }).click();
  await expect(checklist).toHaveCount(0);
  expect(await memoryOf(page, memoryKey), '건너뛴 체크 목록과 본 말풍선').toEqual({
    checklistHidden: true,
    seenTours: ['slot_single', 'slot_window'],
  });
  await page.reload();
  await expectDashboardContent(page);
  await expect(checklist).toHaveCount(0);

  // 6. 내 계정 "사용 안내" [사용 안내 다시 보기] → 체크 목록과 말풍선이 처음처럼 돌아온다
  await page.goto('/owner/account');
  const guide = page.locator('[data-slot=card]').filter({ hasText: '사용 안내' });
  await expect(guide).toContainText('건너뛰었거나 이미 본 안내가 있어요.');
  await expect(guide).toContainText(`대시보드 맨 위 ${CHECKLIST_TITLE} 목록과`);
  // 새로 연 화면은 기록을 읽기 전에 체크 목록을 그리지 않아서, 위 5단계의 새로고침 확인만으로는 다시 나타나는 것을 놓친다
  // (건너뛰기를 이번 방문에서만 기억하게 일부러 깨도 통과했다, #759). 위 안내 글은 기록을 읽은 뒤에 나오므로 이 화면은 준비됐고,
  // 여기서 왼쪽 메뉴로 대시보드에 가면(화면 안 이동) 체크 목록은 기록을 읽은 채로 그려진다. 그때 보이지 않아야 한다
  await page.getByRole('link', { name: '대시보드', exact: true }).click();
  await expect(page).toHaveURL(/\/owner$/);
  await expectDashboardContent(page);
  await expect(checklist).toHaveCount(0);
  await page.getByRole('link', { name: '내 계정', exact: true }).click();
  await expect(guide).toContainText('건너뛰었거나 이미 본 안내가 있어요.');
  await guide.getByRole('button', { name: '사용 안내 다시 보기', exact: true }).click();
  await expect(guide.getByRole('button', { name: '사용 안내 다시 보기' })).toHaveCount(0);
  expect(await memoryOf(page, memoryKey), '다시 보기는 기록을 지운다').toBeNull();
  await page.goto('/owner');
  await expect(checklist).toBeVisible();
  await page.goto('/owner/slots/new');
  await expect(bubble(page, '등록 방식 고르기')).toContainText('1/2');
  await bubble(page, '등록 방식 고르기')
    .getByRole('button', { name: '건너뛰기', exact: true })
    .click();
  await expect(page.getByRole('dialog')).toHaveCount(0);

  // 7. 3탭으로 첫 매물을 올린다(시작이 48시간보다 먼 날이라 게시예정, 4일 뒤부터 휴무인 월요일은 건너뛴다)
  await chooseMenu(page);
  await page.getByRole('button', { name: '다음', exact: true }).click();
  await page
    .getByRole('group', { name: '날짜' })
    .getByRole('button', { name: dateLabel(firstOpenDateKey(4)), exact: true })
    .click();
  await page.getByRole('region', { name: '시작 시각' }).locator('button:enabled').first().click();
  await page.getByRole('button', { name: '다음', exact: true }).click();
  await page.getByRole('radiogroup', { name: '할인율' }).getByRole('radio', { name: RATE }).click();
  await page.getByRole('button', { name: '등록하기', exact: true }).click();
  await expect(page.getByText('매물을 올렸어요')).toBeVisible();

  // 8. 모든 단계가 끝나면 서버가 체크 목록을 그리지 않는다. 내 계정 안내도 체크 목록 없이 말풍선만 말한다
  await page.goto('/owner/account');
  await expect(guide).toContainText(
    '다시 보기를 누르면 매물 등록·예약 상세의 안내 말풍선이 처음처럼 다시 보여요.',
  );
  await expect(guide).not.toContainText(CHECKLIST_TITLE);
  // 위 6단계처럼 기록을 읽은 내 계정 화면에서 메뉴로 대시보드에 가서 본다
  await page.getByRole('link', { name: '대시보드', exact: true }).click();
  await expect(page).toHaveURL(/\/owner$/);
  await expectDashboardContent(page);
  await expect(checklist).toHaveCount(0);
  await expect(page.getByRole('region', { name: new RegExp(`^${CHECKLIST_TITLE}`) })).toHaveCount(
    0,
  );
});

test('예약 상세에서 [방문 완료] 창을 열어 둔 동안에는 말풍선이 그 창 위에 뜨지 않고, 창을 닫으면 처음부터 뜬다', async ({
  page,
  context,
  baseURL,
}) => {
  const { shopId, reservationId } = await needsVisitReservation();
  const memoryKey = tutorialMemoryKey(shopId);
  await signInAs(context, 'owner-a', baseURL!);
  // 화면이 뜨자마자 누르는 순서는 테스트에서 맞출 수 없어서, 본 것으로 두고 창을 연 뒤에 기록을 지워 그때 말풍선이 뜰 차례가 되게 한다
  await page.goto('/owner');
  await page.evaluate(([key, value]) => localStorage.setItem(key, value), [
    memoryKey,
    JSON.stringify({ checklistHidden: false, seenTours: ['reservation_detail'] }),
  ] as const);
  await page.goto(`/owner/reservations/${reservationId}`);
  await page.getByRole('button', { name: '방문 완료', exact: true }).click();
  const visit = page.getByRole('dialog', { name: '방문 완료로 처리할까요?' });
  await expect(visit).toBeVisible();

  // 1. 창이 열려 있는 동안에는 뜨지 않는다. 다른 탭에서 [다시 보기]를 누른 것처럼 기록을 지운다.
  //    열어 두는 창인지 0.06초 보고 넘어가는 기다리기(after-closing.ts)로는 막지 못하므로, 그보다 넉넉히 지난 뒤에 본다
  await page.evaluate((key) => {
    localStorage.removeItem(key);
    window.dispatchEvent(new StorageEvent('storage', { key }));
  }, memoryKey);
  await page.waitForTimeout(500);
  // 뒤에 있는 것까지 센다(창이 열리면 그 밖은 이름으로 찾을 수 없다)
  await expect(page.locator('[data-slot=popover-content]')).toHaveCount(0);

  // 2. 창을 닫으면 첫 말풍선부터 뜬다
  await visit.getByRole('button', { name: '취소', exact: true }).click();
  await expect(visit).toBeHidden();
  await expect(bubble(page, '예약번호 맞춰 보기')).toContainText('1/4');

  // 3. [다음]을 누르면 방문 처리 → 취소 → 예약자 칸 차례로, 말풍선이 모두 화면 안에 뜬다
  for (const [title, next, order] of [
    ['예약번호 맞춰 보기', '방문 완료·노쇼', '2/4'],
    ['방문 완료·노쇼', '예약 취소', '3/4'],
    ['예약 취소', '예약자 연락처', '4/4'],
  ] as const) {
    await bubble(page, title).getByRole('button', { name: '다음', exact: true }).click();
    await expect(bubble(page, next)).toContainText(order);
    await expect(bubble(page, next), next).toBeInViewport({ ratio: 1 });
  }
});

test('창을 여는 순간 말풍선이 늦게 그려져도 창 아래에 있어서, 창 안을 누를 수 있다', async ({
  page,
  context,
  baseURL,
}) => {
  const { shopId, reservationId } = await needsVisitReservation();
  const memoryKey = tutorialMemoryKey(shopId);
  await signInAs(context, 'owner-a', baseURL!);
  await page.goto('/owner');
  await page.evaluate(([key, value]) => localStorage.setItem(key, value), [
    memoryKey,
    JSON.stringify({ checklistHidden: false, seenTours: ['reservation_detail'] }),
  ] as const);
  await page.goto(`/owner/reservations/${reservationId}`);
  await page.getByRole('button', { name: '방문 완료', exact: true }).click();
  const visit = page.getByRole('dialog', { name: '방문 완료로 처리할까요?' });
  await expect(visit).toBeVisible();

  // 열린 창이 없는 것을 보고 말풍선을 그리는 사이 창이 먼저 뜨는 순서를 만든다(#1144·#1131의 검사에서 가끔 이렇게 됐다).
  // 연 창을 잠깐 감추면 열린 창이 없다고 보고, 말풍선이 창보다 나중에 그려진다
  const hidden = await page.addStyleTag({
    content: '[data-slot=dialog-content], [data-slot=dialog-overlay] { display: none !important; }',
  });
  await page.evaluate((key) => {
    localStorage.removeItem(key);
    window.dispatchEvent(new StorageEvent('storage', { key }));
  }, memoryKey);
  const late = page.locator('[data-slot=popover-content]');
  await expect(late).toContainText('1/4');
  await hidden.evaluate((style: HTMLElement) => style.remove());
  await expect(visit).toBeVisible();

  // 말풍선 한가운데를 짚으면 말풍선이 아니라 창(이나 창 뒤의 어두운 바탕)이 있다
  await expect
    .poll(() =>
      late.evaluate((element) => {
        const box = element.getBoundingClientRect();
        const top = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
        return top?.closest('[data-slot]')?.getAttribute('data-slot') ?? null;
      }),
    )
    .toMatch(/^dialog-/);
  await visit.getByRole('button', { name: '취소', exact: true }).click();
  await expect(visit).toBeHidden();
  await expect(bubble(page, '예약번호 맞춰 보기')).toContainText('1/4');
});

/**
 * 대시보드 본문(날짜 탭)이 그려질 때까지 기다린다. 체크 목록은 제목 아래 나중에 받아 오는 칸(Suspense) 안에서 날짜 탭과 같이 오므로,
 * 제목만 보고 '체크 목록이 없다'고 보면 아직 안 온 것을 없다고 본다(#759 깨 보기에서 놓쳤다)
 */
async function expectDashboardContent(page: Page) {
  await expect(page.getByRole('heading', { name: '대시보드' })).toBeVisible();
  await expect(page.getByRole('tablist', { name: '날짜' })).toBeVisible();
}

/** 화면별 말풍선(제목이 이름인 창) */
function bubble(page: Page, title: string) {
  return page.getByRole('dialog', { name: title });
}

/** ① 서비스에서 메뉴 "커트"를 누른다. 말풍선에도 [다음]이 있어서 등록 화면의 [다음]은 탭 안에서 찾는다 */
async function chooseMenu(page: Page) {
  await page
    .locator('[data-slot=card]')
    .filter({ hasText: '① 어떤 서비스를 올릴까요?' })
    .getByRole('button', { name: new RegExp(MENU) })
    .click();
  await expect(
    page
      .getByRole('tabpanel', { name: /^한 시술 매물/ })
      .getByRole('button', { name: '다음', exact: true }),
  ).toBeEnabled();
}

/** 이 브라우저에 남은 튜토리얼 기록(없으면 null) */
async function memoryOf(page: Page, key: string): Promise<unknown> {
  const raw = await page.evaluate((storageKey) => localStorage.getItem(storageKey), key);
  return raw === null ? null : JSON.parse(raw);
}

/** 원장님 A 샵에서 시작이 지났는데 방문·노쇼를 처리하지 않은 예약(시드 하나). 이 예약 상세에 [방문 완료]가 있다 */
async function needsVisitReservation(): Promise<{ shopId: string; reservationId: string }> {
  return withDb(async (sql) => {
    const rows = await sql<{ shopId: string; reservationId: string }[]>`
      select s.shop_id as "shopId", r.id as "reservationId"
      from reservations r
      join slots s on s.id = r.slot_id
      where s.shop_id = (${ownerShopId(sql, 'owner-a@seed.test')})
        and r.status = 'confirmed' and r.visit_result is null and s.start_at < now()`;
    expect(rows, '시드의 시작이 지난 처리 전 예약').toHaveLength(1);
    return rows[0];
  });
}

async function shopIdOf(): Promise<string> {
  return withDb(async (sql) => {
    const [row] = await sql<{ id: string }[]>`${ownerShopId(sql, OWNER_EMAIL)}`;
    expect(row, '시드 원장님 L의 샵').toBeDefined();
    return row.id;
  });
}
