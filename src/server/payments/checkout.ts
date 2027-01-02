'use server';

// 예약·결제 (C-401~C-406, C-404, X-201, X-304, 연결 #8, #121). 매물 상세 '예약하기', 예약 확인 화면(/checkout/[slotId]),
// 결제 뒤 돌아오는 화면(/payment/result)에서 부른다(정찬형 J10·J11). 화면에서는 '@/server/payments/checkout'에서 가져온다.
//
// 모두 진짜다: 10분 홀딩(W10), 결제 대기 주문(W11 ①), 포트원 결제 조회와 예약 확정(W11 ②), 쿠폰 적용(C-407, #300),
// 추가 요금 옵션 고르기(S-111 ②, #659: 고른 옵션은 할인 없이 정가로 판매가와 함께 결제하고 주문에 복사한다).
// 결제는 됐는데 확정할 수 없는 경우(홀딩 시간이 지난 뒤 결제, 금액 다름, 팔림)는 포트원에서 자동 취소한다(W12, autoCancelled: true).
// 진짜 결제로 만들기 어려운 실패 화면은 로컬에서 DEV_FAKE_PAYMENT_FAILURE로 흉내 낸다
// 서비스 점검(A-117) 중에는 새 홀딩(holdSlot)과 결제 시작(startPayment)만 막는다. 이미 결제한 건의 확인(confirmPayment)은 열어 둔다

import { headers } from 'next/headers';
import { z } from 'zod';

import { getDb } from '@/db';
import { normalizePhone } from '@/lib/phone';
import { getRequestNow } from '@/lib/request-time';
import { ok } from '@/lib/result';
import { requireCustomer } from '@/server/auth';
import { customerNameSchema } from '@/server/auth/customer-name';
import { readMyCoupon } from '@/server/coupons/coupon-store';
import { couponBlockReason } from '@/server/coupons/rules';
import { isNewCustomer } from '@/server/customers';
import { getHoldPause, getPaymentPause, maintenanceFail } from '@/server/maintenance';
import { notifyKeptWindowSlotsReleased } from '@/server/notifications/alerts';

import { bookingAmountOf, calcPaymentAmount } from './amount';
import { isMyActiveHold } from './checkout-rules';
import { type CheckoutSlot, readCheckoutSlot, readCustomerContact } from './checkout-store';
import { type MyOrder, readMyOrder } from './confirm-store';
import { devFakeFailure } from './dev-fake-failure';
import {
  autoCancelFail,
  type PaymentError,
  type PaymentResult,
  paymentFail,
  toUnconfirmedCode,
  unconfirmedFail,
} from './errors';
import { acquireHold, readMyActiveHold, releaseMyHold } from './hold-store';
import { optionIdsSchema, type PickedOptions, pickExtraOptions } from './options';
import { type Booker, createPendingOrder, newPaymentId } from './order-store';
import { getPortOnePayment } from './portone';
import { autoCancelOrder, recordFailedPayment, settlePaidOrder } from './settle-order';
import type {
  ActiveHold,
  CheckoutAmount,
  ConfirmedReservation,
  HoldInfo,
  MyHold,
  PaymentRequest,
} from './types';

const slotIdSchema = z.uuid();
const couponIdSchema = z.uuid();

/** 내가 홀딩 중인 매물. 홀딩한 적이 없거나 다른 고객이면 NOT_HOLDER, 내 홀딩이 끝났으면 HOLD_EXPIRED */
async function readMyHeldSlot(
  slotId: string,
  customerId: string,
  now: Date,
): Promise<{ ok: true; slot: CheckoutSlot } | { ok: false; error: PaymentError }> {
  if (!slotIdSchema.safeParse(slotId).success) return paymentFail('NOT_HOLDER');
  const slot = await readCheckoutSlot(slotId);
  if (!slot || slot.holdCustomerId !== customerId) return paymentFail('NOT_HOLDER');
  if (!isMyActiveHold(slot, customerId, now)) return paymentFail('HOLD_EXPIRED');
  return { ok: true, slot };
}

/**
 * 고른 옵션 id(S-111 ②)를 이 매물의 지금 옵션 줄로 바꾼다. 안 보내면(undefined) 옵션 없음.
 * 모양이 틀리거나 매물에 없는 id, 같은 id 두 번, 같은 묶음 둘 이상이면 INVALID_OPTIONS
 */
