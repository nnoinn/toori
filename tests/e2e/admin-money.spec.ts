import { expect, type Locator, type Page, test } from '@playwright/test';

import {
  addAgreedCancelRequest,
  addDispute,
  addEscalatedOptionRequest,
  addMoneyBooking,
  addStuckCustomerCancel,
  addStuckOwnerFaultChange,
  adminActionsOn,
  alertsAbout,
  bundleIntoSettlement,
  markCancelledByCustomer,
  markOptionRefunded,
  type MoneyBooking,
  moneyState,
  removeMoneyBookings,
} from './support/money-booking';
import { fakePortOnePayment, refundInFakePortOne } from './support/portone';
import { signInAs, withDb } from './support/seed';

// 돈이 움직이는 운영자 화면을 끝까지 눌러 본다(3-1 점검, docs/manual-check.md 74~78·81번).
// 계산과 막는 규칙은 서버 테스트가 보므로, 여기서는 규칙이 겹친 예약을 화면에서 처리했을 때 보이는 금액·저장된 기록·
// 포트원에서 돌아간 돈이 서로 같은지 본다. 예약은 테스트마다 샵 L에 하나씩 넣고 지운다(support/money-booking.ts)
const LONG = { id: 'e2e-money-long', name: '어깨 아래 기장', amount: 5000 };
const CLINIC = { id: 'e2e-money-clinic', name: '클리닉', amount: 10000 };
const COUPON = 3000;
const HOUR = 60;
const DAY = 24 * HOUR;
const MINUTE_MS = 60 * 1000;
const KST_MS = 9 * HOUR * MINUTE_MS;

// 앱이 포트원에 보내는 사유(src/server/refunds/refund-payment.ts). 서버 전용 파일이라 가져오지 못해 글자를 적는다
const PG_REASON = {
  customerCancel: '고객 예약 취소',
  ownerFault: '원장님 사정 취소',
  optionSkipped: '하지 않은 옵션',
  optionRequest: (requestId: string) => `받지 않은 옵션 환불 신청 ${requestId}`,
  void: '예약 무효',
} as const;

// 운영자 화면은 PC만 만든다(11/26 nnoinn, #592 3차 폰 크기 실행에서 건너뛴다)
test.skip(({ isMobile }) => isMobile, '운영자 화면은 PC만 만든다');

test.beforeEach(async ({ context, baseURL }) => {
  await removeMoneyBookings();
  await signInAs(context, 'admin-a', baseURL!);
});

test.afterEach(async () => {
  await removeMoneyBookings();
});

