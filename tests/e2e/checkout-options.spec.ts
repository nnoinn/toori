import { expect, type Locator, type Page, test } from './support/zz-dialog-measure';

import { useFakePaymentWindow } from './support/portone';
import {
  holderOf,
  ownerShopId,
  refundableSeedSlotIds,
  releaseHoldsOf,
  reservableSeedSlotIds,
  reservableSeedWindowId,
  signInAs,
  withDb,
} from './support/seed';

// 예약 확인에서 추가 요금 옵션 고르기(S-111 ②, C-401·C-402, #662). 시드에는 옵션이 없어서 시드 매물(시간대는 서비스)에
// 옵션을 넣고, 테스트가 끝나면 넣기 전 값으로 되돌린다. 결제창은 가짜(support/portone.ts)다.
// 시드 고객 A는 시드가 다른 매물 하나를 홀딩해 둬서(한 사람에 하나) B로 한다
const CUSTOMER = 'customer-b';
// 원장님 A 샵의 시작 전 예정 예약은 시드의 하나뿐이라고 보는 테스트가 있다(owner-agreed-cancel.spec.ts)
const OWNER_A_EMAIL = 'owner-a@seed.test';

type Option = { id: string; name: string; amount: number; group?: string };

// 기장은 하나만 고르기 묶음(라디오), 클리닉은 따로 고르는 옵션(체크박스)
const OPTIONS: Option[] = [
  {
    id: '5e110003-0000-4000-8000-000000000001',
    name: '어깨 아래 기장',
    amount: 5000,
    group: '기장',
  },
  {
    id: '5e110003-0000-4000-8000-000000000002',
    name: '가슴 아래 기장',
    amount: 10000,
    group: '기장',
  },
  { id: '5e110003-0000-4000-8000-000000000003', name: '클리닉', amount: 3000 },
];

test.afterEach(async () => {
  await releaseHoldsOf(CUSTOMER);
});

/** 화면의 금액 표기(src/lib/format.ts formatWon과 같은 모양) */
function won(amount: number) {
  return `${amount.toLocaleString('ko-KR')}원`;
}

/**
 * 손님이 지금 예약할 수 있는 시드 매물 중 원장님 A 샵이 아니고 70% 환불 구간(24시간 넘게 남음)도 아닌 것에서 시작이 가장 늦은 것과
 * 그 매물의 지금 옵션(끝나면 되돌린다). 첫 흐름은 결제까지 해서 그 매물에 예약이 남는다.
 * - 24시간 넘게 남은 시드 매물은 결제 테스트(payment.spec.ts)가 PC·폰에서 하나씩 써서, 가져가면 마지막 결제 테스트가 쓸 매물이 모자란다
 * - 원장님 A 샵에 예약이 남으면 합의 후 취소 테스트가 센 예정 예약 수가 어긋난다. 원장님 A 샵의 24시간 아래 매물은
 *   원장님 사정 취소·합의 후 취소 테스트가 쓴다
 * - 다른 흐름은 예약할 수 있는 매물의 앞쪽(시작이 이른 것)을 쓴다
 * 처음에는 24시간 넘게 남은 매물 중 가장 늦은 것(원장님 A 샵)을 써서 PR 검사에서 위 두 테스트가 실패했다(#813)
 */
async function slotToBook(): Promise<{ id: string; options: Option[] } | undefined> {
  const [reservable, refundable] = await Promise.all([
    reservableSeedSlotIds(),
    refundableSeedSlotIds(),
  ]);
  const candidates = reservable.filter((id) => !refundable.includes(id));
  if (candidates.length === 0) return undefined;
  return withDb(async (sql) => {
    const [row] = await sql<{ id: string; options: Option[] }[]>`
      select s.id, s.extra_options as options
      from slots s
      where s.id in ${sql(candidates)} and s.shop_id <> (${ownerShopId(sql, OWNER_A_EMAIL)})
      order by s.start_at desc
      limit 1`;
    return row;
  });
}

