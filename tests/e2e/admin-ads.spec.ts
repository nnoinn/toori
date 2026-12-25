import { expect, type Locator, type Page, test } from '@playwright/test';
import sharp from 'sharp';

import { signInAs, withDb } from './support/seed';

// 운영자 광고 화면(A-110 ②, #1078): 자리마다 나뉜 표의 열이 맞는지(AD-12), [링크 확인]과 [그림 고르기](AD-14),
// 보이는 영역 고르기(AD-15). 저장 규칙은 src/server/ads의 테스트가 본다. 시드 광고는 읽고 열기만 하고,
// 저장해 보는 광고는 꺼 둔 채로 새로 만들어 끝나면 지운다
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

const CROP_AD_TITLE = 'E2E 영역 고르기';

/** 왼쪽 절반은 빨강, 오른쪽 절반은 파랑인 2400×1200 그림. 압축하지 않아서 5MB가 넘는다 */
async function twoColorImage(): Promise<Buffer> {
  const half = (background: string) =>
    sharp({ create: { width: 1200, height: 1200, channels: 3, background } })
      .png()
      .toBuffer();
  return sharp({ create: { width: 2400, height: 1200, channels: 3, background: '#ffffff' } })
    .composite([
      { input: await half('#ff0000'), left: 0, top: 0 },
      { input: await half('#0000ff'), left: 1200, top: 0 },
    ])
    .png({ compressionLevel: 0 })
    .toBuffer();
}

/** 창에 보이는 틀이 그림의 어디인지(퍼센트, 반올림) */
async function selectedArea(cropper: Locator) {
  const image = (await cropper.getByAltText('고르는 그림 전체').boundingBox())!;
  const area = (await cropper.getByLabel(/^보이는 영역/).boundingBox())!;
  return {
    x: Math.round(((area.x - image.x) / image.width) * 100),
    y: Math.round(((area.y - image.y) / image.height) * 100),
    width: Math.round((area.width / image.width) * 100),
    height: Math.round((area.height / image.height) * 100),
  };
}

const readCropAd = () =>
  withDb(
    (sql) => sql<
      {
        placement: string;
        imagePath: string;
        sourcePath: string;
        crop: { x: number; y: number; width: number; height: number };
      }[]
    >`
      select placement, image_path as "imagePath", image_source_path as "sourcePath", image_crop as crop
      from ads where title = ${CROP_AD_TITLE}`,
  );

/** 저장해 본 광고를 지운다. 운영자 처리 기록은 지울 수 없는 표라 남는다 */
const removeCropAd = () => withDb((sql) => sql`delete from ads where title = ${CROP_AD_TITLE}`);