function resolveOptions(
  slot: CheckoutSlot,
  optionIds: readonly string[] | undefined,
): { ok: true; picked: PickedOptions } | { ok: false; error: PaymentError } {
  const parsed = optionIdsSchema.safeParse(optionIds ?? []);
  const picked = parsed.success ? pickExtraOptions(slot.extraOptions, parsed.data) : null;
  return picked ? { ok: true, picked } : paymentFail('INVALID_OPTIONS');
}

/**
 * 고른 쿠폰을 확인하고 뺄 금액을 정한다(C-407, #300). 안 고르면(null·없음) 0.
 * 내 쿠폰이 아니면 COUPON_NOT_FOUND, 쓴 쿠폰 COUPON_USED, 기한 지남 COUPON_EXPIRED,
 * 예약 금액(판매가 + 고른 옵션) − 쿠폰이 최소 결제 금액 미만이면 COUPON_NOT_APPLICABLE
 */
async function resolveCoupon(
  couponId: string | null | undefined,
  input: { customerId: string; bookingAmount: number; now: Date },
): Promise<
  { ok: true; couponId: string | null; couponAmount: number } | { ok: false; error: PaymentError }
> {
  if (couponId === null || couponId === undefined) {
    return { ok: true, couponId: null, couponAmount: 0 };
  }
  const coupon = couponIdSchema.safeParse(couponId).success
    ? await readMyCoupon(getDb(), { couponId, customerId: input.customerId })
    : null;
  const blocked = couponBlockReason(coupon, input);
  if (blocked || !coupon) return paymentFail(blocked ?? 'COUPON_NOT_FOUND');
  return { ok: true, couponId, couponAmount: coupon.amount };
}

function holdInfo(slotId: string, holdExpiresAt: Date, now: Date): HoldInfo {
  return { slotId, holdExpiresAt: holdExpiresAt.toISOString(), serverNow: now.toISOString() };
}

/**
 * '예약하기'(C-404). 이 매물을 10분 홀딩한다. 한 사람은 동시에 1개만, 두 사람이 동시에 눌러도 한 명만.
 * 이미 내가 홀딩한 같은 매물이면 그 홀딩을 그대로 돌려준다(시간을 늘리지 않는다).
 * 서비스 점검 중이거나 예약한 점검 시작 10분 전부터는 새로 홀딩하지 않는다(MAINTENANCE). 다른 매물을 홀딩 중이어도 같다
 */
export async function holdSlot(slotId: string): Promise<PaymentResult<HoldInfo>> {
  const auth = await requireCustomer();
  if (!auth.ok) return auth;
  const id = slotIdSchema.safeParse(slotId);
  if (!id.success) return paymentFail('SLOT_NOT_AVAILABLE');
  const switched = devFakeFailure('holdSlot', { slotId: id.data });
  if (switched) return switched;

  const { customerId } = auth.data;
  const now = await getRequestNow();
  const pause = await getHoldPause(now);
  // 지금 누른 매물을 이미 홀딩 중이면 그 홀딩을 돌려받을 뿐이라 막지 않는다. 다른 매물을 홀딩 중이면 ALREADY_HOLDING보다 점검을 먼저
  // 알린다: [취소 후 예약하기]를 누르면 결제 중이던 매물만 풀리고 이 매물은 점검으로 막혀 둘 다 잃는다(#1053)
  if (pause && (await readMyActiveHold(getDb(), { customerId, now }))?.slotId !== id.data) {
    return maintenanceFail(pause, now);
  }
  const outcome = await getDb().transaction((tx) =>
    acquireHold(tx, { slotId: id.data, customerId, now }),
  );
  if (!outcome.ok) {
    return outcome.code === 'ALREADY_HOLDING'
      ? paymentFail('ALREADY_HOLDING', { heldSlotId: outcome.heldSlotId })
      : paymentFail(outcome.code);
  }
  return ok(holdInfo(id.data, outcome.holdExpiresAt, now));
}

/**
 * 예약 확인 화면의 '취소'. 내 홀딩을 바로 푼다. 이미 풀렸거나 내 홀딩이 아니어도 성공(두 번 눌러도 된다).
 * 시간대 안에서 만든 칸은 바로 닫혀서 그 시간이 다시 열린다(#308 ③)
 */
