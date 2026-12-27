import { randomUUID } from 'node:crypto';

import { expect, type Locator, type Page, test } from '@playwright/test';
import sharp from 'sharp';

import { signInAs, withDb } from './support/seed';

// 운영자 광고 화면(A-110 ②, #1078): 자리마다 나뉜 표의 열이 맞는지(AD-12), [링크 확인]과 [그림 고르기](AD-14),
// 보이는 영역 고르기(AD-15). E2E의 로컬 Supabase는 Storage를 꺼 두어서(supabase/config.toml) 그림을 실제로 올리지는
// 못한다. 새 그림은 다시 그린 결과까지 보고, 저장된 광고는 DB에 바로 넣고 그림 요청에 만든 그림을 돌려준다.
// 저장 규칙은 src/server/ads의 테스트가 본다. 시드 광고는 읽고 열기만 하고, 넣은 광고는 꺼 둔 채로 쓰고 끝나면 지운다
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

/** 창에 보이는 광고 그림을 읽는다(다시 그린 그림은 이 화면 안에만 있어서 화면에서 읽는다) */
async function shownImage(form: Locator) {
  const bytes = await form.getByAltText('고른 광고 그림').evaluate(async (image) => {
    const response = await fetch((image as HTMLImageElement).src);
    return Array.from(new Uint8Array(await response.arrayBuffer()));
  });
  return sharp(Buffer.from(bytes));
}

/** 저장된 광고. 정사각형 자리에 원래 그림(2400×1200)의 오른쪽 절반을 골라 두었다 */
const CROP_AD = {
  imagePath: `ads/${randomUUID()}.jpg`,
  sourcePath: `ads/${randomUUID()}.jpg`,
  crop: { x: 50, y: 0, width: 50, height: 100 },
};

const addCropAd = () =>
  withDb(
    (sql) => sql`
      insert into ads (audience, placement, title, link_url, starts_at, ends_at, enabled, created_by,
        image_path, image_source_path, image_crop)
      select 'customer', 'list_card', ${CROP_AD_TITLE}, 'https://example.com/before', now(),
        now() + interval '1 day', false, created_by, ${CROP_AD.imagePath}, ${CROP_AD.sourcePath},
        ${sql.json(CROP_AD.crop)}
      from ads limit 1`,
  );

const readCropAd = () =>
  withDb(
    (sql) => sql`
      select placement, link_url as "linkUrl", image_path as "imagePath",
        image_source_path as "sourcePath", image_crop as crop
      from ads where title = ${CROP_AD_TITLE}`,
  );

/** 넣은 광고를 지운다. 운영자 처리 기록은 지울 수 없는 표라 남는다 */
const removeCropAd = () => withDb((sql) => sql`delete from ads where title = ${CROP_AD_TITLE}`);