async function setSlotOptions(slotId: string, options: Option[]) {
  await withDb(async (sql) => {
    await sql`update slots set extra_options = ${sql.json(options)} where id = ${slotId}`;
  });
}

/** 매물 상세 [예약하기] → 예약 확인 */
async function hold(page: Page, slotId: string) {
  await page.goto(`/slots/${slotId}`);
  await page.getByRole('button', { name: '예약하기', exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`/checkout/${slotId}$`));
}

/** 결제 버튼에 적힌 금액("45,000원 결제하기"). 옵션을 고르기 전 금액을 읽어 둔다(쿠폰이 있어도 옵션만큼 늘어야 한다) */
async function payAmount(pay: Locator): Promise<number> {
  await expect(pay).toHaveText(/^[\d,]+원 결제하기$/);
  return Number((await pay.textContent())!.replace(/[^\d]/g, ''));
}

test('옵션을 고르면 할인 없이 정가로 결제 금액에 더해 결제하고, 주문·내 예약 목록·상세에 고른 옵션이 남는다', async ({
  page,
  context,
  baseURL,
  isMobile,
}) => {
  await signInAs(context, CUSTOMER, baseURL!);
  const paymentWindow = await useFakePaymentWindow(page, {
    mobile: isMobile,
    outcome: () => 'paid',
  });
  const slot = await slotToBook();
  expect(slot, '원장님 A 샵이 아니고 24시간 아래로 남은, 예약할 수 있는 시드 매물').toBeDefined();
  await setSlotOptions(slot!.id, OPTIONS);
  try {
    await hold(page, slot!.id);

    // 1. 고르기 칸: 옵션은 할인 없음, 묶음은 '고르지 않음'이 골라진 채로 연다(🟡 묶음도 안 골라도 된다).
    //    옵션이 있으면 고르기 전에도 옵션 안내와 바뀐 첫 체크박스 문구(동의 문구 3장)
    const picker = page.getByRole('region', { name: '추가 요금 옵션 고르기' });
    await expect(picker).toContainText('옵션은 할인 없음');
    await expect(picker).toContainText('기장 · 하나만 고를 수 있어요');
    await expect(picker.getByRole('radio', { name: '고르지 않음' })).toBeChecked();
    await expect(page.getByText(/^고른 옵션을 하지 않으면 그 금액은 돌려드려요\./)).toBeVisible();
    const pay = page.getByRole('button', { name: /결제하기$/ });
    const base = await payAmount(pay);

    // 2. 가슴 아래 기장(묶음) + 클리닉 → 결제 금액은 옵션 정가 13,000원을 그대로 더한 값이고, 금액 아래에 고른 옵션 줄
    await picker.getByRole('radio', { name: /가슴 아래 기장/ }).check();
    await expect(pay).toHaveText(`${won(base + 10000)} 결제하기`);
    await picker.getByRole('checkbox', { name: /클리닉/ }).check();
    await expect(pay).toHaveText(`${won(base + 13000)} 결제하기`);
    const amounts = page.getByLabel('결제 금액', { exact: true });
    await expect(amounts).toContainText('고른 옵션');
    await expect(amounts).toContainText('할인 없이 정가로 함께 결제해요');
    await expect(amounts).toContainText(/가슴 아래 기장\s*\+10,000원/);
    await expect(amounts).toContainText(/클리닉\s*\+3,000원/);

    // 3. 같은 묶음에서 어깨 아래 기장으로 바꾸면 가슴 아래 기장은 빠진다
    await picker.getByRole('radio', { name: /어깨 아래 기장/ }).check();
    await expect(pay).toHaveText(`${won(base + 8000)} 결제하기`);
    await expect(picker.getByRole('radio', { name: /가슴 아래 기장/ })).not.toBeChecked();
    await expect(amounts).not.toContainText('가슴 아래 기장');

    // 4. 필수 동의 2개(첫 번째는 옵션 안내까지) → 결제 → 확정. 결제창에는 옵션을 더한 금액
    await page
      .getByRole('checkbox', { name: /^\(필수\) 예약자 정보를 .+에 제공하는 데 동의해요$/ })
      .check();
    await page
      .getByRole('checkbox', {
        name: '(필수) 환불 규정과 추가 요금 옵션 안내를 확인했고 동의해요',
      })
      .check();
    await pay.click();
    await expect(page.getByRole('heading', { name: '예약이 확정됐어요' })).toBeVisible();
    expect(paymentWindow.requests.map((request) => request.totalAmount)).toEqual([base + 8000]);
    expect(await holderOf(slot!.id), '예약되면 홀딩은 끝난다').toBeNull();

    // 5. 주문에는 고른 줄을 매물에 적힌 순서 그대로 복사하고 옵션 금액을 남긴다
    const detailHref = await page
      .getByRole('link', { name: '예약 상세 보기' })
      .getAttribute('href');
    expect(detailHref).toMatch(/^\/reservations\/[^/]+$/);
    const order = await withDb(async (sql) => {
      const [row] = await sql<
        {
          extraOptions: Option[];
          optionsAmount: number;
          salePrice: number;
          couponAmount: number;
          amount: number;
        }[]
      >`
        select o.extra_options as "extraOptions", o.options_amount as "optionsAmount",
          o.sale_price as "salePrice", o.coupon_amount as "couponAmount", o.amount
        from reservations r join orders o on o.id = r.order_id
        where r.id = ${detailHref!.split('/').at(-1)!}`;
      return row;
    });
    expect(order.extraOptions).toEqual([OPTIONS[0], OPTIONS[2]]);
    expect(order.optionsAmount).toBe(8000);
    expect(order.amount, '결제액 = 판매가 + 옵션 − 쿠폰').toBe(
      order.salePrice + 8000 - order.couponAmount,
    );

    // 6. 내 예약 목록 카드: 서비스 아래 고른 옵션 이름 한 줄
    await page.goto('/reservations');
    await expect(page.locator(`a[href="${detailHref}"]`).first()).toContainText(
      '옵션 어깨 아래 기장, 클리닉',
    );

    // 7. 예약 상세 결제 내역: 할인가 아래 고른 옵션(할인 없이 정가)과 옵션마다 금액, 결제 금액
    await page.goto(detailHref!);
    const payment = page.getByRole('region', { name: '결제 내역' });
    await expect(payment).toContainText('고른 옵션');
    await expect(payment).toContainText('할인 없이 정가');
    await expect(payment).toContainText(/어깨 아래 기장\s*\+5,000원/);
    await expect(payment).toContainText(/클리닉\s*\+3,000원/);
    await expect(payment).not.toContainText('하지 않음');
    await expect(payment).toContainText(won(order.amount));
  } finally {
    await setSlotOptions(slot!.id, slot!.options);
  }
});

