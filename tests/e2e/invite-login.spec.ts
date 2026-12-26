import { expect, test } from './support/zz-dialog-measure';

import { PROVIDER_LABELS } from '@/components/ui/provider-labels';
import { loginPath, ownerInvitePath } from '@/server/auth/paths';

import { signInAs } from './support/seed';

// 초대에서 온 로그인(S-415, MEMBER-02). 초대 받기 화면(정민석 #795)이 아직 없어도 된다.
// 여기서는 로그인 화면이 원장님 쪽으로 열리고, 로그인 뒤 갈 곳이 입점 신청이 아니라 초대 화면인지만 본다.
// 토큰은 아무 값이어도 된다(초대가 맞는지는 초대 화면이 본다)
const INVITE = ownerInvitePath('e2e-invite-token');
const INVITE_HINT = '샵 초대를 받으려면 원장님 쪽으로 로그인해 주세요.';

// 간편 로그인 화면은 로봇이 누르지 않는다(AUTH-07). [카카오 로그인]을 누르면 카카오로 가기 전에 로그인 서버(로컬 Supabase)의
// authorize 주소로 가는데, 그 요청을 가로채서 로그인을 마치고 돌아올 주소(redirect_to)만 본다.
// 돌아온 뒤 초대 화면으로 보내는 것은 로그인 콜백 테스트(src/app/api/auth/callback/route.test.ts)가 본다
test('로그인하지 않고 초대 링크를 열면 원장님이 골라진 로그인 화면이고, 간편 로그인 뒤 돌아올 곳은 초대 화면이다', async ({
  page,
}) => {
  await page.goto(INVITE);
  await expect(page).toHaveURL(/\/login\?/);
  const params = new URL(page.url()).searchParams;
  expect(params.get('mode')).toBe('owner');
  expect(params.get('next')).toBe(INVITE);

  const owner = page.getByRole('radio', { name: '원장님', exact: true });
  await expect(owner).toBeChecked();
  const hint = page.getByText(INVITE_HINT);
  await expect(hint).toBeVisible();
  // 안내는 원장님을 골랐을 때만이다. 고객을 고르면 고객 안내로 바뀌고, 다시 원장님을 고르면 돌아온다
  await page.getByRole('radio', { name: '고객', exact: true }).click();
  await expect(hint).toBeHidden();
  await owner.click();
  await expect(hint).toBeVisible();

  await page.route(/\/auth\/v1\/authorize\?/, (route) =>
    route.fulfill({ contentType: 'text/html', body: '<p>간편 로그인 화면 대신</p>' }),
  );
  const authorize = page.waitForRequest(/\/auth\/v1\/authorize\?/);
  await page.getByRole('button', { name: PROVIDER_LABELS.kakao }).click();
  const sent = new URL((await authorize).url()).searchParams;
  expect(sent.get('provider')).toBe('kakao');
  const back = new URL(sent.get('redirect_to') ?? '');
  expect(back.pathname).toBe('/api/auth/callback');
  expect(back.searchParams.get('mode')).toBe('owner');
  expect(back.searchParams.get('next')).toBe(INVITE);
});

// 고객으로 로그인해 있으면 로그인 화면이 다시 로그인하지 않고 [원장님으로 계속하기]를 보여 준다.
// 시드 고객 C는 원장님 쪽 계정이 없어서, 처음 초대받은 디자이너와 같다. 예전에는 입점 신청(/owner/join)으로 갔다
test('고객으로 로그인한 채 초대에서 온 로그인 화면에서 [원장님으로 계속하기]를 누르면 입점 신청이 아니라 초대 화면으로 간다', async ({
  page,
  context,
  baseURL,
}) => {
  await signInAs(context, 'customer-c', baseURL!);
  await page.goto(loginPath('owner', INVITE));
  await expect(page.getByRole('radio', { name: '원장님', exact: true })).toBeChecked();
  await expect(page.getByText(INVITE_HINT)).toBeVisible();
  await expect(page.getByText('계정으로 로그인돼 있어요')).toBeVisible();

  await page.getByRole('button', { name: '원장님으로 계속하기' }).click();
  await expect(page).toHaveURL(`${baseURL}${INVITE}`);
});