export async function releaseHold(slotId: string): Promise<PaymentResult<null>> {
  const auth = await requireCustomer();
  if (!auth.ok) return auth;
  const id = slotIdSchema.safeParse(slotId);
  if (!id.success) return ok(null);

  const db = getDb();
  const now = await getRequestNow();
  // 풀기와 홀딩 기록(X-305)의 그만둠을 한 번에 남긴다
  const released = await db.transaction((tx) =>
    releaseMyHold(tx, { slotId: id.data, customerId: auth.data.customerId, now }),
  );
  // 원장님이 마감할 때 결제 중이라 남긴 시간대 칸이었으면 닫혔다고 알린다(그런 칸이 아니면 보내지 않는다, #308 ③-2)
  if (released) notifyKeptWindowSlotsReleased(db, [id.data]);
  return ok(null);
}

/**
 * 지금 내 홀딩(한 사람은 동시에 하나, C-404). 고객 화면의 결제 중 칩·알약(#363, 11/23 시안 A)이 화면을 옮길 때마다
 * 주소(/api/holds/mine)로 묻는다(askServer, SHOW-56).
 * 둘러보는 화면마다 부르므로 로그인 안 함·원장님 모드·고객 계정 없음도 오류가 아니라 null이다. 홀딩이 없거나 끝났어도 null.
 * [취소]는 releaseHold(slotId)를 쓴다
 */
export async function getMyActiveHold(): Promise<PaymentResult<ActiveHold | null>> {
  const auth = await requireCustomer();
  if (!auth.ok) return ok(null);
  const now = await getRequestNow();
  const hold = await readMyActiveHold(getDb(), { customerId: auth.data.customerId, now });
  if (!hold) return ok(null);
  return ok({
    ...holdInfo(hold.slotId, hold.holdExpiresAt, now),
    shopName: hold.shopName,
    menuName: hold.menuName,
    startAt: hold.startAt.toISOString(),
  });
}

/**
 * 예약 확인 화면(서버 렌더링)이 내 홀딩과 결제 금액을 읽는다. 내 홀딩이 아니거나 끝났으면 null(상세로 돌려보낸다).
 * 읽기만 하므로 Server Component에서 불러도 된다(<Suspense> 안)
 */
export async function getMyHold(slotId: string): Promise<PaymentResult<MyHold | null>> {
  const auth = await requireCustomer();
  if (!auth.ok) return auth;
  const id = slotIdSchema.safeParse(slotId);
  if (!id.success) return ok(null);

  const now = await getRequestNow();
  const slot = await readCheckoutSlot(id.data);
  if (!slot?.holdExpiresAt || !isMyActiveHold(slot, auth.data.customerId, now)) return ok(null);
  // 쿠폰·옵션을 고르기 전 금액. 결제 시작과 같은 함수로 계산한다
  return ok({
    ...holdInfo(slot.slotId, slot.holdExpiresAt, now),
    ...calcPaymentAmount({ salePrice: slot.salePrice }),
    extraOptions: slot.extraOptions,
  });
}

/**
 * 예약 확인 화면에서 쿠폰이나 추가 요금 옵션을 고르거나 바꿀 때마다 부른다(C-407 #300, S-111 ②). 금액은 화면에서 계산하지 않고 이 값을 그대로 보여준다.
 * couponId가 null이면 쿠폰 없이. 쿠폰 실패(COUPON_*)면 화면은 쿠폰 목록을 다시 불러오고 '쓰지 않음'으로 돌린다.
 * optionIds는 고른 옵션 id(getMyHold의 extraOptions). 안 보내거나 빈 목록이면 옵션 없음. INVALID_OPTIONS면 화면은 고른 옵션을 비우고 getMyHold를 다시 불러온다
 */
export async function previewCheckoutAmount(input: {
  slotId: string;
  couponId: string | null;
  optionIds?: string[];
}): Promise<PaymentResult<CheckoutAmount>> {
  const auth = await requireCustomer();
  if (!auth.ok) return auth;
  const switched = devFakeFailure('previewCheckoutAmount', { slotId: input?.slotId });
  if (switched) return switched;

  const { customerId } = auth.data;
  const now = await getRequestNow();
  const held = await readMyHeldSlot(input?.slotId, customerId, now);
  if (!held.ok) return held;
  const { salePrice } = held.slot;
  const options = resolveOptions(held.slot, input?.optionIds);
  if (!options.ok) return options;
  const { optionsAmount } = options.picked;
  const bookingAmount = bookingAmountOf({ salePrice, optionsAmount });
  const coupon = await resolveCoupon(input?.couponId, { customerId, bookingAmount, now });
  if (!coupon.ok) return coupon;
  return ok(calcPaymentAmount({ salePrice, optionsAmount, couponAmount: coupon.couponAmount }));
}