test.describe('예약 무효(74번)', () => {
  test('쿠폰을 쓰고 옵션 하나를 이미 돌려준 예약은 남은 돈만 돌려주고 쿠폰도 돌려준다', async ({
    page,
  }) => {
    const booking = await addMoneyBooking({
      startsIn: -3 * HOUR,
      visit: 'visited',
      options: [LONG, CLINIC],
      coupon: COUPON,
    });
    await markOptionRefunded(booking, CLINIC);
    await refundInFakePortOne(booking.paymentId, {
      amount: CLINIC.amount,
      cancellable: booking.paid,
      reason: PG_REASON.optionSkipped,
    });
    const left = booking.paid - CLINIC.amount;

    await openReservation(page, booking);
    const dialog = await openVoid(page);
    await expect(dialog.locator('dd')).toHaveText([
      won(booking.paid),
      won(CLINIC.amount),
      won(left),
      won(COUPON),
    ]);
    await dialog.getByLabel('원장님이 요청한 내용').fill('통화로 전액 환불을 요청함');
    await dialog.getByRole('button', { name: '무효로 하기' }).click();
    await expect(dialog).toBeHidden();
    await expect(card(page, '예약 무효')).toContainText('에 무효로 처리했어요.');

    // 포트원에서 돌아간 돈 = 손님이 낸 돈 전부. 옵션을 돌려준 뒤 남은 돈만 한 번 더 갔다
    expect(await refundedByPortOne(booking)).toEqual([
      { amount: CLINIC.amount, reason: PG_REASON.optionSkipped },
      { amount: left, reason: PG_REASON.void },
    ]);
    expect(await moneyState(booking)).toEqual({
      status: 'completed',
      visitResult: 'visited',
      voided: true,
      cancelActor: null,
      refunds: [
        { reason: 'option_skipped', status: 'done', amount: CLINIC.amount },
        { reason: 'void', status: 'done', amount: left },
      ],
    });
    expect(await couponInUse(booking), '쓴 쿠폰을 돌려줬는지').toBe(false);
    expect(await adminActionsOn(booking.id)).toEqual([
      { action: 'reservation.void', memo: '통화로 전액 환불을 요청함' },
    ]);
    // 손님 알림의 금액도 이번에 돌려준 돈이다
    await expect
      .poll(async () => (await alertsAbout(booking.id)).map((alert) => alert.to))
      .toEqual(['customer', 'owner']);
    expect((await alertsAbout(booking.id))[0].body).toContain(won(left));
  });

  test('노쇼이고 이의제기가 확인 중인 예약도 전부 돌려주고, 이의제기 결론은 저절로 무효가 된다', async ({
    page,
  }) => {
    const booking = await addMoneyBooking({ startsIn: -3 * HOUR, visit: 'no_show' });
    const disputeId = await addDispute(booking, { channel: 'app', type: 'no_show' });

    await openReservation(page, booking);
    const dialog = await openVoid(page);
    await dialog.getByLabel('원장님이 요청한 내용').fill('원장님이 전액 환불에 동의함');
    await dialog.getByRole('button', { name: '무효로 하기' }).click();
    await expect(dialog).toBeHidden();
    await expect(card(page, '예약 무효')).toContainText('에 무효로 처리했어요.');

    expect(await refundedByPortOne(booking)).toEqual([
      { amount: booking.paid, reason: PG_REASON.void },
    ]);
    await page.getByRole('link', { name: '무효 · 이의제기 보기' }).click();
    await expect(page).toHaveURL(`/admin/disputes/${disputeId}`);
    await expect(field(page, '결론')).toHaveText('무효');
    await expect(field(page, '정산')).toHaveText('보류 풀림');
  });

  test('정산서에 묶인 예약은 이유를 보여 주고 무효로 할 수 없다', async ({ page }) => {
    const booking = await addMoneyBooking({ startsIn: -3 * HOUR, visit: 'visited' });
    await bundleIntoSettlement(booking);

    await openReservation(page, booking);
    const dialog = await openVoid(page);
    await expect(dialog.getByRole('alert')).toHaveText(
      '이미 정산에 묶인 예약이라 무효로 할 수 없어요',
    );
    await expect(dialog.getByRole('textbox')).toHaveCount(0);
    await expect(dialog.getByRole('button', { name: '무효로 하기' })).toHaveCount(0);
    expect(await refundedByPortOne(booking)).toEqual([]);
  });
});

test.describe('대신 취소·방문·노쇼(75번)', () => {
  test('원장님 사정 취소 창을 열어 둔 채 서비스가 시작되면 취소하지 않고 이유를 알린다', async ({
    page,
  }) => {
    const booking = await addMoneyBooking({ startsIn: 3 * HOUR });
    await openReservation(page, booking);
    // 시작 전에는 방문·노쇼를 처리할 수 없다
    const visit = card(page, '방문·노쇼');
    await expect(visit).toContainText('원장님 대신 처리할 수 있어요.');
    await expect(visit.getByRole('button')).toHaveCount(0);

    const dialog = await openOwnerFault(page);
    await dialog.getByLabel('사유').fill('원장님이 전화로 요청함');
    await startNow(booking);
    await dialog.getByRole('button', { name: '원장님 사정으로 취소' }).click();
    await expect(dialog.getByRole('alert')).toHaveText(
      '서비스가 시작된 예약은 원장님 사정으로 취소할 수 없어요',
    );
    expect(await refundedByPortOne(booking)).toEqual([]);
    expect(await moneyState(booking)).toMatchObject({ status: 'confirmed', refunds: [] });

    // 다시 열면 취소 대신 방문·노쇼를 처리할 수 있다
    await page.reload();
    await expect(card(page, '취소·환불')).toContainText('시작 뒤 문제는 이의제기로 처리해요.');
    await expect(visit.getByRole('button')).toHaveText(['방문 완료', '노쇼']);
  });

  test('합의 후 취소 요청이 답을 기다릴 때 원장님 사정으로 대신 취소하면 전부 돌려주고 요청은 닫힌다', async ({
    page,
  }) => {
    const booking = await addMoneyBooking({ startsIn: 30 * HOUR });
    await addAgreedCancelRequest(booking);
    await openReservation(page, booking);
    await expect(card(page, '합의 후 취소 요청')).toContainText('손님 답 기다림');

    const dialog = await openOwnerFault(page);
    await dialog.getByLabel('사유').fill('원장님이 전화로 요청함');
    await dialog.getByRole('button', { name: '원장님 사정으로 취소' }).click();
    await expect(dialog).toBeHidden();
    await expect(card(page, '합의 후 취소 요청')).toContainText('답하기 전에 끝남');

    expect(await refundedByPortOne(booking)).toEqual([
      { amount: booking.paid, reason: PG_REASON.ownerFault },
    ]);
    expect(await moneyState(booking)).toEqual({
      status: 'cancelled',
      visitResult: null,
      voided: false,
      cancelActor: 'owner_fault',
      refunds: [{ reason: 'owner_fault', status: 'done', amount: booking.paid }],
    });
  });

  test('합의 후 취소 요청이 답을 기다릴 때 노쇼로 대신 처리하면 요청은 끝나고 돈은 돌아가지 않는다', async ({
    page,
  }) => {
    const booking = await addMoneyBooking({ startsIn: -10 });
    await addAgreedCancelRequest(booking);
    await openReservation(page, booking);

    await card(page, '방문·노쇼').getByRole('button', { name: '노쇼', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: '원장님 대신 노쇼로 처리할까요?' });
    await dialog.getByLabel('사유').fill('원장님이 전화로 요청함');
    await dialog.getByRole('button', { name: '노쇼로 처리' }).click();
    await expect(dialog).toBeHidden();
    await expect(card(page, '방문·노쇼')).toContainText('노쇼 ·');
    await expect(card(page, '합의 후 취소 요청')).toContainText('답하기 전에 끝남');

    expect(await refundedByPortOne(booking)).toEqual([]);
    expect(await moneyState(booking)).toMatchObject({
      status: 'completed',
      visitResult: 'no_show',
      refunds: [],
    });
  });
});

