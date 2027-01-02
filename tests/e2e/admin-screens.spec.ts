import path from 'node:path';

import { expect, test } from '@playwright/test';

import { prepareManualSamples, type ManualIds } from './support/manual-data';
import { fakeStoredImages, problemsOn, screenRoutes } from './support/screen-problems';
import { signInAs, withDb } from './support/seed';

// 운영자 화면을 모두 열어 브라우저 오류(빨간 Console 오류, 화면 오류)와 안 열린 사진이 없는지 본다(manual-check 54번, #1023).
// 상세 화면에서 찾는 것이 없어도 운영자 메뉴와 돌아갈 목록이 남는지도 본다(58번, OPS-46). 화면을 열기만 하고 누르지 않는다.
// 새 운영자 화면(page.tsx)을 만들면 SCREENS에 그 화면을 열 주소를 더해야 통과한다.
// 이용 매뉴얼 사진과 같은 예시 데이터를 쓰므로 다른 흐름이 모두 끝난 뒤 돈다(playwright.config.ts의 manual)

/** 모양은 맞지만 없는 id */
const MISSING = '00000000-0000-4000-8000-000000000000';
/** id가 아닌 글자, 몇 글자 지운 id */
const BROKEN = ['없는-주소', MISSING.slice(0, -3)];

type Ids = ManualIds & Record<'slot' | 'window' | 'customer' | 'settlement' | 'payoutDate', string>;

/** 운영자 화면 주소와 그 화면을 열 주소 */
const SCREENS: Record<string, (ids: Ids) => string> = {
  '/admin': () => '/admin',
  '/admin/ads': () => '/admin/ads',
  '/admin/disputes': () => '/admin/disputes',
  '/admin/disputes/[disputeId]': (ids) => `/admin/disputes/${ids.dispute}`,
  '/admin/disputes/option-refunds': () => '/admin/disputes/option-refunds',
  '/admin/inquiries': () => '/admin/inquiries',
  '/admin/inquiries/[inquiryId]': (ids) => `/admin/inquiries/${ids.inquiry}`,
  '/admin/jobs': () => '/admin/jobs',
  '/admin/login': () => '/admin/login',
  '/admin/logs': () => '/admin/logs',
  '/admin/maintenance': () => '/admin/maintenance',
  '/admin/manual': () => '/admin/manual',
  '/admin/notices': () => '/admin/notices',
  '/admin/notifications': () => '/admin/notifications',
  '/admin/notifications/[notificationId]': (ids) => `/admin/notifications/${ids.notification}`,
  '/admin/notify': () => '/admin/notify',
  '/admin/payment-issues': () => '/admin/payment-issues',
  '/admin/reports': () => '/admin/reports',
  '/admin/reservations': () => '/admin/reservations',
  '/admin/reservations/[reservationId]': (ids) => `/admin/reservations/${ids.optionReservation}`,
  '/admin/reservations/slots/[slotId]': (ids) => `/admin/reservations/slots/${ids.slot}`,
  '/admin/reservations/windows/[windowId]': (ids) => `/admin/reservations/windows/${ids.window}`,
  '/admin/settlements': () => '/admin/settlements',
  '/admin/settlements/[settlementId]': (ids) => `/admin/settlements/${ids.settlement}`,
  '/admin/settlements/shops/[shopId]': (ids) => `/admin/settlements/shops/${ids.shop}`,
  '/admin/settlements/shops/[shopId]/[payoutDate]': (ids) =>
    `/admin/settlements/shops/${ids.shop}/${ids.payoutDate}`,
  '/admin/shops': () => '/admin/shops',
  '/admin/shops/[shopId]': (ids) => `/admin/shops/${ids.shop}`,
  '/admin/shops/inactive': () => '/admin/shops/inactive',
  '/admin/shops/price-raises': () => '/admin/shops/price-raises',
  '/admin/users': () => '/admin/users',
  '/admin/users/customers/[customerId]': (ids) => `/admin/users/customers/${ids.customer}`,
  '/admin/users/customers/[customerId]/history': (ids) =>
    `/admin/users/customers/${ids.customer}/history`,
  '/admin/users/owners/[ownerId]': (ids) => `/admin/users/owners/${ids.owner}`,
  '/admin/users/owners/[ownerId]/history': (ids) => `/admin/users/owners/${ids.owner}/history`,
};

/** 상세 화면(주소에 id가 있는 화면) */
const DETAILS = Object.keys(SCREENS).filter((route) => route.includes('['));

async function readIds(): Promise<Ids> {
  return withDb(async (sql) => {
    const samples = await prepareManualSamples(sql);
    const [row] = await sql<Omit<Ids, keyof ManualIds>[]>`
      select r.slot_id as slot, r.customer_id as customer,
        (select id from slot_windows order by created_at limit 1) as window,
        (select id from settlements where shop_id = h.id order by period_end desc limit 1) as settlement,
        (select period_end::text from settlements where shop_id = h.id order by period_end desc limit 1) as "payoutDate"
      from reservations r join slots s on s.id = r.slot_id join shops h on h.id = s.shop_id
      where r.id = ${samples.optionReservation}`;
    const ids = { ...samples, ...row };
    // 시드에 없는 것이 있으면 없는 화면을 열고도 통과하므로 여기서 멈춘다
    expect(Object.entries(ids).filter(([, id]) => !id)).toEqual([]);
    return ids;
  });
}

test('운영자 화면 목록에 모든 운영자 화면(page.tsx)이 있다', () => {
  const routes = screenRoutes(path.join(process.cwd(), 'src/app/admin'), '/admin');
  expect(routes.sort()).toEqual(Object.keys(SCREENS).sort());
});

test('운영자 화면을 모두 열면 빨간 오류와 안 열린 사진이 없다', async ({
  page,
  context,
  baseURL,
}) => {
  test.setTimeout(240_000);
  const ids = await readIds();
  await signInAs(context, 'admin-a', baseURL!);
  await fakeStoredImages(page);

  const problems: string[] = [];
  for (const open of Object.values(SCREENS)) {
    const url = open(ids);
    problems.push(...(await problemsOn(page, url)));
    // 제목만 본다. 시드 샵은 등록증 파일이 없어서 샵 상세 안에 "사업자등록증 파일을 찾을 수 없어요"가 나온다
    const missing = page.getByRole('heading', { name: /찾을 수 없어요$/ });
    if (await missing.first().isVisible()) problems.push(`${url} → 화면을 찾지 못함`);
  }
  expect(problems).toEqual([]);
});

test('상세 화면의 주소가 틀리거나 없는 id여도 운영자 메뉴와 목록으로 가는 버튼이 남는다 (OPS-46)', async ({
  page,
  context,
  baseURL,
}) => {
  test.setTimeout(240_000);
  await signInAs(context, 'admin-a', baseURL!);
  for (const route of DETAILS) {
    // 이력 화면은 계정이 있는지 보지 않고 "아직 이력이 없어요"를 보여 준다
    const ids = route.endsWith('/history') ? BROKEN : [MISSING, ...BROKEN];
    for (const id of ids) {
      const url = route.replace(/\[[^\]]+\]/g, encodeURIComponent(id));
      await test.step(url, async () => {
        await page.goto(url);
        const main = page.getByRole('main');
        await expect(main.getByRole('heading', { name: /찾을 수 없어요$/ })).toBeVisible();
        await expect(main.getByRole('link', { name: /목록으로$/ })).toBeVisible();
        await expect(page.getByRole('link', { name: '운영자 기록' })).toBeVisible();
      });
    }
  }
});
