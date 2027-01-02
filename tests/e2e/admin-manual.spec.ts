import { type Locator, type Page, expect, test } from '@playwright/test';

import {
  CHECK_ALL,
  CHECK_BOX,
  FIRST_ROW,
  LOGO,
  MANUAL_GROUPS,
  type ManualScreen,
  MY_NAME,
  SEND_BUTTON,
} from '@/app/admin/manual/manual';
import { PICTURE_WIDTH, WHOLE_PICTURE_WIDTH } from '@/app/admin/manual/pictures';

import { prepareManualSamples, type ManualIds } from './support/manual-data';
import { signInAs, withDb } from './support/seed';

// 운영자 이용 매뉴얼(A-114, OPS-25)의 사진 찍기. 매뉴얼에 적은 버튼마다 번호를 그려 넣고 manual-screens/에 남긴다.
// 버튼을 찾지 못하면 실패해서, 화면이 바뀌었는데 매뉴얼이 옛 설명으로 남지 않는다.
// main에 머지되면 .github/workflows/e2e.yml이 이 사진을 릴리스에 올리고 매뉴얼이 바로 새 사진을 보여 준다(12/23 nnoinn)

const OUT_DIR = 'manual-screens';
/** 첫 번호 위로 이만큼 더 보여 준다(칸 제목이 같이 보이게) */
const ROOM_ABOVE = 110;
/** 마지막 번호 아래로 이만큼은 보여 준다 */
const ROOM_BELOW = 24;
/** 화면 맨 위까지 이만큼도 안 남으면 맨 위부터 찍는다. 화면 제목이 잘려 보이지 않게 */
const SNAP_TO_TOP = 130;
/** 저장소(Supabase)의 그림. 예시 광고의 그림 파일은 테스트 DB에 없어서 깨져 보이므로 투리 그림으로 대신 보여 준다 */
const STORED_IMAGE = /\/_next\/image\?url=[^&]*storage/;
const SAMPLE_IMAGE = 'public/brand/sns/cover-light-1500x500.png';

let ids: ManualIds;
test.beforeAll(async () => {
  ids = await withDb(prepareManualSamples);
});

/** 상세 화면의 주소. 없으면 그 설명의 [화면 열기] 주소를 연다 */
const PATHS: Record<string, () => string> = {
  'shop-review': () => `/admin/shops/${ids.pendingShop}`,
  'shop-detail-info': () => `/admin/shops/${ids.shop}`,
  'shop-detail-work': () => `/admin/shops/${ids.shop}`,
  'owner-detail': () => `/admin/users/owners/${ids.owner}`,
  'reservation-visit': () => `/admin/reservations/${ids.startedReservation}`,
  'reservation-owner-fault': () => `/admin/reservations/${ids.upcomingReservation}`,
  'option-refund-answer': () => `/admin/reservations/${ids.optionReservation}`,
  'dispute-detail': () => `/admin/disputes/${ids.dispute}`,
  'inquiry-answer': () => `/admin/inquiries/${ids.inquiry}`,
  'notification-detail': () => `/admin/notifications/${ids.notification}`,
};

/** 사진을 찍기 전에 화면에서 할 일 */
const PREPARE: Record<string, (page: Page) => Promise<void>> = {
  'users-notify': async (page) => {
    const boxes = page.locator('main tbody').getByRole('checkbox');
    await boxes.nth(0).check();
    await boxes.nth(1).check();
  },
  notify: async (page) => {
    await page.getByRole('textbox', { name: '지역 검색' }).fill('안산');
    await page.getByRole('button', { name: '안산시 상록구', pressed: false }).click();
    // 목록을 닫아야 그 아래에 모인 고른 지역이 보인다
    await page.getByRole('textbox', { name: '지역 검색' }).press('Escape');
  },
};

/** 글자로 이름이 없는 자리 */
const PLACES: Record<string, (page: Page) => Locator> = {
  [FIRST_ROW]: (page) => page.locator('main tbody tr').first(),
  [CHECK_BOX]: (page) => page.locator('main tbody').getByRole('checkbox').first(),
  [CHECK_ALL]: (page) => page.locator('main thead').getByRole('checkbox').first(),
  [LOGO]: (page) => page.locator('a[href="/admin"]').first(),
  [MY_NAME]: (page) => page.getByRole('button', { name: '운영자 A' }).first(),
  [SEND_BUTTON]: (page) =>
    page.locator('main').getByRole('button', { name: '보내기', exact: true }),
};