test.describe('보이는 영역 고르기', () => {
  test('그림을 고르면 창이 열리고, 고른 영역만 자리의 크기로 다시 그린다', async ({
    page,
    context,
    baseURL,
  }) => {
    await signInAs(context, 'admin-a', baseURL!);
    await page.goto(ADS);
    const cropper = page.getByRole('dialog', { name: '보이는 영역 고르기' });
    const buffer = await twoColorImage();
    expect(buffer.length, '5MB보다 큰 파일').toBeGreaterThan(5_000_000);

    await page.getByRole('main').getByRole('button', { name: '새 광고' }).click();
    const form = page.getByRole('dialog', { name: '새 광고' });
    await expect(form.getByRole('button', { name: '저장' })).toBeDisabled();
    await form.getByLabel('자리').selectOption('list_card');
    const chooser = page.waitForEvent('filechooser');
    await form.getByRole('button', { name: '그림 고르기' }).click();
    await (await chooser).setFiles({ name: 'ad.png', mimeType: 'image/png', buffer });

    // 처음에는 가운데의 가장 큰 정사각형이다. 오른쪽 끝까지 끌면 파란 절반만 남는다
    await expect.poll(() => selectedArea(cropper)).toEqual({ x: 25, y: 0, width: 50, height: 100 });
    const area = (await cropper.getByLabel(/^보이는 영역/).boundingBox())!;
    await page.mouse.move(area.x + area.width / 2, area.y + area.height / 2);
    await page.mouse.down();
    await page.mouse.move(area.x + area.width * 3, area.y + area.height / 2, { steps: 5 });
    await page.mouse.up();
    await expect.poll(() => selectedArea(cropper)).toMatchObject({ x: 50, width: 50 });
    await cropper.getByRole('button', { name: '이 영역으로 정하기' }).click();

    await expect(form.getByRole('button', { name: '저장' })).toBeEnabled();
    const shown = await shownImage(form);
    expect(await shown.metadata()).toMatchObject({ width: 600, height: 600, format: 'jpeg' });
    const [red, , blue] = (await shown.stats()).channels;
    expect(red.max, '빨강이 남지 않는다').toBeLessThan(80);
    expect(blue.min, '모두 파랑').toBeGreaterThan(200);
  });

  test.describe('저장한 광고', () => {
    test.beforeEach(removeCropAd);
    test.afterEach(removeCropAd);

    test('저장한 광고는 원래 그림에서 앞에 고른 영역부터 다시 고르고, 비율이 다른 자리로 바꾸면 다시 골라야 저장된다', async ({
      page,
      context,
      baseURL,
    }) => {
      await addCropAd();
      const source = await sharp(await twoColorImage())
        .jpeg()
        .toBuffer();
      const shown = await sharp({
        create: { width: 600, height: 600, channels: 3, background: '#0000ff' },
      })
        .jpeg()
        .toBuffer();
      for (const [path, body] of [
        [CROP_AD.imagePath, shown],
        [CROP_AD.sourcePath, source],
      ] as const) {
        await page.route(`**/storage/v1/object/public/ad-images/${path}`, (route) =>
          route.fulfill({
            body,
            contentType: 'image/jpeg',
            headers: { 'access-control-allow-origin': '*' },
          }),
        );
      }
      await signInAs(context, 'admin-a', baseURL!);
      await page.goto(ADS);
      const cropper = page.getByRole('dialog', { name: '보이는 영역 고르기' });
      const edit = page.getByRole('dialog', { name: '광고 고치기' });
      const save = edit.getByRole('button', { name: '저장' });
      const openEdit = () =>
        page
          .getByRole('main')
          .getByRole('row')
          .filter({ hasText: CROP_AD_TITLE })
          .getByRole('button', { name: '고치기' })
          .click();

      // 1. [편집]은 잘린 그림이 아니라 원래 그림에서, 앞에 고른 곳부터 시작한다
      await openEdit();
      await edit.getByRole('button', { name: '편집' }).click();
      await expect.poll(() => selectedArea(cropper)).toEqual(CROP_AD.crop);
      await cropper.getByRole('button', { name: '취소' }).click();

      // 2. 그림을 그대로 두고 주소만 고쳐 저장하면 원래 그림과 고른 영역이 그대로 남는다
      await edit
        .getByRole('textbox', { name: '연결 링크 (https)' })
        .fill('https://example.com/after');
      await save.click();
      await expect(edit).toBeHidden();
      expect(await readCropAd()).toEqual([
        { placement: 'list_card', linkUrl: 'https://example.com/after', ...CROP_AD },
      ]);

      // 3. 3:1 자리로 바꾸면 창이 다시 열리고, 고르지 않으면 저장할 수 없다. 고르면 배너 크기로 다시 그린다
      await openEdit();
      await edit.getByLabel('자리').selectOption('home_banner');
      await expect
        .poll(() => selectedArea(cropper))
        .toEqual({ x: 0, y: 17, width: 100, height: 67 });
      await cropper.getByRole('button', { name: '취소' }).click();
      await expect(edit.getByText('보이는 영역을 다시 골라 주세요')).toBeVisible();
      await expect(save).toBeDisabled();
      await edit.getByRole('button', { name: '편집' }).click();
      await cropper.getByRole('button', { name: '이 영역으로 정하기' }).click();
      await expect(save).toBeEnabled();
      expect(await (await shownImage(edit)).metadata()).toMatchObject({ width: 1200, height: 400 });
    });
  });
});