test.describe('보이는 영역 고르기', () => {
  test.beforeEach(removeCropAd);
  test.afterEach(removeCropAd);

  test('고른 영역만 자리의 크기로 저장되고, 나중에 원래 그림에서 다시 고르며, 비율이 다른 자리로 바꾸면 다시 골라야 저장된다', async ({
    page,
    context,
    baseURL,
  }) => {
    await signInAs(context, 'admin-a', baseURL!);
    await page.goto(ADS);
    const main = page.getByRole('main');
    const cropper = page.getByRole('dialog', { name: '보이는 영역 고르기' });
    const done = cropper.getByRole('button', { name: '이 영역으로 정하기' });
    const buffer = await twoColorImage();
    expect(buffer.length, '5MB보다 큰 파일').toBeGreaterThan(5_000_000);

    // 1. 그림을 고르면 창이 열린다. 정사각형 틀을 오른쪽 끝까지 끌면 파란 절반만 남는다
    await main.getByRole('button', { name: '새 광고' }).click();
    const form = page.getByRole('dialog', { name: '새 광고' });
    await expect(form.getByRole('button', { name: '저장' })).toBeDisabled();
    await form.getByLabel('자리').selectOption('list_card');
    const chooser = page.waitForEvent('filechooser');
    await form.getByRole('button', { name: '그림 고르기' }).click();
    await (await chooser).setFiles({ name: 'ad.png', mimeType: 'image/png', buffer });
    await expect.poll(() => selectedArea(cropper)).toEqual({ x: 25, y: 0, width: 50, height: 100 });
    const area = (await cropper.getByLabel(/^보이는 영역/).boundingBox())!;
    await page.mouse.move(area.x + area.width / 2, area.y + area.height / 2);
    await page.mouse.down();
    await page.mouse.move(area.x + area.width * 3, area.y + area.height / 2, { steps: 5 });
    await page.mouse.up();
    await expect.poll(() => selectedArea(cropper)).toMatchObject({ x: 50, width: 50 });
    await done.click();

    // 2. 꺼 둔 채로 저장한다. 저장된 그림은 600×600이고 모두 파랑, 원래 그림은 잘리지 않은 채로 남는다
    const picked = form.getByAltText('고른 광고 그림');
    await expect(picked).toBeVisible();
    await form.getByLabel('제목 (그림 대체 글)').fill(CROP_AD_TITLE);
    await form.getByRole('textbox', { name: '연결 링크 (https)' }).fill('https://example.com');
    await form.getByLabel('저장하면 바로 켜기').click();
    await form.getByRole('button', { name: '저장' }).click();
    await expect(form).toBeHidden();
    const [saved] = await readCropAd();
    expect(saved.placement).toBe('list_card');
    expect(saved.sourcePath).not.toBe(saved.imagePath);
    expect(saved.crop.x).toBeCloseTo(50, 1);
    expect(saved.crop.width).toBeCloseTo(50, 1);

    await main
      .getByRole('row')
      .filter({ hasText: CROP_AD_TITLE })
      .getByRole('button', { name: '고치기' })
      .click();
    const edit = page.getByRole('dialog', { name: '광고 고치기' });
    const shownUrl = (await edit.getByAltText('고른 광고 그림').getAttribute('src'))!;
    expect(shownUrl).toContain(saved.imagePath);
    const download = async (url: string) => sharp(await (await page.request.get(url)).body());
    const shown = await download(shownUrl);
    expect(await shown.metadata()).toMatchObject({ width: 600, height: 600, format: 'jpeg' });
    const [red, , blue] = (await shown.stats()).channels;
    expect(red.max, '빨강이 남지 않는다').toBeLessThan(80);
    expect(blue.min, '모두 파랑').toBeGreaterThan(200);
    const source = await download(shownUrl.replace(saved.imagePath, saved.sourcePath));
    expect(await source.metadata()).toMatchObject({ width: 2400, height: 1200, format: 'jpeg' });

    // 3. [편집]은 잘린 그림이 아니라 원래 그림에서, 앞에 고른 곳부터 시작한다
    await edit.getByRole('button', { name: '편집' }).click();
    await expect.poll(() => selectedArea(cropper)).toEqual({ x: 50, y: 0, width: 50, height: 100 });
    await cropper.getByRole('button', { name: '취소' }).click();
    await expect(edit.getByRole('button', { name: '저장' })).toBeEnabled();

    // 4. 3:1 자리로 바꾸면 창이 다시 열리고, 고르지 않으면 저장할 수 없다
    await edit.getByLabel('자리').selectOption('home_banner');
    await expect.poll(() => selectedArea(cropper)).toEqual({ x: 0, y: 17, width: 100, height: 67 });
    await cropper.getByRole('button', { name: '취소' }).click();
    await expect(edit.getByText('보이는 영역을 다시 골라 주세요')).toBeVisible();
    await expect(edit.getByRole('button', { name: '저장' })).toBeDisabled();
    await edit.getByRole('button', { name: '편집' }).click();
    await done.click();
    await edit.getByRole('button', { name: '저장' }).click();
    await expect(edit).toBeHidden();
    const [moved] = await readCropAd();
    expect(moved).toEqual({
      placement: 'home_banner',
      imagePath: expect.not.stringMatching(saved.imagePath),
      sourcePath: saved.sourcePath,
      crop: { x: 0, y: 16.6667, width: 100, height: 66.6667 },
    });
  });
});