const startSchema = z.object({
  slotId: z.string(),
  refundPolicyAgreed: z.boolean(),
  bookerInfoAgreed: z.boolean(),
  couponId: z.string().nullable().optional(),
  // 모양은 resolveOptions가 본다(틀리면 INVALID_OPTIONS)
  optionIds: z.array(z.string()).optional(),
  // 내용은 resolveBooker가 본다(틀리면 INVALID_BOOKER)
  booker: z.object({ name: z.string(), phone: z.string() }).optional(),
});

/**
 * 주문에 남길 예약자(#1248). 이 예약만 다른 사람으로 적었으면 그 이름·번호를 확인하고(가입·내 정보와 같은 규칙), 계정은 바꾸지 않는다.
 * 보내지 않으면 지금 계정의 이름·연락처다. 나중에 계정의 값을 바꿔도 이 예약의 예약자는 그대로다
 */
async function resolveBooker(
  input: { name: string; phone: string } | undefined,
  customerId: string,
): Promise<{ ok: true; booker: Booker } | { ok: false; error: PaymentError }> {
  if (input) {
    const name = customerNameSchema.safeParse(input.name);
    const phone = normalizePhone(input.phone, 'mobile');
    if (!name.success || !phone) return paymentFail('INVALID_BOOKER');
    return { ok: true, booker: { name: name.data, phone } };
  }
  const account = await readCustomerContact(customerId);
  if (!account?.phone) return paymentFail('PHONE_REQUIRED');
  return { ok: true, booker: { name: account.name, phone: account.phone } };
}

/**
 * '결제하기'(C-402·C-403). 결제 버튼 위 필수 동의 2개를 받고, 결제 대기 주문을 저장한 뒤 PortOne.requestPayment에 넣을 값을 돌려준다.
 * 쿠폰을 골랐으면 couponId를 같이 보낸다(C-407). 서버가 쿠폰을 다시 확인하고 쿠폰을 뺀 금액으로 주문을 저장한다. 쿠폰은 결제를 확정할 때 '사용됨'이 된다.
 * 추가 요금 옵션을 골랐으면 optionIds를 같이 보낸다(S-111 ②). 서버가 매물의 지금 옵션으로 다시 확인하고, 고른 줄을 주문에 그대로 복사한다.
 * 예약자(#1248)를 booker로 보내면 그 이름·번호를 이 예약에만 남긴다. 보내지 않으면 계정의 값을 남긴다. 예약한 샵은 이 값을 본다.
 * 같은 홀딩 안에서 다시 불러도 되고(결제창을 닫은 뒤, D12), 부를 때마다 새 결제 번호·새 주문을 만든다.
 * 서비스 점검 중이면 주문을 만들지 않고 MAINTENANCE(예약한 점검의 시작 전 10분은 홀딩 중인 손님이 결제를 끝내게 열어 둔다)
 */