test.describe('카카오톡 이의제기 등록(76번)', () => {
  test('기한이 지난 시각과 앞으로 올 시각은 막고 적은 글은 남기며, 등록한 뒤 뒤로 가면 창이 닫혀 있다', async ({
    page,
  }) => {
    // 영업일 48시간은 긴 연휴가 끼어도 20일을 넘지 않는다
    const booking = await addMoneyBooking({ startsIn: -20 * DAY, visit: 'visited' });
    await openReservation(page, booking);
    const dialog = await openRegister(page);
    await dialog.getByLabel('종류').selectOption({ label: '시작 후 문제' });
    const content = dialog.getByLabel('내용');
    await content.fill('채널에서 시술이 달랐다고 말함');
    const receivedAt = dialog.getByLabel('채널에서 받은 시각(한국 시간)');
    const submit = dialog.getByRole('button', { name: '등록하기' });
    const alert = dialog.getByRole('alert');

    // 처음 값은 지금이라 기한이 지났다
    await submit.click();
    await expect(alert).toContainText('접수 기한이 지난 뒤에 받은 문의라 등록하지 않아요.');
    await expect(alert).toContainText('(접수 기한 ');

    await receivedAt.fill(kstInput(new Date(Date.now() + HOUR * MINUTE_MS)));
    await submit.click();
    await expect(alert).toHaveText('채널에서 받은 시각을 확인해 주세요');
    await expect(content).toHaveValue('채널에서 시술이 달랐다고 말함');

    await receivedAt.fill(kstInput(new Date(booking.startAt.getTime() + 2 * HOUR * MINUTE_MS)));
    await submit.click();
    await expect(page).toHaveURL(/\/admin\/disputes\/[0-9a-f-]+$/);
    await expect(field(page, '경로')).toHaveText('카카오톡 채널로 받아 운영자가 등록');
    await expect(field(page, '정산')).toHaveText('보류 중(결론을 기록하면 풀려요)');

    await page.goBack();
    await expect(page).toHaveURL(`/admin/reservations/${booking.id}`);
    await expect(page.getByRole('link', { name: '확인 중 · 이의제기 보기' })).toBeVisible();
    await expect(page.getByRole('dialog')).toHaveCount(0);
  });

  test('창을 연 사이 손님이 앱으로 접수하면 등록하지 않고 그 이의제기로 갈 수 있다', async ({
    page,
  }) => {
    const booking = await addMoneyBooking({ startsIn: -3 * HOUR, visit: 'visited' });
    await openReservation(page, booking);
    const dialog = await openRegister(page);
    await dialog.getByLabel('종류').selectOption({ label: '시작 후 문제' });
    await dialog.getByLabel('내용').fill('채널에서 시술이 달랐다고 말함');

    const disputeId = await addDispute(booking, { channel: 'app', type: 'after_start' });
    await dialog.getByRole('button', { name: '등록하기' }).click();
    await expect(dialog.getByRole('alert')).toContainText('이미 이의제기가 있는 예약이에요.');
    await dialog.getByRole('link', { name: '그 이의제기 보기' }).click();
    await expect(page).toHaveURL(`/admin/disputes/${disputeId}`);
    await expect(field(page, '경로')).toHaveText('앱에서 손님이 직접 접수');
  });
});

