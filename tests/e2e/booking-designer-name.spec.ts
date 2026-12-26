import { expect, type Locator, test } from './support/zz-dialog-measure';

import {
  addTestDesigner,
  type DesignerValue,
  releaseHoldsOf,
  removeTestDesigner,
  reservableSeedSlotIds,
  signInAs,
  withDb,
} from './support/seed';

// 예약 화면의 디자이너 이름(S-110, 12/6 nnoinn #617). 손님의 예약 확인(C-401)·예약 완료(C-405)·내 예약 목록 카드·예약 상세에서
// 메뉴 이름 옆에 그 예약 매물에 옮겨 적은 이름을 적은 그대로 보여 준다('디자이너'를 붙이지 않는다, 12/2).
// 고른 시드 매물에는 디자이너 이름이 없어서 테스트 안에서 넣고, 끝나면 넣기 전 값으로 되돌린다.
// 상록구 디자이너 시드 샵(m·n·o)과 시드 고객 D는 쓰지 않는다. 이름은 다른 E2E가 검색하는 이름과 겹치지 않게 따로 둔다
const DESIGNER = '채원';
// 홀딩은 한 사람에 하나라서, 시드가 다른 매물을 홀딩해 둔 고객 A 대신 B로 [예약하기]를 누른다
const CHECKOUT_CUSTOMER = 'customer-b';
// 시드에 시작 전 예정 예약이 있는 고객(원장님 A 샵). 새로 결제하지 않고 그 예약으로 본다
const RESERVATION_CUSTOMER = 'customer-c';

test.afterEach(async () => {
  await releaseHoldsOf(CHECKOUT_CUSTOMER);
});

type SlotNames = DesignerValue & { menuName: string; shopId: string };

/** 매물의 메뉴 이름·샵과 지금 디자이너(되돌릴 값) */
async function slotNames(slotId: string): Promise<SlotNames> {
  return withDb(async (sql) => {
    const [row] = await sql<SlotNames[]>`
      select menu_name as "menuName", shop_id as "shopId", designer_name as "designerName",
        designer_id as "designerId"
      from slots where id = ${slotId}`;
    return row;
  });
}

/** 매물에 옮겨 적힌 디자이너(원장님이 올릴 때 메뉴에서 옮겨 적는 칸)를 바꾼다 */
async function setDesigner(slotId: string, value: DesignerValue) {
  await withDb(async (sql) => {
    await sql`
      update slots set designer_name = ${value.designerName}, designer_id = ${value.designerId}
      where id = ${slotId}`;
  });
}

/** 시드 고객 C의 시작 전 예정 예약 하나와 그 결제 번호(결제가 확정된 주문) */
async function upcomingReservationOfC() {
  return withDb(async (sql) => {
    const [row] = await sql<{ id: string; paymentId: string; slotId: string }[]>`
      select r.id, o.payment_id as "paymentId", r.slot_id as "slotId"
      from reservations r
      join orders o on o.id = r.order_id
      join slots s on s.id = r.slot_id
      join customers c on c.id = r.customer_id
      join auth.users u on u.id = c.user_id
      where u.email = ${`${RESERVATION_CUSTOMER}@seed.test`}
        and r.status = 'confirmed' and r.voided_at is null and o.status = 'confirmed'
        and s.start_at > now()
      order by s.start_at
      limit 1`;
    return row;
  });
}

/**
 * 메뉴 이름 바로 옆에 "· 채원"(공통 UI MenuName)이 있고 '디자이너'는 붙지 않았는지.
 * 가운데 점 앞뒤 빈칸은 화면(한 줄로 줄이는 카드, 줄바꿈하는 제목)마다 달라서 보지 않는다
 */
async function expectMenuWithDesigner(scope: Locator, menuName: string) {
  const escaped = menuName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  await expect(scope).toContainText(new RegExp(`${escaped}\\s*·\\s*${DESIGNER}`));
  await expect(scope).not.toContainText('디자이너');
}

test('예약 확인 화면의 메뉴 이름 옆에 그 매물의 디자이너 이름이 적은 그대로 보인다', async ({
  page,
  context,
  baseURL,
}) => {
  await signInAs(context, CHECKOUT_CUSTOMER, baseURL!);
  const [slotId] = await reservableSeedSlotIds();
  expect(slotId, '예약할 수 있는 시드 매물').toBeDefined();
  const before = await slotNames(slotId);
  const designer = await addTestDesigner(before.shopId, DESIGNER);
  await setDesigner(slotId, designer);
  try {
    // 매물 상세 [예약하기] → 예약 확인(C-401). 매물 요약의 메뉴 이름 제목에 이름이 붙는다
    await page.goto(`/slots/${slotId}`);
    await page.getByRole('button', { name: '예약하기', exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`/checkout/${slotId}$`));
    await expect(page.getByRole('heading', { name: '예약 확인' })).toBeVisible();
    await expectMenuWithDesigner(
      page.getByRole('heading', { level: 2 }).filter({ hasText: DESIGNER }),
      before.menuName,
    );
  } finally {
    await setDesigner(slotId, before);
    await removeTestDesigner(designer.designerId);
  }
});

test('예약 완료 화면과 내 예약 목록 카드·예약 상세의 메뉴 이름 옆에 그 예약의 디자이너 이름이 적은 그대로 보인다', async ({
  page,
  context,
  baseURL,
}) => {
  await signInAs(context, RESERVATION_CUSTOMER, baseURL!);
  const reservation = await upcomingReservationOfC();
  expect(reservation, '시드 고객 C의 시작 전 예정 예약').toBeDefined();
  const { id, paymentId, slotId } = reservation!;
  const before = await slotNames(slotId);
  const designer = await addTestDesigner(before.shopId, DESIGNER);
  await setDesigner(slotId, designer);
  try {
    // 1. 예약 완료(C-405): 결제 뒤 돌아온 결과 화면을 다시 열면(새로고침) 이미 확정된 예약을 그대로 보여 준다
    await page.goto(`/payment/result?paymentId=${encodeURIComponent(paymentId)}`);
    await expect(page.getByRole('heading', { name: '예약이 확정됐어요' })).toBeVisible();
    await expectMenuWithDesigner(
      page.getByRole('region', { name: '예약 내용' }).getByRole('heading', { level: 2 }),
      before.menuName,
    );

    // 2. 내 예약 목록(예정 탭)의 그 예약 카드
    await page.goto('/reservations');
    await expectMenuWithDesigner(page.locator(`a[href="/reservations/${id}"]`), before.menuName);

    // 3. 예약 상세: 맨 위 예약 요약의 메뉴 이름 제목
    await page.goto(`/reservations/${id}`);
    await expectMenuWithDesigner(
      page.getByRole('heading', { level: 2 }).filter({ hasText: DESIGNER }),
      before.menuName,
    );
  } finally {
    await setDesigner(slotId, before);
    await removeTestDesigner(designer.designerId);
  }
});