/** 이름이 at인 버튼·링크·입력 칸이나 칸 제목. 똑같은 이름을 먼저 찾고, 없으면 그 말이 든 이름을 찾는다 */
async function findMark(page: Page, at: string): Promise<Locator> {
  if (PLACES[at]) return PLACES[at](page);
  const main = page.locator('main');
  for (const exact of [true, false]) {
    const control = main
      .getByRole('button', { name: at, exact })
      .or(main.getByRole('link', { name: at, exact }))
      .or(main.getByRole('searchbox', { name: at, exact }))
      .or(main.getByRole('textbox', { name: at, exact }))
      .or(main.getByRole('radio', { name: at, exact }));
    for (const found of [control, main.getByText(at, { exact })]) {
      for (const candidate of await found.filter({ visible: true }).all()) {
        // 화면 읽기 프로그램에만 들리는 글자(sr-only, 1×1)는 눈에 보이지 않으므로 표시하지 않는다
        const box = await candidate.boundingBox();
        if (box && box.width > 1 && box.height > 1) return candidate;
      }
    }
  }
  return main.getByRole('button', { name: at });
}

/** 번호를 그릴 자리(문서 기준 px). 칸 제목은 줄 전체가 아니라 글자만큼만 두른다 */
function boxOf(mark: Locator) {
  return mark.evaluate((element) => {
    const range = document.createRange();
    range.selectNodeContents(element);
    const target = /^(H[1-6]|P|DIV|SPAN)$/.test(element.tagName) ? range : element;
    const box = target.getBoundingClientRect();
    return {
      x: box.x + window.scrollX,
      y: box.y + window.scrollY,
      width: box.width,
      height: box.height,
    };
  });
}

/** 번호를 그리고 그 부분만 찍는다. 번호와 순서는 매뉴얼 글과 같다 */
async function takePicture(page: Page, screen: ManualScreen) {
  const boxes = [];
  for (const { at } of screen.steps) {
    const mark = await findMark(page, at);
    await expect(
      mark,
      `매뉴얼 사진(${screen.shot})에 표시할 '${at}'을 찾지 못했어요. 화면이 바뀌었으면 src/app/admin/manual/manual.ts의 설명과 at을 고쳐 주세요`,
    ).toBeVisible();
    boxes.push(await boxOf(mark));
  }
  const area = await page.locator('main').boundingBox();
  if (!area) throw new Error('운영자 화면(main)이 없어요');
  const above = Math.min(...boxes.map((box) => box.y)) - (screen.above ?? ROOM_ABOVE);
  const top = screen.whole ? 0 : above - area.y < SNAP_TO_TOP ? area.y : above;
  const lastMark = Math.max(...boxes.map((box) => box.y + box.height));
  const height = Math.max(screen.height, Math.ceil(lastMark - top) + ROOM_BELOW);

  await page.evaluate((marks) => {
    const color = getComputedStyle(document.documentElement).getPropertyValue('--destructive');
    for (const [index, box] of marks.entries()) {
      const frame = document.createElement('div');
      frame.style.cssText = `position:absolute;z-index:9999;pointer-events:none;box-sizing:border-box;border:3px solid ${color};border-radius:10px;left:${box.x - 5}px;top:${box.y - 5}px;width:${box.width + 10}px;height:${box.height + 10}px`;
      const number = document.createElement('span');
      number.textContent = String(index + 1);
      number.style.cssText = `position:absolute;left:-20px;top:-18px;width:24px;height:24px;border-radius:12px;background:${color};color:#fff;font:700 14px/24px sans-serif;text-align:center`;
      frame.append(number);
      document.body.append(frame);
    }
  }, boxes);
  await page.screenshot({
    path: `${OUT_DIR}/${screen.shot}.png`,
    fullPage: true,
    animations: 'disabled',
    clip: {
      x: screen.whole ? 0 : area.x,
      y: top,
      width: screen.whole ? WHOLE_PICTURE_WIDTH : PICTURE_WIDTH,
      height,
    },
  });
}

for (const section of MANUAL_GROUPS.flatMap((group) => group.sections)) {
  for (const screen of section.screens) {
    test(`매뉴얼 사진: ${screen.shot}`, async ({ page, context, baseURL }) => {
      await signInAs(context, 'admin-a', baseURL!);
      await page.route(STORED_IMAGE, (route) => route.fulfill({ path: SAMPLE_IMAGE }));
      const path = PATHS[screen.shot]?.() ?? section.href;
      if (!path) throw new Error(`매뉴얼 사진(${screen.shot})을 찍을 주소가 없어요(PATHS)`);
      await page.goto(path);
      await page.waitForLoadState('networkidle');
      await PREPARE[screen.shot]?.(page);
      await takePicture(page, screen);
    });
  }
}
