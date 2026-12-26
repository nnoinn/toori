import { expect, type Locator, test } from './support/zz-dialog-measure';

import { ownerShopId, withDb } from './support/seed';

// 디자이너 프로필(C-312, DESIGNER-10) 손님 화면: 샵 프로필의 '디자이너' 칸과 프로필 창.
// 시드 샵에는 디자이너가 없어서, 다른 E2E가 쓰지 않는 상록구 시드 샵 K(샘플 헤어 월피)에 보이는 디자이너 둘과
// 숨긴 디자이너 하나를 넣고 본다. E2E의 로컬 Supabase는 Storage를 꺼 두어서 사진은 넣지 않는다(기본 그림).
// 넣은 디자이너는 끝나면 지운다(다른 표가 가리키지 않는 디자이너다)
const OWNER_EMAIL = 'owner-k@seed.test';
const SHOP_NAME = '샘플 헤어 월피';
// 테스트가 넣는 디자이너 이름 앞머리. 끝나면 이것으로 찾아 지운다
const PREFIX = 'E2E ';
const SEA = 'E2E 세아';
const EDEN = 'E2E 이든';
const HIDDEN = 'E2E 도윤';
const SEA_INTRO = '레이어드 컷을 주로 해요.\n평일 오전이 여유 있어요.';

// 실패해서 다시 돌 때(GitHub 검사는 한 번 더 돈다) 같은 이름이 남아 겹치지 않게 지운다
test.afterEach(async () => {
  await withDb(async (sql) => {
    await sql`delete from designers where shop_id = (${ownerShopId(sql, OWNER_EMAIL)}) and name like ${`${PREFIX}%`}`;
  });
});

test('샵 프로필 디자이너 칸은 보이는 디자이너를 원장님이 정한 순서로 보여 주고, 누르면 프로필 창이 열린다. 디자이너가 없는 샵은 칸이 없다', async ({
  page,
}) => {
  const shopId = await readShopId();
  // 원장님이 정한 순서(sort_order)를 넣는 차례와 다르게 둔다. 숨긴 디자이너는 순서가 앞이어도 보이지 않는다
  await withDb(
    (sql) => sql`
      insert into designers (shop_id, name, title, intro, sort_order, hidden_at) values
        (${shopId}, ${EDEN}, null, null, 2, null),
        (${shopId}, ${SEA}, '실장', ${SEA_INTRO}, 0, null),
        (${shopId}, ${HIDDEN}, '디자이너', '그만둔 디자이너', 1, now())`,
  );

  await page.goto(`/shops/${shopId}`);
  await expect(page.getByRole('heading', { level: 1 })).toContainText(SHOP_NAME);
  // 탭 줄: 지금 매물 다음에 디자이너
  await expect(page.getByRole('navigation', { name: '매물 정보' }).getByRole('link')).toHaveText([
    '지금 매물',
    '디자이너',
    '메뉴',
    '샵 정보',
    '위치',
  ]);

  // 디자이너 칸: 세아(0) → 이든(2), 숨긴 도윤은 없다. 직급은 이름 아래 작게
  const section = page.getByRole('region', { name: '디자이너' });
  const people = section.getByRole('button');
  await expect(people).toHaveCount(2);
  await expect(people.nth(0)).toHaveText(`${SEA}실장`);
  await expect(people.nth(1)).toHaveText(EDEN);
  await expect(section).not.toContainText(HIDDEN);

  // 누르면 프로필 창(PC는 가운데 창, 폰은 아래에서 올라오는 창): 창 제목이 이름, 직급, 소개는 창 설명
  const profile = page.getByRole('dialog', { name: SEA });
  await openProfile(people.nth(0), profile);
  await expect(profile).toContainText('실장');
  await expect(profile).toHaveAccessibleDescription(
    /^레이어드 컷을 주로 해요\.\s*평일 오전이 여유 있어요\.$/,
  );
  await profile.getByRole('button', { name: '닫기' }).click();
  await expect(profile).toBeHidden();

  // 직급·소개가 없는 디자이너는 이름만(창 설명이 없다)
  const plain = page.getByRole('dialog', { name: EDEN });
  await openProfile(people.nth(1), plain);
  await expect(plain).toHaveAccessibleDescription('');
  await expect(plain).not.toContainText('실장');
  await page.keyboard.press('Escape');
  await expect(plain).toBeHidden();

  // 디자이너가 없는 샵(모두 지우면)은 칸과 탭이 없다
  await withDb(
    (sql) => sql`delete from designers where shop_id = ${shopId} and name like ${`${PREFIX}%`}`,
  );
  await page.reload();
  await expect(page.getByRole('heading', { level: 1 })).toContainText(SHOP_NAME);
  await expect(page.getByRole('region', { name: '지금 매물' })).toBeVisible();
  await expect(page.getByRole('region', { name: '디자이너' })).toHaveCount(0);
  await expect(
    page.getByRole('navigation', { name: '매물 정보' }).getByRole('link', { name: '디자이너' }),
  ).toHaveCount(0);
});

// 화면이 막 열려 버튼이 아직 동작하기 전에 누르면 클릭이 사라질 때가 있다(guide.spec.ts와 같은 문제).
// 그래서 창이 뜰 때까지 다시 누른다. 창이 이미 떠 있으면 누르지 않는다
async function openProfile(trigger: Locator, dialog: Locator) {
  await expect(async () => {
    if (!(await dialog.isVisible())) await trigger.click({ timeout: 2_000 });
    await expect(dialog).toBeVisible({ timeout: 2_000 });
  }).toPass({ timeout: 15_000 });
}

async function readShopId(): Promise<string> {
  return withDb(async (sql) => {
    const [row] = await sql<{ id: string }[]>`${ownerShopId(sql, OWNER_EMAIL)}`;
    expect(row, '시드 원장님 K의 샵').toBeDefined();
    return row.id;
  });
}

test('디자이너 사진 파일이 지워졌으면 깨진 그림 대신 사진이 없을 때의 그림을 보여 준다(manual-check 19번, #1012)', async ({
  page,
}) => {
  const shopId = await readShopId();
  // E2E의 Storage는 꺼져 있어서 어떤 사진 경로든 열리지 않는다. 원장님이 사진을 바꾸거나 디자이너를 숨겨
  // 예전 사진 파일이 지워졌는데(DESIGNER-02) 상세를 열어 두었거나 뒤로 가기로 돌아온 손님과 같다
  await withDb(
    (sql) => sql`
      insert into designers (shop_id, name, title, intro, sort_order, hidden_at, photo_path)
      values (${shopId}, ${SEA}, null, null, 0, null, ${'designers/e2e-missing.jpg'})`,
  );

  await page.goto(`/shops/${shopId}`);
  const person = page.getByRole('region', { name: '디자이너' }).getByRole('button', { name: SEA });
  await expect(person).toBeVisible();
  // 사진 자리에 안 열린 사진(깨진 그림)이 남지 않고 사람 그림이 보인다
  await expect(person.locator('img')).toHaveCount(0);
  await expect(person.locator('svg.lucide-user-round')).toBeVisible();

  // 프로필 창의 큰 사진도 같다("세아 사진" 같은 대체 글자가 겹쳐 보이지 않는다)
  const profile = page.getByRole('dialog', { name: SEA });
  await openProfile(person, profile);
  await expect(profile.locator('img')).toHaveCount(0);
  await expect(profile.locator('svg.lucide-user-round')).toBeVisible();
});
