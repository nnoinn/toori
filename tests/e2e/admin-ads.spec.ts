import { expect, type Page, test } from './support/zz-dialog-measure';

import { signInAs, withDb } from './support/seed';

// 운영자 광고 화면(A-110 ②, #1078): 자리마다 나뉜 표의 열이 맞는지(AD-12), [링크 확인]과 [그림 고르기](AD-14).
// 저장 규칙은 src/server/ads의 테스트가 본다. 시드 광고를 읽고 열기만 하고 바꾸지 않는다
const ADS = '/admin/ads';

// 운영자 화면은 PC만 만든다(11/26 nnoinn, #592 3차 폰 크기 실행에서 건너뛴다)
test.skip(({ isMobile }) => isMobile, '운영자 화면은 PC만 만든다');

/** 표마다 제목 칸이 시작하는 자리(px, 반올림) */
async function columnStarts(page: Page): Promise<number[][]> {
  return page
    .getByRole('main')
    .getByRole('table')
    .evaluateAll((tables) =>
      tables.map((table) =>
        Array.from(table.querySelectorAll('th')).map((cell) =>
          Math.round(cell.getBoundingClientRect().left),
        ),
      ),
    );
}

test('자리마다 나뉜 표의 열이 그림 크기와 글 길이가 달라도 같은 자리에서 시작한다', async ({
  page,
  context,
  baseURL,
}) => {
  await signInAs(context, 'admin-a', baseURL!);
  await page.goto(ADS);
  const main = page.getByRole('main');
  // 시드 광고: 고객 홈 배너(3:1)와 목록 사이 카드(정사각형)
  for (const placement of ['고객 홈 배너', '고객 목록 사이 카드']) {
    await expect(main.getByRole('heading', { name: placement })).toBeVisible();
  }
  const [first, ...others] = await columnStarts(page);
  expect(first).toHaveLength(8);
  expect(others.length, '견줄 표').toBeGreaterThanOrEqual(1);
  for (const starts of others) expect(starts).toEqual(first);
});

test('[링크 확인]은 저장할 수 있는 https 주소일 때만 눌리고, 누른 수를 세지 않고 적은 주소를 새 창으로 연다', async ({
  page,
  context,
  baseURL,
}) => {
  const [ad] = await withDb(
    (sql) => sql<{ title: string; linkUrl: string }[]>`
      select title, link_url as "linkUrl" from ads where placement = 'list_card' order by sort_order, created_at limit 1`,
  );
  expect(ad, '시드 목록 사이 카드 광고').toBeDefined();

  await signInAs(context, 'admin-a', baseURL!);
  await page.goto(ADS);
  const main = page.getByRole('main');
  await main.getByRole('button', { name: '새 광고' }).click();
  const dialog = page.getByRole('dialog', { name: '새 광고' });
  const link = dialog.getByRole('textbox', { name: '연결 링크 (https)' });
  const open = dialog.getByRole('link', { name: '링크 확인' });
  const closed = dialog.getByRole('button', { name: '링크 확인' });

  // 그림은 버튼으로 고른다. 누르면 파일 고르는 창이 열린다
  const chooser = page.waitForEvent('filechooser');
  await dialog.getByRole('button', { name: '그림 고르기' }).click();
  await chooser;

  await expect(closed).toBeDisabled();
  await link.fill('http://example.com');
  await expect(closed).toBeDisabled();
  await link.fill(' https://example.com/event?x=1 ');
  await expect(closed).toHaveCount(0);
  await expect(open).toHaveAttribute('href', 'https://example.com/event?x=1');
  await expect(open).toHaveAttribute('target', '_blank');
  await expect(open).toHaveAttribute('rel', 'noopener noreferrer');
  await dialog.getByRole('button', { name: '닫기' }).last().click();
  await expect(dialog).toBeHidden();

  // 고칠 때는 저장한 주소로 바로 열어 볼 수 있고, 그림은 [그림 바꾸기]다
  await main
    .getByRole('row')
    .filter({ hasText: ad.title })
    .getByRole('button', { name: '고치기' })
    .click();
  const edit = page.getByRole('dialog', { name: '광고 고치기' });
  await expect(edit.getByRole('link', { name: '링크 확인' })).toHaveAttribute('href', ad.linkUrl);
  await expect(edit.getByRole('button', { name: '그림 바꾸기' })).toBeVisible();
});