export async function startPayment(input: {
  slotId: string;
  refundPolicyAgreed: true;
  bookerInfoAgreed: true;
  /** 고른 쿠폰. 안 쓰면 null 또는 생략 */
  couponId?: string | null;
  /** 고른 추가 요금 옵션 id. 안 고르면 빈 목록 또는 생략 */
  optionIds?: string[];
  /** 예약자 이름과 휴대폰 번호. 화면에 보이는 두 칸을 같이 보낸다. 안 보내면 계정의 값 */
  booker?: { name: string; phone: string };
}): Promise<PaymentResult<PaymentRequest>> {
  const auth = await requireCustomer();
  if (!auth.ok) return auth;
  const parsed = startSchema.safeParse(input);
  if (!parsed.success) return paymentFail('INVALID_INPUT');
  const { slotId, refundPolicyAgreed, bookerInfoAgreed, couponId, optionIds } = parsed.data;
  if (!refundPolicyAgreed || !bookerInfoAgreed) return paymentFail('CONSENT_REQUIRED');
  const switched = devFakeFailure('startPayment', { slotId });
  if (switched) return switched;

  const { customerId } = auth.data;
  const now = await getRequestNow();
  const pause = await getPaymentPause(now);
  if (pause) return maintenanceFail(pause, now);
  const held = await readMyHeldSlot(slotId, customerId, now);
  if (!held.ok) return held;
  const { slot } = held;
  const resolved = await resolveBooker(parsed.data.booker, customerId);
  if (!resolved.ok) return resolved;
  // 신규 고객 전용은 결제 직전에 다시 확인한다(그 사이 다른 예약으로 이력이 생겼을 수 있다)
  if (slot.newCustomerOnly && !(await isNewCustomer(customerId, slot.shopId))) {
    return paymentFail('NEW_CUSTOMER_ONLY');
  }
  const options = resolveOptions(slot, optionIds);
  if (!options.ok) return options;
  const { optionsAmount } = options.picked;
  const bookingAmount = bookingAmountOf({ salePrice: slot.salePrice, optionsAmount });
  const coupon = await resolveCoupon(couponId, { customerId, bookingAmount, now });
  if (!coupon.ok) return coupon;
  const origin = (await headers()).get('origin');
  const storeId = process.env.NEXT_PUBLIC_PORTONE_STORE_ID;
  const channelKey = process.env.NEXT_PUBLIC_PORTONE_CHANNEL_KEY;
  if (!origin || !storeId || !channelKey) {
    if (!storeId || !channelKey)
      console.error('[payments] 포트원 Store ID·채널 키가 없어요(.env.local)');
    return paymentFail('PAYMENT_UNAVAILABLE');
  }

  const amount = calcPaymentAmount({
    salePrice: slot.salePrice,
    optionsAmount,
    couponAmount: coupon.couponAmount,
  });
  const paymentId = newPaymentId();
  await createPendingOrder(getDb(), {
    paymentId,
    slotId,
    customerId,
    booker: resolved.booker,
    salePrice: amount.salePrice,
    extraOptions: options.picked.options,
    optionsAmount: amount.optionsAmount,
    couponId: coupon.couponId,
    couponAmount: amount.couponAmount,
    amount: amount.amount,
    agreedAt: now,
  });
  return ok({
    storeId,
    channelKey,
    paymentId,
    orderName: `${slot.shopName} ${slot.menuName}`,
    totalAmount: amount.amount,
    currency: 'CURRENCY_KRW',
    redirectUrl: `${origin}/payment/result`,
  });
}

const confirmSchema = z.object({
  paymentId: z.string().min(1).max(200),
  code: z.string().optional(),
  message: z.string().optional(),
});

/**
 * 결제 뒤 돌아온 화면(/payment/result)에서 부른다. 복귀 주소의 paymentId(실패하면 code·message도)를 그대로 넘긴다.
 * 브라우저가 보낸 결과는 믿지 않고 포트원에 결제를 물어본 뒤, 결제 완료·금액이 맞으면 예약을 확정한다.
 * 새로고침으로 다시 불러도 같은 결과다. 화면이 열린 뒤 'use client' 컴포넌트에서 한 번 부른다(서버 렌더링 중에는 부르지 않는다)
 */