test('예약 확인을 연 사이 매물 옵션이 바뀌면 "옵션을 다시 골라 주세요"와 함께 고른 옵션을 비우고 지금 옵션을 다시 보여 준다', async ({
  page,
  context,
  baseURL,
}) => {
  await signInAs(context, CUSTOMER, baseURL!);
  const slot = await slotToBook();
  expect(slot, '원장님 A 샵이 아니고 24시간 아래로 남은, 예약할 수 있는 시드 매물').toBeDefined();
  await setSlotOptions(slot!.id, OPTIONS);
  try {
    await hold(page, slot!.id);
    const picker = page.getByRole('region', { name: '추가 요금 옵션 고르기' });
    const pay = page.getByRole('button', { name: /결제하기$/ });
    const base = await payAmount(pay);

    // 화면을 연 뒤 매물 옵션이 바뀌었다(서버는 늘 매물의 지금 옵션으로 다시 확인한다, HOLD-11)
    const changed: Option[] = [
      { id: '5e110003-0000-4000-8000-000000000004', name: '손상모 케어', amount: 10000 },
    ];
    await setSlotOptions(slot!.id, changed);
    // 누르는 순간 체크되고, 서버가 INVALID_OPTIONS로 답하면 그 줄이 사라져서 check() 대신 click()으로 누른다
    await picker.getByRole('checkbox', { name: /클리닉/ }).click();

    await expect(picker.getByRole('alert')).toHaveText('옵션을 다시 골라 주세요');
    await expect(picker.getByRole('checkbox', { name: /손상모 케어/ })).not.toBeChecked();
    await expect(picker).not.toContainText('클리닉');
    await expect(pay).toHaveText(`${won(base)} 결제하기`);
    await expect(page.getByLabel('결제 금액', { exact: true })).not.toContainText('고른 옵션');
  } finally {
    await setSlotOptions(slot!.id, slot!.options);
  }
});