test.describe('이의제기 결론(77번)', () => {
  const OUTCOMES = [
    { label: '노쇼 확정', visit: 'no_show', after: 'no_show' },
    { label: '노쇼 취소(방문으로 바꿈)', visit: 'no_show', after: 'visited' },
    { label: '바꿀 것 없음', visit: 'visited', after: 'visited' },
  ] as const;

  for (const channel of ['app', 'kakao'] as const) {
    for (const { label, visit, after } of OUTCOMES) {
      test(`${channel === 'app' ? '앱' : '카카오톡'}으로 받은 이의제기를 '${label}'(으)로 끝내면 예약과 손님 화면이 그대로 맞는다`, async ({
        page,
        context,
        baseURL,
      }) => {
        const booking = await addMoneyBooking({ startsIn: -3 * HOUR, visit });
        const disputeId = await addDispute(booking, {
          channel,
          type: visit === 'no_show' ? 'no_show' : 'after_start',
        });

        await page.goto(`/admin/disputes/${disputeId}`);
        await expect(field(page, '정산')).toHaveText('보류 중(결론을 기록하면 풀려요)');
        await conclude(page, label);
        await expect(field(page, '결론')).toHaveText(label);
        await expect(field(page, '정산')).toHaveText('보류 풀림');

        expect(await moneyState(booking)).toMatchObject({ visitResult: after, refunds: [] });
        expect(await refundedByPortOne(booking)).toEqual([]);
        // 결론 알림은 보내지 않는다(11/12 결정)
        expect(await alertsAbout(booking.id)).toEqual([]);

        // 손님 화면: 확인을 마쳤다고 보이고, 노쇼 표시는 결론과 같다
        await signInAs(context, 'customer-b', baseURL!);
        await page.goto(`/reservations/${booking.id}`);
        await expect(page.getByText('확인을 마쳤어요.')).toBeVisible();
        await expect(
          page.locator('[data-slot=badge]').filter({ hasText: /^노쇼$/, visible: true }),
        ).toHaveCount(after === 'no_show' ? 1 : 0);
      });
    }
  }
});

