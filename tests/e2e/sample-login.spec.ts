import { expect, test } from './support/zz-dialog-measure';

// 샘플 계정으로 로그인(/dev/login, 개발용, 12/22). 간편 로그인 화면은 로봇이 누르지 않지만(AUTH-07) 이 화면은 우리 서버가
// 바로 로그인시켜서 끝까지 눌러 본다. E2E는 로컬 Supabase를 쓰는 빌드라 열려 있고, 운영 주소에서 닫히는 것은 sample-login.test.ts가 본다.
// 디자이너가 볼 원장님 화면은 아직 만드는 중(3-C)이라, 디자이너는 그 계정으로 로그인됐는지만 본다

test('로그인 화면의 링크로 들어가 원장님 샘플 계정을 고르면 보려던 원장님 화면이 열린다', async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, '원장님 화면의 폰 배치는 사이클 5단계에서 만들어서, 그 전까지 PC에서만 본다');
  await page.goto('/login?mode=owner&next=%2Fowner%2Fschedule');
  await page.getByRole('link', { name: '샘플 계정으로 로그인' }).click();
  await page.getByRole('button', { name: '샘플 헤어 본오(owner-m)로 로그인' }).click();
  await expect(page).toHaveURL('/owner/schedule');
  await expect(page.getByRole('heading', { level: 1, name: '예약 현황' })).toBeVisible();
});

test('디자이너로 로그인했다가 고객으로 바꾸면 앞 계정에서 나오지 않아도 바로 그 고객으로 들어간다', async ({
  page,
}) => {
  const account = (key: string) => page.getByRole('listitem').filter({ hasText: key });
  await page.goto('/dev/login');
  await expect(account('designer-jisu')).toContainText('샘플 헤어 본오 · 디자이너 · 지수');
  await expect(page.getByText('로그인 중')).toHaveCount(0);
  await account('designer-jisu').getByRole('button').click();
  await expect(page).toHaveURL('/owner');

  await page.goto('/dev/login');
  await expect(account('designer-jisu')).toContainText('로그인 중');
  await account('customer-a').getByRole('button').click();
  await expect(page).toHaveURL('/home');

  await page.goto('/dev/login');
  await expect(account('customer-a')).toContainText('로그인 중');
  await expect(page.getByText('로그인 중')).toHaveCount(1);
});