test('시간대에서 고른 서비스의 옵션도 예약 확인의 같은 고르기 칸에서 고르고 결제 금액에 더한다', async ({
  page,
  context,
  baseURL,
}) => {
  await signInAs(context, CUSTOMER, baseURL!);
  const windowId = await reservableSeedWindowId();
  expect(windowId, '지금 예약할 수 있는 시드 시간대').toBeDefined();
  // 처음 골라 둔 서비스가 무엇이든 옵션이 있게 시간대의 모든 서비스에 같은 옵션을 넣는다
  const menus = await withDb(
    (sql) => sql<{ menuId: string; options: Option[] }[]>`
    select menu_id as "menuId", extra_options as options
    from slot_window_menus where window_id = ${windowId!}`,
  );
  const setWindowOptions = (menuId: string, options: Option[]) =>
    withDb(async (sql) => {
      await sql`
        update slot_window_menus set extra_options = ${sql.json(options)}
        where window_id = ${windowId!} and menu_id = ${menuId}`;
    });
  for (const menu of menus) await setWindowOptions(menu.menuId, OPTIONS);
  try {
    // 시간대 상세: 처음 골라 둔 서비스의 첫 시작 시각 → [예약하기] → 시간대 안에 만든 매물의 예약 확인
    await page.goto(`/windows/${windowId}`);
    await page
      .getByRole('region', { name: '서비스와 시작 시각 고르기' })
      .getByRole('group', { name: '시작 시각' })
      .locator('label')
      .first()
      .click();
    await page.getByRole('button', { name: '예약하기', exact: true }).click();
    await expect(page).toHaveURL(/\/checkout\/[0-9a-f-]{36}$/);
    const heldSlotId = new URL(page.url()).pathname.split('/').at(-1)!;
    expect(await holderOf(heldSlotId)).toBe(CUSTOMER);

    // 홀딩할 때 고른 서비스의 옵션을 새 매물에 옮겨 적어서(WINDOW-09) 한 시술 매물과 같은 칸이 나온다
    const picker = page.getByRole('region', { name: '추가 요금 옵션 고르기' });
    await expect(picker.getByRole('radio', { name: /어깨 아래 기장/ })).toBeVisible();
    const pay = page.getByRole('button', { name: /결제하기$/ });
    const base = await payAmount(pay);
    await picker.getByRole('checkbox', { name: /클리닉/ }).check();
    await expect(pay).toHaveText(`${won(base + 3000)} 결제하기`);
    await expect(page.getByLabel('결제 금액', { exact: true })).toContainText(/클리닉\s*\+3,000원/);
    await expect(
      page.getByRole('checkbox', {
        name: '(필수) 환불 규정과 추가 요금 옵션 안내를 확인했고 동의해요',
      }),
    ).toBeVisible();
  } finally {
    for (const menu of menus) await setWindowOptions(menu.menuId, menu.options);
  }
});