test.describe('이의제기에서 원장님 사정 취소로 바꾸기(A-104)', () => {
  const OWNER_FAULT = '원장님 사정 취소로 바꿈';

  test('쿠폰을 쓰고 옵션 하나를 이미 돌려준 예약은 남은 돈만 돌려주고 쿠폰도 돌려준다. 결론은 저절로 기록된다', async ({
    page,
  }) => {
    const booking = await addMoneyBooking({
      startsIn: -3 * HOUR,
      visit: 'visited',
      options: [LONG, CLINIC],
      coupon: COUPON,
    });
    await markOptionRefunded(booking, CLINIC);
    await refundInFakePortOne(booking.paymentId, {
      amount: CLINIC.amount,
      cancellable: booking.paid,
      reason: PG_REASON.optionSkipped,
    });
    const disputeId = await addDispute(booking, { channel: 'app', type: 'after_start' });
    const left = booking.paid - CLINIC.amount;

    await page.goto(`/admin/disputes/${disputeId}`);
    const form = card(page, '결론');
    await form.getByRole('radio', { name: OWNER_FAULT }).check();
    // 메모가 없으면 누를 수 없다
    await expect(form.getByRole('button', { name: '결론 기록' })).toBeDisabled();
    await form.getByLabel('결론 메모').fill('샵이 닫혀 있던 것을 확인함');
    await form.getByRole('button', { name: '결론 기록' }).click();
    const dialog = page.getByRole('dialog', { name: '원장님 사정 취소로 바꿀까요?' });
    await expect(dialog.locator('dd')).toHaveText([
      won(booking.paid),
      won(CLINIC.amount),
      won(left),
      won(COUPON),
      won(3000),
      won(0),
      `${won(5000)}(정산에서 빼요)`,
    ]);
    await dialog.getByRole('button', { name: '원장님 사정 취소로 바꾸기' }).click();
    await expect(dialog).toBeHidden();
    await expect(field(page, '결론')).toHaveText(OWNER_FAULT);
    await expect(field(page, '정산')).toHaveText('보류 풀림');

    expect(await refundedByPortOne(booking)).toEqual([
      { amount: CLINIC.amount, reason: PG_REASON.optionSkipped },
      { amount: left, reason: PG_REASON.ownerFault },
    ]);
    expect(await moneyState(booking)).toEqual({
      status: 'cancelled',
      visitResult: 'visited',
      voided: false,
      cancelActor: 'owner_fault',
      refunds: [
        { reason: 'option_skipped', status: 'done', amount: CLINIC.amount },
        { reason: 'owner_fault', status: 'done', amount: left },
      ],
    });
    expect(await couponInUse(booking), '쓴 쿠폰을 돌려줬는지').toBe(false);
    expect(await adminActionsOn(disputeId)).toEqual([
      { action: 'dispute.owner_fault_cancel', memo: '샵이 닫혀 있던 것을 확인함' },
    ]);
  });

  test('노쇼로 처리한 예약을 바꾸면 운영자 화면에 노쇼가 아니라 취소로 나오고 노쇼 기록은 남는다', async ({
    page,
  }) => {
    const booking = await addMoneyBooking({ startsIn: -3 * HOUR, visit: 'no_show' });
    const disputeId = await addDispute(booking, { channel: 'kakao', type: 'no_show' });
    await page.goto(`/admin/disputes/${disputeId}`);
    const form = card(page, '결론');
    await form.getByRole('radio', { name: OWNER_FAULT }).check();
    await form.getByLabel('결론 메모').fill('샵이 닫혀 있던 것을 확인함');
    await form.getByRole('button', { name: '결론 기록' }).click();
    const dialog = page.getByRole('dialog', { name: '원장님 사정 취소로 바꿀까요?' });
    await dialog.getByRole('button', { name: '원장님 사정 취소로 바꾸기' }).click();
    await expect(field(page, '결론')).toHaveText(OWNER_FAULT);

    await openReservation(page, booking);
    await expect(statusBadges(page, '노쇼')).toHaveCount(0);
    await expect(statusBadges(page, '취소')).not.toHaveCount(0);
    const visit = card(page, '방문·노쇼');
    await expect(visit).toContainText('취소 전 기록: 노쇼');
    await expect(visit.getByRole('button')).toHaveCount(0);

    // 목록에서도 취소로만 찾는다
    for (const [status, found] of [
      ['no_show', 0],
      ['cancelled', 1],
    ] as const) {
      await page.goto(`/admin/reservations?status=${status}&q=${booking.code}`);
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
      await expect(
        page.getByRole('row').filter({ hasText: codeText(booking), visible: true }),
        status,
      ).toHaveCount(found);
    }
    // 샵의 취소 기록은 시작 몇 시간 전 대신 시작한 뒤라고 적는다
    await page.goto(`/admin/shops/${booking.shopId}`);
    await expect(
      page.getByRole('listitem').filter({ hasText: codeText(booking), visible: true }),
    ).toContainText('시작한 뒤 취소');
  });

  test('손님이 먼저 취소한 예약은 이유를 보여 주고 고를 수 없다', async ({ page }) => {
    const booking = await addMoneyBooking({ startsIn: -3 * HOUR });
    await markCancelledByCustomer(booking);
    const disputeId = await addDispute(booking, { channel: 'kakao', type: 'after_start' });

    await page.goto(`/admin/disputes/${disputeId}`);
    const option = card(page, '결론').locator('label').filter({ hasText: OWNER_FAULT });
    await expect(option.getByRole('radio')).toBeDisabled();
    await expect(option).toContainText(
      '손님이 취소한 예약은 바꿀 수 없어요. 원장님이 전액 환불에 동의하면 예약 무효로 처리해 주세요',
    );
  });

  test('상세를 열어 둔 사이 정산서에 묶인 예약은 확인 창이 이유를 보여 주고 바꾸지 않는다', async ({
    page,
  }) => {
    const booking = await addMoneyBooking({ startsIn: -3 * HOUR, visit: 'visited' });
    const disputeId = await addDispute(booking, { channel: 'app', type: 'after_start' });
    await page.goto(`/admin/disputes/${disputeId}`);
    const form = card(page, '결론');
    await form.getByRole('radio', { name: OWNER_FAULT }).check();
    await form.getByLabel('결론 메모').fill('샵이 닫혀 있던 것을 확인함');
    await bundleIntoSettlement(booking);

    await form.getByRole('button', { name: '결론 기록' }).click();
    const dialog = page.getByRole('dialog', { name: '원장님 사정 취소로 바꿀까요?' });
    await expect(dialog.getByRole('alert')).toHaveText('이미 정산에 묶인 예약이라 바꿀 수 없어요');
    await expect(dialog.getByRole('button', { name: '원장님 사정 취소로 바꾸기' })).toHaveCount(0);
    expect(await refundedByPortOne(booking)).toEqual([]);
  });

  test('환불 결과를 기다리는 동안에는 이어서 하는 것만 할 수 있고, 두 번 돌려주지 않는다', async ({
    page,
  }) => {
    const booking = await addMoneyBooking({ startsIn: -3 * HOUR, visit: 'no_show' });
    const disputeId = await addDispute(booking, { channel: 'app', type: 'no_show' });
    // 포트원에서는 이미 돌려줬는데 그 결과를 저장하지 못했다
    await addStuckOwnerFaultChange(booking, disputeId);
    await refundInFakePortOne(booking.paymentId, {
      amount: booking.paid,
      cancellable: booking.paid,
      reason: PG_REASON.ownerFault,
    });

    await page.goto(`/admin/disputes/${disputeId}`);
    const form = card(page, '결론');
    await expect(form.getByRole('status')).toContainText('원장님 사정 취소로 바꾸고 있어요.');
    await expect(form.getByRole('radio')).toHaveCount(0);
    await form.getByRole('button', { name: '이어서 하기' }).click();
    const dialog = page.getByRole('dialog', { name: '원장님 사정 취소로 바꿀까요?' });
    await dialog.getByRole('button', { name: '원장님 사정 취소로 바꾸기' }).click();
    await expect(field(page, '결론')).toHaveText(OWNER_FAULT);
    // 결론 메모는 처음 누를 때 적은 것이다
    await expect(field(page, '메모')).toHaveText('처음 적은 메모');

    expect(await refundedByPortOne(booking)).toEqual([
      { amount: booking.paid, reason: PG_REASON.ownerFault },
    ]);
    expect(await moneyState(booking)).toMatchObject({
      status: 'cancelled',
      cancelActor: 'owner_fault',
      refunds: [{ reason: 'owner_fault', status: 'done', amount: booking.paid }],
    });
  });
});

