import { expect, test } from '@playwright/test';

import { signInAs } from './support/seed';
import { isServerCall } from './support/server-calls';

// 공지를 올리다 연결이 끊긴 뒤 같은 글을 다시 올리면 같은 번호로 부른다(OPS-39). 서버는 같은 번호를 한 번만 저장한다
// (src/server/notices/store.db.test.ts). 저장 요청은 서버에 닿기 전에 모두 끊어서 공지가 생기지 않는다

// 운영자 화면은 PC만 만든다(11/26 nnoinn, #592 3차 폰 크기 실행에서 건너뛴다)
test.skip(({ isMobile }) => isMobile, '운영자 화면은 PC만 만든다');

const LOST = '결과를 받지 못했어요. 이미 처리됐을 수 있으니 확인한 뒤 다시 시도해 주세요.';

test('공지를 올리다 연결이 끊기면 적은 글이 남고, 그대로 다시 올리면 같은 번호, 글을 바꾸면 새 번호다', async ({
  page,
  context,
  baseURL,
}) => {
  await signInAs(context, 'admin-a', baseURL!);
  await page.goto('/admin/notices');

  // 서버에 보내려던 공지 번호. 화면을 열 때 종 아이콘이 저절로 부르는 것도 같은 주소라, 번호가 든 요청만 끊고 센다
  const sentIds: string[] = [];
  await page.route(
    (url) => url.pathname === '/admin/notices',
    async (route) => {
      const request = route.request();
      const sentId = /"noticeId":"([0-9a-f-]{36})"/.exec(request.postData() ?? '')?.[1];
      if (!isServerCall(request) || !sentId) return route.fallback();
      sentIds.push(sentId);
      await route.abort();
    },
  );

  const dialog = page.getByRole('dialog', { name: '새 공지' });
  const post = async (count: number) => {
    await dialog.getByRole('button', { name: '올리기' }).click();
    await expect.poll(() => sentIds.length).toBe(count);
    await expect(dialog.getByRole('alert')).toHaveText(LOST);
  };
  await page.getByRole('button', { name: '새 공지' }).click();
  await dialog.getByLabel('제목').fill('새벽 점검 안내');
  await dialog.getByLabel('본문').fill('새벽에 잠깐 점검해요');
  await post(1);
  await expect(dialog.getByLabel('제목')).toHaveValue('새벽 점검 안내');

  // 창을 닫았다가 다시 열어도 적은 글과 번호가 그대로다
  await dialog.getByRole('button', { name: '취소' }).click();
  await expect(dialog).toBeHidden();
  await page.getByRole('button', { name: '새 공지' }).click();
  await expect(dialog.getByLabel('제목')).toHaveValue('새벽 점검 안내');
  await post(2);

  await dialog.getByLabel('본문').fill('새벽 두 시에 점검해요');
  await post(3);

  const [first, again, changed] = sentIds;
  expect(again).toBe(first);
  expect(changed).not.toBe(first);
});