export async function confirmPayment(input: {
  paymentId: string;
  code?: string;
  message?: string;
}): Promise<PaymentResult<ConfirmedReservation>> {
  const auth = await requireCustomer();
  if (!auth.ok) return auth;
  const parsed = confirmSchema.safeParse(input);
  if (!parsed.success) return paymentFail('PAYMENT_NOT_FOUND');
  const { paymentId, code } = parsed.data;
  const { customerId } = auth.data;

  const db = getDb();
  const order = await readMyOrder(db, paymentId, customerId);
  const now = await getRequestNow();
  /** 결제가 안 됐을 때 예약 확인 화면으로 돌아가 다시 결제할 수 있는지(D12) */
  const notPaid = async (failure: 'PAYMENT_CANCELLED' | 'PAYMENT_FAILED') => {
    const slot = order ? await readCheckoutSlot(order.slotId) : null;
    const holdActive = slot !== null && isMyActiveHold(slot, customerId, now);
    return paymentFail(failure, { slotId: order?.slotId, holdActive });
  };

  const switched = devFakeFailure('confirmPayment', { slotId: order?.slotId, holdActive: true });
  if (switched) return switched;
  if (!order) return paymentFail('PAYMENT_NOT_FOUND');

  // 확정하지 못했는데 취소를 끝내지 못한 주문은 여기서 다시 취소한다(새로고침)
  if (order.status === 'paid') {
    const code = toUnconfirmedCode(order.failureCode);
    return (await autoCancelOrder(db, { orderId: order.orderId, paymentId }, now))
      ? autoCancelFail(code)
      : unconfirmedFail(code);
  }

  // 이미 결과가 정해진 주문(새로고침, 웹훅이 먼저 처리)
  const settled = settledResult(order);
  if (settled) return settled;

  const lookup = await getPortOnePayment(paymentId);
  if (!lookup.ok) {
    // not_found: 결제창까지 가지 않았다(결제창을 열기 전에 닫음 등). 주문은 결제 대기로 둔다
    return lookup.reason === 'not_found'
      ? notPaid('PAYMENT_CANCELLED')
      : paymentFail('PAYMENT_CHECK_UNAVAILABLE');
  }
  const payment = lookup.payment;
  switch (payment.status) {
    case 'PAID':
      break;
    case 'READY':
      // 실패로 적힌 뒤 결제창만 다시 열었거나, 정리 작업이 결제 안 함으로 둔 주문이다. 적혀 있던 결과대로 답한다
      if (order.status === 'failed') return notPaid(notPaidCode(order.pgStatus, order.failureCode));
      // 결제창에서 결제하지 않고 돌아왔다(code가 붙어 옴). code가 없으면 아직 진행 중으로 본다
      return code ? notPaid('PAYMENT_CANCELLED') : paymentFail('PAYMENT_PENDING');
    case 'PENDING':
    case 'VIRTUAL_ACCOUNT_ISSUED':
      return paymentFail('PAYMENT_PENDING');
    case 'FAILED':
    case 'CANCELLED':
    case 'PARTIAL_CANCELLED': {
      await recordFailedPayment(db, order.orderId, payment);
      return notPaid(notPaidCode(payment.status, payment.failureCode));
    }
    default:
      console.error('[payments] 알 수 없는 포트원 결제 상태:', payment.status);
      return paymentFail('PAYMENT_CHECK_UNAVAILABLE');
  }

  const settledNow = await settlePaidOrder(
    db,
    { orderId: order.orderId, paymentId, amount: order.amount },
    payment,
    now,
  );
  if (!settledNow.ok) {
    return settledNow.autoCancelled
      ? autoCancelFail(settledNow.code)
      : unconfirmedFail(settledNow.code);
  }
  return ok({
    reservationId: settledNow.reservationId,
    reservationCode: settledNow.reservationCode,
  });
}

/** 고객이 결제창에서 직접 취소·닫음을 뜻하는 결제사 코드(토스페이먼츠) */
const CUSTOMER_CANCEL_CODES: readonly string[] = ['PAY_PROCESS_CANCELED'];

/**
 * 결제가 안 된 것을 실패로 알릴지 취소로 알릴지.
 * 고객이 결제창을 닫아도 포트원은 FAILED로 둔다(11/1 실제 테스트 결제에서 확인). 그때는 '취소'로 알린다
 */
function notPaidCode(
  pgStatus: string | null,
  failureCode: string | null,
): 'PAYMENT_FAILED' | 'PAYMENT_CANCELLED' {
  const cancelled = failureCode !== null && CUSTOMER_CANCEL_CODES.includes(failureCode);
  return pgStatus === 'FAILED' && !cancelled ? 'PAYMENT_FAILED' : 'PAYMENT_CANCELLED';
}

/**
 * 결과가 이미 정해진 주문의 답. 결제 대기와 실패면 null(포트원에 물어본다).
 * 실패로 적힌 주문도 같은 결제 번호로 다시 시도해 결제됐을 수 있다(#1023 서-5)
 */
function settledResult(order: MyOrder): PaymentResult<ConfirmedReservation> | null {
  switch (order.status) {
    case 'confirmed':
      return order.reservation ? ok(order.reservation) : null;
    case 'auto_cancelled':
      return autoCancelFail(toUnconfirmedCode(order.failureCode));
    default:
      return null;
  }
}