test.describe('옵션 환불 신청 대신 답하기(78번)', () => {
  test('옵션 하나는 돌려주고 하나는 거절하면 돌려준 옵션 금액만 환불된다', async ({ page }) => {
    const booking = await addMoneyBooking({
      startsIn: -26 * HOUR,
      visit: 'visited',
      options: [LONG, CLINIC],
    });
    const requestId = await addEscalatedOptionRequest(booking, [LONG, CLINIC]);
    await openReservation(page, booking);

    const dialog = await openOptionAnswer(page);
    const submit = dialog.getByRole('button', { name: '답하기' });
    await choose(dialog, LONG, '거절');
    await choose(dialog, CLINIC, '돌려주기');
    await expect(dialog).toContainText(`돌려줄 옵션 금액 ${won(CLINIC.amount)}.`);
    await dialog.getByLabel('처리 사유').fill('원장님과 통화함');
    // 거절이 있으면 손님에게 보일 거절 사유까지 적어야 한다
    await expect(submit).toBeDisabled();
    await dialog.getByLabel('거절 사유').fill('기장 추가 시술을 한 것을 확인했어요');
    await submit.click();
    await expect(dialog).toBeHidden();

    const requests = card(page, '옵션 환불 신청');
    await expect(requests).toContainText('운영자가 답함');
    await expect(requests.getByRole('listitem').filter({ hasText: /^어깨 아래/ })).toContainText(
      '거절',
    );
    await expect(requests.getByRole('listitem').filter({ hasText: /^클리닉/ })).toContainText(
      '돌려줌',
    );
    expect(await refundedByPortOne(booking)).toEqual([
      { amount: CLINIC.amount, reason: PG_REASON.optionRequest(requestId) },
    ]);
    expect((await moneyState(booking)).refunds).toEqual([
      { reason: 'option_skipped', status: 'done', amount: CLINIC.amount },
    ]);
  });

  test('노쇼이고 이의제기도 있으면 안내대로 결론을 먼저 내리고 돌아와 옵션을 돌려줄 수 있다', async ({
    page,
  }) => {
    const booking = await addMoneyBooking({
      startsIn: -26 * HOUR,
      visit: 'no_show',
      options: [CLINIC],
    });
    const requestId = await addEscalatedOptionRequest(booking, [CLINIC]);
    await addDispute(booking, { channel: 'app', type: 'no_show' });
    await openReservation(page, booking);

    // 1. 노쇼라 돌려줄 수 없고, 방문으로 바꾸려면 이의제기 결론을 먼저 내리라고 한다
    const blocked = await openOptionAnswer(page);
    await expect(option(blocked, CLINIC).getByLabel('돌려주기')).toBeDisabled();
    await expect(blocked).toContainText('먼저 [방문으로 바꾸기]를 눌러 주세요.');
    await blocked.getByRole('button', { name: '취소' }).click();
    const visit = card(page, '방문·노쇼');
    await expect(visit).toContainText('이의제기 결론(노쇼 취소)으로 처리해 주세요');
    await expect(visit.getByRole('button')).toHaveCount(0);

    // 2. 이의제기에서 노쇼를 취소하고 예약으로 돌아온다
    await page.getByRole('link', { name: '확인 중 · 이의제기 보기' }).click();
    await conclude(page, '노쇼 취소(방문으로 바꿈)');
    await expect(field(page, '정산')).toHaveText('보류 풀림');
    await field(page, '예약').getByRole('link').click();
    await expect(page).toHaveURL(`/admin/reservations/${booking.id}`);
    await expect(card(page, '방문·노쇼')).toContainText('방문 완료 ·');

    // 3. 이제 돌려줄 수 있다
    const dialog = await openOptionAnswer(page);
    await choose(dialog, CLINIC, '돌려주기');
    await dialog.getByLabel('처리 사유').fill('방문한 것을 확인함');
    await dialog.getByRole('button', { name: '답하기' }).click();
    await expect(dialog).toBeHidden();
    await expect(card(page, '옵션 환불 신청')).toContainText('운영자가 답함');
    expect(await refundedByPortOne(booking)).toEqual([
      { amount: CLINIC.amount, reason: PG_REASON.optionRequest(requestId) },
    ]);
  });
});

