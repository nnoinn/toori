import { readdirSync, statSync } from 'node:fs';
import path from 'node:path';

import { expect, test, type Page } from '@playwright/test';

import { openSeedSlotIds, reservableSeedWindowId, signInAs, withDb } from './support/seed';

// 손님 화면을 모두 열어 브라우저 오류(빨간 Console 오류, 화면 오류)와 안 열린 사진이 없는지 본다
// (manual-check 13번, #1012). 로그인 전과 시드 손님 A로 로그인한 뒤에 한 번씩 연다. 화면을 열기만 하고 누르지 않는다.
// 새 손님 화면(page.tsx)을 만들면 SCREENS에 그 화면을 열 주소를 더해야 통과한다.
// 광고 보인 수는 이 E2E가 쓰는 GitHub의 DB에만 쌓여서 막지 않는다(공용 DB에 대고 돌리지 않는다).

const CUSTOMER = 'customer-a';
/** 시드에 없을 때 여는 없는 id. 찾을 수 없다는 화면도 오류 없이 열려야 한다 */
const MISSING = '00000000-0000-4000-8000-000000000000';

type Ids = Record<'slot' | 'window' | 'shop' | 'reservation' | 'notice' | 'inquiry', string>;

/** 손님 화면 주소(괄호 폴더는 주소에 나타나지 않는다)와 그 화면을 열 주소 */
const SCREENS: Record<string, (ids: Ids) => string> = {
  '/': () => '/',
  '/checkout/[slotId]': (ids) => `/checkout/${ids.slot}`,
  '/home': () => '/home',
  '/home/favorites': () => '/home/favorites',
  '/home/list': () => '/home/list',
  '/home/map': () => '/home/map',
  '/join': () => '/join',
  '/login': () => '/login',
  '/me': () => '/me',
  '/me/alert-conditions': () => '/me/alert-conditions',
  '/me/coupons': () => '/me/coupons',
  '/me/inquiries': () => '/me/inquiries',
  '/me/inquiries/[inquiryId]': (ids) => `/me/inquiries/${ids.inquiry}`,
  '/me/inquiries/new': () => '/me/inquiries/new',
  '/notices/[noticeId]': (ids) => `/notices/${ids.notice}`,
  '/notifications': () => '/notifications',
  '/payment/result': () => '/payment/result',
  '/reservations': () => '/reservations',
  '/reservations/[reservationId]': (ids) => `/reservations/${ids.reservation}`,
  '/restore': () => '/restore',
  '/shops/[shopId]': (ids) => `/shops/${ids.shop}`,
  '/slots/[slotId]': (ids) => `/slots/${ids.slot}`,
  '/windows/[windowId]': (ids) => `/windows/${ids.window}`,
};

/** src/app/(customer) 아래 page.tsx가 있는 폴더를 주소로 바꾼 것 */
function customerRoutes(
  dir = path.join(process.cwd(), 'src/app/(customer)'),
  route = '',
): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) {
      return customerRoutes(full, /^\(.*\)$/.test(name) ? route : `${route}/${name}`);
    }
    return name === 'page.tsx' ? [route || '/'] : [];
  });
}

async function seedIds(): Promise<Ids> {
  const [slot = MISSING] = await openSeedSlotIds();
  const window = (await reservableSeedWindowId()) ?? MISSING;
  return withDb(async (sql) => {
    const first = async (rows: Promise<{ id: string }[]>) => (await rows)[0]?.id ?? MISSING;
    const customer = () => sql`
      select c.id from customers c join auth.users u on u.id = c.user_id where u.email = ${`${CUSTOMER}@seed.test`}`;
    return {
      slot,
      window,
      shop: await first(sql`select shop_id as id from slots where id = ${slot}`),
      reservation: await first(sql`
        select id from reservations where customer_id in (${customer()}) order by created_at desc limit 1`),
      notice: await first(sql`select id from notices order by created_at desc limit 1`),
      inquiry: await first(sql`
        select id from inquiries where customer_id in (${customer()}) order by created_at desc limit 1`),
    };
  });
}

/** 화면 하나를 열고 빨간 오류와 안 열린 사진을 모은다 */
async function problemsOn(page: Page, url: string): Promise<string[]> {
  const problems: string[] = [];
  const onConsole = (message: { type(): string; text(): string }) => {
    if (message.type() === 'error') problems.push(`Console 오류: ${message.text()}`);
  };
  const onPageError = (error: Error) => problems.push(`화면 오류: ${error.message}`);
  page.on('console', onConsole);
  page.on('pageerror', onPageError);
  try {
    await page.goto(url);
    await page.waitForLoadState('networkidle', { timeout: 15_000 }).catch(() => undefined);
    // 아래쪽 사진도 불러오게 끝까지 내린 뒤 본다
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
    await page.waitForLoadState('networkidle', { timeout: 15_000 }).catch(() => undefined);
    const broken = await page.evaluate(() =>
      [...document.images]
        .filter((image) => image.complete && image.currentSrc !== '' && image.naturalWidth === 0)
        .map((image) => image.currentSrc),
    );
    problems.push(...broken.map((src) => `안 열린 사진: ${src}`));
  } finally {
    page.off('console', onConsole);
    page.off('pageerror', onPageError);
  }
  return problems.map((problem) => `${url} → ${problem}`);
}

test('손님 화면 목록에 모든 손님 화면(page.tsx)이 있다', () => {
  expect(customerRoutes().sort()).toEqual(Object.keys(SCREENS).sort());
});

for (const signedIn of [false, true]) {
  test(`손님 화면을 모두 열면 빨간 오류와 안 열린 사진이 없다(${signedIn ? '로그인 후' : '로그인 전'})`, async ({
    page,
    baseURL,
  }) => {
    test.skip(
      test.info().project.name !== 'pc',
      '폰 배치는 5단계에서 본다. 지금은 PC에서 한 번만 연다',
    );
    test.setTimeout(240_000);
    const ids = await seedIds();
    if (signedIn) await signInAs(page.context(), CUSTOMER, baseURL!);

    const problems: string[] = [];
    for (const open of Object.values(SCREENS))
      problems.push(...(await problemsOn(page, open(ids))));
    expect(problems).toEqual([]);
  });
}
