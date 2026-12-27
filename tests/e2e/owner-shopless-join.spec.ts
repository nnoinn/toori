import { expect, test } from '@playwright/test';

import { signInAs, withDb } from './support/seed';

// 샵이 없는 원장님 쪽 계정의 [내 샵 입점 신청하기] (S-415, MEMBER-13 화면, 저장은 #1017).
// - 샵이 없는 화면(/owner/start)의 버튼 → 가입 화면: 제목 '내 샵 입점 신청', 지금 이름·번호가 채워져 있고 나머지는 빈칸
// - 되살리기 화면은 샵이 없는 화면으로, 이미 샵이 있는 원장님은 가입 화면을 열어도 원장님 화면으로 보낸다
// 신청을 끝까지 하는 것은 보지 않는다. E2E는 Storage가 꺼져 있어 사업자등록증을 올릴 수 없다.
// 저장과 그 뒤는 src/server/auth/owner-join-flow.db.test.ts가 본다.
// 샵이 없는 계정은 시드 고객 C의 로그인에 원장님 쪽 계정만 잠깐 만들어 쓴다(샵 연결은 만들지 않는다)
const MEMBER = 'customer-c';
const MEMBER_EMAIL = 'customer-c@seed.test';
// 지울 때 이 이름의 원장님 쪽 계정만 지운다(시드 데이터를 건드리지 않게)
const NAME = 'E2E 신청 하늘';

test.skip(
  ({ isMobile }) => isMobile,
  '원장님 화면의 폰 배치는 사이클 5단계에서 만들어서, 그 전까지 PC에서만 본다',
);

async function cleanUp() {
  await withDb(
    (sql) => sql`
      delete from owners
      where name = ${NAME} and user_id = (select id from auth.users where email = ${MEMBER_EMAIL})`,
  );
}

test.beforeEach(cleanUp);
test.afterEach(cleanUp);

test('샵이 없는 계정이 [내 샵 입점 신청하기]를 누르면 이름·번호가 채워진 가입 화면이 열리고, 빈칸은 사업자 정보부터 묻는다', async ({
  page,
  context,
  baseURL,
}) => {
  await withDb(
    (sql) => sql`
      insert into owners (user_id, name, phone)
      values ((select id from auth.users where email = ${MEMBER_EMAIL}), ${NAME}, '01000000000')`,
  );
  await signInAs(context, MEMBER, baseURL!, { mode: 'owner' });

  // 1. 원장님 쪽을 열면 샵이 없는 화면. 초대 링크 안내와 입점 신청 버튼이 같이 있다
  await page.goto('/owner');
  await expect(page).toHaveURL(/\/owner\/start$/);
  await expect(page.getByText('초대 링크가 있으면 링크를 열어 주세요.')).toBeVisible();
  await page.getByRole('link', { name: '내 샵 입점 신청하기' }).click();

  // 2. 가입 화면: 지금 이름·번호가 채워져 있고 고칠 수 있다. 나머지는 비어 있다
  await expect(page).toHaveURL(/\/owner\/join$/);
  await expect(page.getByRole('heading', { name: '내 샵 입점 신청' })).toBeVisible();
  const name = page.getByLabel('이름', { exact: true });
  const phone = page.getByLabel('휴대폰 번호', { exact: true });
  const shopName = page.getByLabel('샵 이름', { exact: true });
  await expect(name).toHaveValue(NAME);
  await expect(phone).toHaveValue('010-0000-0000');
  await expect(name).toBeEditable();
  await expect(phone).toBeEditable();
  await expect(shopName).toHaveValue('');

  // 3. 그대로 신청하면 빈칸만 묻고, 이름·번호는 묻지 않는다
  await expect(async () => {
    await page.getByRole('button', { name: '입점 신청하기' }).click({ timeout: 2_000 });
    await expect(shopName).toHaveAttribute('aria-invalid', 'true', { timeout: 2_000 });
  }).toPass({ timeout: 15_000 });
  await expect(name).not.toHaveAttribute('aria-invalid', 'true');
  await expect(phone).not.toHaveAttribute('aria-invalid', 'true');

  // 3-1. 연결이 끊긴 채 등록증을 고르면 그 칸에 안내하고, 올리는 중에서 멈추지 않는다(ERR-05)
  await context.setOffline(true);
  await page.locator('input[type=file]').setInputFiles({
    name: 'e2e.pdf',
    mimeType: 'application/pdf',
    buffer: Buffer.from('%PDF-1.4'),
  });
  await expect(
    page.getByText('결과를 받지 못했어요. 연결을 확인하고 다시 눌러 주세요'),
  ).toBeVisible();
  // 버튼의 화면 읽기용 이름은 옆 제목(사업자등록증)이라 버튼 글자로 찾는다
  await expect(page.getByRole('button').filter({ hasText: '파일 올리기' })).toBeEnabled();
  await expect(name).toHaveValue(NAME);
  await context.setOffline(false);

  // 4. [←]는 샵이 없는 화면으로 돌아가고, 되살리기 화면을 열어도 샵이 없는 화면으로 온다(되살릴 계정이 없다)
  await page.getByRole('button', { name: '뒤로' }).click();
  await expect(page).toHaveURL(/\/owner\/start$/);
  await page.goto('/owner/restore');
  await expect(page).toHaveURL(/\/owner\/start$/);
});

test('이미 샵이 있는 원장님이 가입 화면을 열면 원장님 화면으로 간다', async ({
  page,
  context,
  baseURL,
}) => {
  await signInAs(context, 'owner-l', baseURL!);
  await page.goto('/owner/join');
  await expect(page).toHaveURL(/\/owner$/);
});