test.describe('결제·환불 확인의 [다시 시도](81번)', () => {
  test('포트원에서 이미 돌려준 취소는 다시 돌려주지 않고 끝내며 목록에서 빠진다', async ({
    page,
  }) => {
    const booking = await addMoneyBooking({ startsIn: 30 * HOUR });
    const refundAmount = Math.floor((booking.paid * 70) / 100);
    await addStuckCustomerCancel(booking, { refundAmount, penaltyRate: 30 });
    await refundInFakePortOne(booking.paymentId, {
      amount: refundAmount,
      cancellable: booking.paid,
      reason: PG_REASON.customerCancel,
    });

    await retry(page, booking, '포트원 환불을 확인하고 취소를 끝냈어요');
    expect(await refundedByPortOne(booking), '돈은 한 번만 돌아간다').toEqual([
      { amount: refundAmount, reason: PG_REASON.customerCancel },
    ]);
    expect(await moneyState(booking)).toMatchObject({
      status: 'cancelled',
      cancelActor: 'customer',
      refunds: [{ reason: 'customer_cancel', status: 'done', amount: refundAmount }],
    });
  });

  test('포트원에 환불이 없으면 돈을 보내지 않고 예약을 그대로 두며 목록에서 빠진다', async ({
    page,
  }) => {
    const booking = await addMoneyBooking({ startsIn: 30 * HOUR });
    await addStuckCustomerCancel(booking, {
      refundAmount: Math.floor((booking.paid * 70) / 100),
      penaltyRate: 30,
    });

    await retry(page, booking, '포트원에 환불이 없어서 진행 표시만 지웠어요.');
    expect(await refundedByPortOne(booking)).toEqual([]);
    expect(await moneyState(booking)).toMatchObject({ status: 'confirmed', refunds: [] });
  });
});

/** 화면의 금액 모양 */
function won(amount: number): string {
  return `${amount.toLocaleString('ko-KR')}원`;
}

/** 받은 시각 칸에 넣는 한국 시각 "YYYY-MM-DDTHH:mm" */
function kstInput(date: Date): string {
  return new Date(date.getTime() + KST_MS).toISOString().slice(0, 16);
}

/** 제목이 이것인 카드 */
function card(page: Page, title: string): Locator {
  return page.locator('[data-slot=card]').filter({
    has: page.locator('[data-slot=card-title]').getByText(title, { exact: true }),
    visible: true,
  });
}

/** 이름(dt)이 이것인 칸의 값(dd) */
function field(page: Page, label: string): Locator {
  return page
    .locator('dt')
    .filter({ visible: true })
    .getByText(label, { exact: true })
    .locator('xpath=following-sibling::dd[1]');
}

async function openReservation(page: Page, booking: MoneyBooking) {
  await page.goto(`/admin/reservations/${booking.id}`);
  await expect(card(page, '결제')).toContainText(booking.paymentId);
}

async function openVoid(page: Page): Promise<Locator> {
  await card(page, '예약 무효').getByRole('button', { name: '예약 무효' }).click();
  const dialog = page.getByRole('dialog', { name: '이 예약을 무효로 할까요?' });
  await expect(dialog).toBeVisible();
  return dialog;
}

async function openOwnerFault(page: Page): Promise<Locator> {
  await card(page, '취소·환불').getByRole('button', { name: '원장님 사정으로 취소' }).click();
  return page.getByRole('dialog', { name: '원장님 대신 원장님 사정으로 취소할까요?' });
}

async function openRegister(page: Page): Promise<Locator> {
  await card(page, '이의제기').getByRole('button', { name: '이의제기 등록' }).click();
  return page.getByRole('dialog', { name: '카카오톡 채널로 받은 이의제기 등록' });
}

async function openOptionAnswer(page: Page): Promise<Locator> {
  await card(page, '옵션 환불 신청').getByRole('button', { name: '답하기' }).click();
  return page.getByRole('dialog', { name: '옵션 환불 신청에 답할까요?' });
}

function option(dialog: Locator, { name, amount }: { name: string; amount: number }): Locator {
  return dialog.getByRole('group', { name: `${name} ${won(amount)}` });
}

async function choose(
  dialog: Locator,
  target: { name: string; amount: number },
  answer: '돌려주기' | '거절',
) {
  await option(dialog, target).getByLabel(answer).check();
}

/** 예약번호를 화면처럼 4자리씩 끊는다 */
function codeText(booking: MoneyBooking): string {
  return booking.code.replace(/(\d{4})(?=\d)/g, '$1-');
}

/** 화면에 보이는 상태 배지 가운데 이름이 이것인 것 */
function statusBadges(page: Page, label: string): Locator {
  return page
    .locator('[data-slot=badge]')
    .filter({ hasText: new RegExp(`^${label}$`), visible: true });
}

/** 이의제기 상세에서 결론을 고르고 메모를 적어 기록한다. 무효는 여기서 고를 수 없고 환불 예외는 없는 것도 본다 */
async function conclude(page: Page, label: string) {
  const form = card(page, '결론');
  await expect(form.getByRole('radio', { name: /^무효/ })).toBeDisabled();
  await expect(form.getByRole('radio', { name: /^환불 예외/ })).toHaveCount(0);
  await form.locator('label').filter({ hasText: label }).getByRole('radio').check();
  await form.getByLabel('결론 메모').fill('원장님과 통화해서 확인함');
  await form.getByRole('button', { name: '결론 기록' }).click();
  const dialog = page.getByRole('dialog', { name: `‘${label}’로 결론을 기록할까요?` });
  await dialog.getByRole('button', { name: '기록하기' }).click();
  await expect(dialog).toBeHidden();
}

/** '끝나지 않은 환불' 목록에서 이 예약을 [다시 시도]하고, 결과를 보고 닫으면 목록에서 빠지는지 본다 */
async function retry(page: Page, booking: MoneyBooking, result: string) {
  await page.goto('/admin/payment-issues');
  const code = codeText(booking);
  const row = page.locator('#stuck-cancels').getByRole('row').filter({ hasText: code });
  await row.getByRole('button', { name: '다시 시도' }).click();
  const dialog = page.getByRole('dialog', { name: `예약 ${code}의 환불을 다시 정리할까요?` });
  await dialog.getByLabel('사유').fill('손님 문의로 확인');
  await dialog.getByRole('button', { name: '다시 시도' }).click();
  await expect(dialog.getByRole('status')).toContainText(result);
  await dialog.getByRole('button', { name: '닫기' }).first().click();
  await expect(dialog).toBeHidden();
  await expect(row).toHaveCount(0);
}

/** 포트원에서 실제로 돌아간 돈(차례대로) */
async function refundedByPortOne(booking: MoneyBooking) {
  const payment = await fakePortOnePayment(booking.paymentId);
  return payment?.cancellations.map(({ totalAmount, reason }) => ({ amount: totalAmount, reason }));
}

async function couponInUse(booking: MoneyBooking): Promise<boolean> {
  return withDb(async (sql) => {
    const [row] = await sql<{ used: boolean }[]>`
      select used_order_id is not null as used from coupons where id = ${booking.couponId}`;
    return row.used;
  });
}

/** 화면을 열어 둔 사이 서비스 시작 시각이 막 지난 것으로 만든다 */
async function startNow(booking: MoneyBooking) {
  await withDb(
    (sql) => sql`
      update slots
      set start_at = now() - interval '1 minute', end_at = now() + interval '59 minutes'
      where id = ${booking.slotId}`,
  );
}
