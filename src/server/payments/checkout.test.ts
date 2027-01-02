// 예약·결제 함수 (연결 #8, #121). 함수마다 성공 모양과 실패 코드, 같은 홀딩 안에서 다시 결제(D12), 실패 흉내 스위치를 본다.
// 홀딩·주문·확정 저장은 메모리 흉내로, 포트원 조회·로그인·DB 읽기·시각은 가짜로 바꿔서 DB 없이 돈다.
// 실제 DB에서의 조건(동시에 눌렀을 때 포함)은 hold-store·hold-concurrency·confirm-store·confirm-concurrency의 .db.test.ts가 본다.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { fail, ok } from '@/lib/result';
import type { MaintenanceWindow } from '@/server/maintenance/rules';

import type { CheckoutSlot } from './checkout-store';
import { autoCancelFail, paymentFail, unconfirmedFail } from './errors';
import type { ConfirmOutcome, MyOrder, OrderOutcome } from './confirm-store';
import type { HoldOutcome, MyActiveHoldRow } from './hold-store';
import type { PortOneCancel, PortOneLookup } from './portone';

const SLOT = '2b3c4d5e-6f70-4812-9a3b-4c5d6e7f8091';
const OTHER_SLOT = '9f8e7d6c-5b4a-4321-8fed-cba987654321';
const ME = 'customer-1';
const NOW = new Date('2026-11-01T03:00:00.000Z'); // 한국 시간 12시
const MINUTE = 60 * 1000;
const at = (minutes: number) => new Date(NOW.getTime() + minutes * MINUTE);

type AcquireInput = { slotId: string; customerId: string; now: Date };

const state = vi.hoisted(() => ({
  auth: null as unknown,
  now: new Date(),
  cookies: new Map<string, string>(),
  cookieSet: vi.fn(),
  origin: 'http://localhost:3000' as string | null,
  slots: new Map<string, CheckoutSlot>(),
  /** 계정의 이름과 연락처 */
  name: '김계정',
  phone: '010-1234-5678' as string | null,
  isNew: true,
  /** 정해 두면 acquireHold가 이 결과를 돌려준다(실패 코드 확인용) */
  acquireOverride: null as HoldOutcome | null,
  activeHold: null as MyActiveHoldRow | null,
  activeHoldReads: [] as unknown[],
  /** 끝나지 않은 서비스 점검(A-117). 없으면 null */
  maintenance: null as MaintenanceWindow | null,
  keptAlerts: [] as string[][],
  acquireCalls: [] as { tx: unknown; input: AcquireInput }[],
  orders: [] as Record<string, unknown>[],
  /** 결제 번호 → 주문(메모리 흉내) */
  orderRecords: new Map<string, MyOrder & { customerId: string; paymentId: string }>(),
  /** 정해 두면 포트원 조회가 이 결과를 돌려준다. 없으면 주문 금액 그대로 결제 완료(PAID) */
  portone: null as PortOneLookup | null,
  portoneCalls: [] as string[],
  /** 정해 두면 포트원 취소가 이 결과를 돌려준다. 없으면 전액 취소 성공 */
  cancel: null as PortOneCancel | null,
  cancelCalls: [] as string[],
  autoCancels: [] as Record<string, unknown>[],
  confirmOverride: null as ConfirmOutcome | null,
  confirmCalls: [] as unknown[],
  outcomes: [] as { orderId: string; outcome: OrderOutcome }[],
  releaseCalls: [] as { slotId: string; customerId: string }[],
  /** 쿠폰 id → 쿠폰(메모리 흉내). 고객 id가 다르면 내 쿠폰이 아니다 */
  coupons: new Map<
    string,
    { customerId: string; amount: number; expiresAt: Date; usedOrderId: string | null }
  >(),
}));

/** 메모리 흉내: 내 다른 홀딩 → ALREADY_HOLDING, 같은 매물 → 그대로, 아니면 10분 홀딩 */
function memoryAcquire({ slotId, customerId, now }: AcquireInput): HoldOutcome {
  const active = (s: CheckoutSlot) =>
    s.holdCustomerId === customerId && s.holdExpiresAt !== null && s.holdExpiresAt > now;
  const other = [...state.slots.values()].find((s) => active(s) && s.slotId !== slotId);
  if (other) return { ok: false, code: 'ALREADY_HOLDING', heldSlotId: other.slotId };
  const slot = state.slots.get(slotId);
  if (!slot) return { ok: false, code: 'SLOT_NOT_AVAILABLE' };
  if (active(slot)) return { ok: true, holdExpiresAt: slot.holdExpiresAt! };
  const holdExpiresAt = new Date(now.getTime() + 10 * 60 * 1000);
  state.slots.set(slotId, { ...slot, holdCustomerId: customerId, holdExpiresAt });
  return { ok: true, holdExpiresAt };
}

vi.mock('@/server/notifications/alerts', () => ({
  notifyReservationConfirmed: () => {},
  notifyPaymentAutoCancelled: () => {},
  notifyKeptWindowSlotsReleased: (_db: unknown, slotIds: string[]) => {
    state.keptAlerts.push(slotIds);
  },
}));
vi.mock('next/headers', () => ({
  cookies: async () => ({
    get: (name: string) => {
      const value = state.cookies.get(name);
      return value === undefined ? undefined : { name, value };
    },
    set: (name: string, value: string, options: unknown) => {
      state.cookieSet(name, value, options);
      state.cookies.set(name, value);
    },
    delete: (name: string) => state.cookies.delete(name),
  }),
  headers: async () => ({ get: (name: string) => (name === 'origin' ? state.origin : null) }),
}));
vi.mock('@/db', () => ({
  getDb: () => ({ transaction: (run: (tx: string) => unknown) => run('tx') }),
}));
vi.mock('@/lib/request-time', () => ({ getRequestNow: async () => state.now }));
vi.mock('@/server/auth', () => ({ requireCustomer: async () => state.auth }));
vi.mock('@/server/customers', () => ({ isNewCustomer: async () => state.isNew }));
vi.mock('@/server/maintenance/store', () => ({
  readOpenMaintenance: async () => state.maintenance,
}));
vi.mock('@/server/coupons/coupon-store', () => ({
  readMyCoupon: async (_db: unknown, input: { couponId: string; customerId: string }) => {
    const coupon = state.coupons.get(input.couponId);
    if (!coupon || coupon.customerId !== input.customerId) return null;
    return {
      couponId: input.couponId,
      amount: coupon.amount,
      expiresAt: coupon.expiresAt,
      usedOrderId: coupon.usedOrderId,
    };
  },
}));
vi.mock('./checkout-store', () => ({
  readCheckoutSlot: async (slotId: string) => state.slots.get(slotId) ?? null,
  readCustomerContact: async () => ({ name: state.name, phone: state.phone }),
}));
vi.mock('./order-store', async (importOriginal) => ({
  newPaymentId: (await importOriginal<typeof import('./order-store')>()).newPaymentId,
  createPendingOrder: async (
    _db: unknown,
    order: { paymentId: string; slotId: string; customerId: string; amount: number },
  ) => {
    state.orders.push(order);
    const orderId = `order-${state.orders.length}`;
    state.orderRecords.set(order.paymentId, {
      orderId,
      paymentId: order.paymentId,
      customerId: order.customerId,
      slotId: order.slotId,
      amount: order.amount,
      status: 'pending',
      pgStatus: null,
      failureCode: null,
      reservation: null,
    });
    return orderId;
  },
}));
const recordOf = (orderId: string) =>
  [...state.orderRecords.values()].find((order) => order.orderId === orderId)!;
vi.mock('./confirm-store', () => ({
  readMyOrder: async (_db: unknown, paymentId: string, customerId: string) => {
    const order = state.orderRecords.get(paymentId);
    return order && order.customerId === customerId ? { ...order } : null;
  },
  recordOrderOutcome: async (_db: unknown, orderId: string, outcome: OrderOutcome) => {
    state.outcomes.push({ orderId, outcome });
    const order = recordOf(orderId);
    if (order.status !== 'pending') return false;
    Object.assign(order, {
      status: outcome.status,
      pgStatus: outcome.pgStatus,
      failureCode: outcome.failureCode,
    });
    return true;
  },
  confirmPaidOrder: async (tx: unknown, input: { orderId: string }) => {
    state.confirmCalls.push({ tx, ...input });
    const order = recordOf(input.orderId);
    const outcome: ConfirmOutcome = state.confirmOverride ?? {
      ok: true,
      reservationId: `reservation-${input.orderId}`,
      reservationCode: 'ABCD2345',
    };
    if (outcome.ok) {
      Object.assign(order, {
        status: 'confirmed',
        reservation: {
          reservationId: outcome.reservationId,
          reservationCode: outcome.reservationCode,
        },
      });
      const held = state.slots.get(order.slotId)!;
      state.slots.set(order.slotId, {
        ...held,
        status: 'reserved',
        holdCustomerId: null,
        holdExpiresAt: null,
      });
    } else {
      Object.assign(order, { status: 'paid', failureCode: outcome.code });
    }
    return outcome;
  },
  recordAutoCancel: async (tx: unknown, input: { orderId: string }) => {
    state.autoCancels.push({ tx, ...input });
    const order = recordOf(input.orderId);
    if (order.status !== 'paid') return false;
    Object.assign(order, { status: 'auto_cancelled', pgStatus: 'CANCELLED' });
    return true;
  },
}));
vi.mock('./portone', () => ({
  cancelPortOnePayment: async (paymentId: string): Promise<PortOneCancel> => {
    state.cancelCalls.push(paymentId);
    return state.cancel ?? { ok: true, cancellationId: 'cancellation-1', amount: 23_450 };
  },
  getPortOnePayment: async (paymentId: string): Promise<PortOneLookup> => {
    state.portoneCalls.push(paymentId);
    if (state.portone) return state.portone;
    const order = state.orderRecords.get(paymentId);
    if (!order) return { ok: false, reason: 'not_found' };
    return {
      ok: true,
      payment: {
        status: 'PAID',
        amountTotal: order.amount,
        currency: 'KRW',
        paidAt: state.now,
        method: 'PaymentMethodCard',
        failureReason: null,
        failureCode: null,
        cancellations: [],
        cancelInProgress: false,
      },
    };
  },
}));
vi.mock('./hold-store', () => ({
  // 지금 내 홀딩 찾기(조건)는 hold-store.db.test.ts가 실제 DB로 본다
  readMyActiveHold: async (_db: unknown, input: unknown) => {
    state.activeHoldReads.push(input);
    return state.activeHold;
  },
  acquireHold: async (tx: unknown, input: AcquireInput) => {
    state.acquireCalls.push({ tx, input });
    return state.acquireOverride ?? memoryAcquire(input);
  },
  releaseMyHold: async (_db: unknown, input: { slotId: string; customerId: string; now: Date }) => {
    state.releaseCalls.push(input);
    const slot = state.slots.get(input.slotId);
    if (slot?.holdCustomerId !== input.customerId) return false;
    state.slots.set(input.slotId, { ...slot, holdCustomerId: null, holdExpiresAt: null });
    return true;
  },
}));

const {
  confirmPayment,
  getMyActiveHold,
  getMyHold,
  holdSlot,
  previewCheckoutAmount,
  releaseHold,
  startPayment,
} = await import('./checkout');

const COUPON = '7a8b9c0d-1e2f-4a3b-8c4d-5e6f7a8b9c0d';
const OTHER_COUPON = '1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d';

function slot(id: string, extra: Partial<CheckoutSlot> = {}): CheckoutSlot {
  return {
    slotId: id,
    shopId: 'shop-1',
    shopName: '샘플 헤어',
    menuName: '커트',
    status: 'published',
    publishAt: at(-24 * 60),
    startAt: at(24 * 60),
    salePrice: 23_450,
    extraOptions: [],
    newCustomerOnly: false,
    holdCustomerId: null,
    holdExpiresAt: null,
    ...extra,
  };
}

const AGREED = { refundPolicyAgreed: true, bookerInfoAgreed: true } as const;

/** 매물에 복사된 추가 요금 옵션 줄(S-111). 기장은 한 묶음이라 하나만 고를 수 있다 */
const OPTIONS = [
  { id: 'opt-long', name: '기장 추가(어깨 아래)', amount: 5_000, group: '기장' },
  { id: 'opt-longer', name: '기장 추가(허리 아래)', amount: 10_000, group: '기장' },
  { id: 'opt-clinic', name: '클리닉', amount: 3_000 },
];

beforeEach(() => {
  vi.clearAllMocks();
  state.auth = ok({ userId: 'user-1', customerId: ME });
  state.now = NOW;
  state.cookies.clear();
  state.origin = 'http://localhost:3000';
  state.slots = new Map([
    [SLOT, slot(SLOT)],
    [OTHER_SLOT, slot(OTHER_SLOT)],
  ]);
  state.phone = '010-1234-5678';
  state.isNew = true;
  state.acquireOverride = null;
  state.activeHold = null;
  state.activeHoldReads = [];
  state.maintenance = null;
  state.keptAlerts = [];
  state.acquireCalls = [];
  state.releaseCalls = [];
  state.orders = [];
  state.orderRecords = new Map();
  state.portone = null;
  state.portoneCalls = [];
  state.cancel = null;
  state.cancelCalls = [];
  state.autoCancels = [];
  state.confirmOverride = null;
  state.confirmCalls = [];
  state.outcomes = [];
  state.coupons = new Map([
    [COUPON, { customerId: ME, amount: 3000, expiresAt: at(90 * 24 * 60), usedOrderId: null }],
    [
      OTHER_COUPON,
      { customerId: 'customer-2', amount: 3000, expiresAt: at(90 * 24 * 60), usedOrderId: null },
    ],
  ]);
  vi.stubEnv('NEXT_PUBLIC_PORTONE_STORE_ID', 'store-test');
  vi.stubEnv('NEXT_PUBLIC_PORTONE_CHANNEL_KEY', 'channel-test');
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('holdSlot', () => {
  it('트랜잭션 안에서 서버 시각으로 홀딩하고, 만료 시각과 서버 시각을 ISO로 돌려준다', async () => {
    expect(await holdSlot(SLOT)).toEqual(
      ok({ slotId: SLOT, holdExpiresAt: at(10).toISOString(), serverNow: NOW.toISOString() }),
    );
    expect(state.acquireCalls).toEqual([
      { tx: 'tx', input: { slotId: SLOT, customerId: ME, now: NOW } },
    ]);
  });

  it('같은 매물을 다시 누르면 남은 시간 그대로(늘리지 않는다)', async () => {
    await holdSlot(SLOT);
    state.now = at(3);
    const again = await holdSlot(SLOT);
    expect(again.ok && again.data).toMatchObject({
      holdExpiresAt: at(10).toISOString(),
      serverNow: at(3).toISOString(),
    });
  });

  it('ALREADY_HOLDING에는 지금 홀딩 중인 매물 id가 붙는다', async () => {
    await holdSlot(SLOT);
    const result = await holdSlot(OTHER_SLOT);
    expect(result.ok === false && result.error).toMatchObject({
      code: 'ALREADY_HOLDING',
      heldSlotId: SLOT,
    });
  });

  it.each(['SLOT_NOT_AVAILABLE', 'HELD_BY_OTHER', 'NEW_CUSTOMER_ONLY'] as const)(
    '홀딩이 안 된 이유 %s를 문구와 함께 돌려준다',
    async (code) => {
      state.acquireOverride = { ok: false, code };
      const result = await holdSlot(SLOT);
      expect(result.ok === false && result.error.code).toBe(code);
      expect(result.ok === false && result.error.message).toBeTruthy();
    },
  );

  it('매물 id 모양이 아니면 SLOT_NOT_AVAILABLE이고 DB를 건드리지 않는다', async () => {
    const result = await holdSlot('not-a-uuid');
    expect(result.ok === false && result.error.code).toBe('SLOT_NOT_AVAILABLE');
    expect(state.acquireCalls).toEqual([]);
  });

  it('로그인·고객 모드 실패는 그대로 돌려준다', async () => {
    state.auth = fail('WRONG_MODE', '고객 계정으로 바꿔서 이용해 주세요');
    expect(await holdSlot(SLOT)).toEqual(state.auth);
    expect(state.acquireCalls).toEqual([]);
  });
});

describe('releaseHold', () => {
  it('내 홀딩을 바로 풀고, 이미 풀렸어도 성공', async () => {
    await holdSlot(SLOT);
    expect(await releaseHold(SLOT)).toEqual(ok(null));
    expect(state.releaseCalls).toEqual([{ slotId: SLOT, customerId: ME, now: NOW }]);
    // 푼 칸이 마감 때 남긴 시간대 칸이면 원장님에게 알린다(고르는 것은 알림 쪽, #308 ③-2). 두 번째 [취소]는 푼 것이 없어서 보내지 않는다
    expect(state.keptAlerts).toEqual([[SLOT]]);
    expect(await getMyHold(SLOT)).toEqual(ok(null));
    expect(await releaseHold(SLOT)).toEqual(ok(null));
    expect(state.keptAlerts).toEqual([[SLOT]]);
    expect((await holdSlot(OTHER_SLOT)).ok).toBe(true);
  });

  it('다른 고객의 홀딩은 풀지 않는다', async () => {
    state.slots.set(SLOT, slot(SLOT, { holdCustomerId: 'customer-2', holdExpiresAt: at(5) }));
    expect(await releaseHold(SLOT)).toEqual(ok(null));
    expect(state.keptAlerts).toEqual([]);
    expect(state.slots.get(SLOT)?.holdCustomerId).toBe('customer-2');
  });

  it('매물 id 모양이 아니면 아무것도 하지 않고 성공', async () => {
    expect(await releaseHold('x')).toEqual(ok(null));
    expect(state.releaseCalls).toEqual([]);
  });
});

describe('getMyActiveHold', () => {
  it('지금 내 홀딩이 있으면 매물·만료 시각·서버 시각과 막대에 보여줄 샵·서비스·시작 시각을 준다', async () => {
    state.activeHold = {
      slotId: SLOT,
      holdExpiresAt: at(7),
      shopName: '샘플 헤어',
      menuName: '커트',
      startAt: at(180),
    };
    state.now = at(3);
    expect(await getMyActiveHold()).toEqual(
      ok({
        slotId: SLOT,
        holdExpiresAt: at(7).toISOString(),
        serverNow: at(3).toISOString(),
        shopName: '샘플 헤어',
        menuName: '커트',
        startAt: at(180).toISOString(),
      }),
    );
    expect(state.activeHoldReads).toEqual([{ customerId: ME, now: at(3) }]);
  });

  it('홀딩이 없으면 null', async () => {
    expect(await getMyActiveHold()).toEqual(ok(null));
  });

  it('로그인 안 함·원장님 모드·고객 계정 없음도 오류가 아니라 null이고 DB를 읽지 않는다', async () => {
    for (const [code, message] of [
      ['UNAUTHENTICATED', '로그인해 주세요'],
      ['WRONG_MODE', '고객 계정으로 바꿔서 이용해 주세요'],
      ['NO_CUSTOMER_ACCOUNT', '고객 계정을 먼저 만들어 주세요'],
    ]) {
      state.auth = fail(code, message);
      expect(await getMyActiveHold(), code).toEqual(ok(null));
    }
    expect(state.activeHoldReads).toEqual([]);
  });
});

describe('getMyHold', () => {
  it('내 홀딩이면 만료 시각·서버 시각·금액(쿠폰 0)', async () => {
    await holdSlot(SLOT);
    state.now = at(4);
    expect(await getMyHold(SLOT)).toEqual(
      ok({
        slotId: SLOT,
        holdExpiresAt: at(10).toISOString(),
        serverNow: at(4).toISOString(),
        salePrice: 23_450,
        optionsAmount: 0,
        bookingAmount: 23_450,
        couponAmount: 0,
        amount: 23_450,
        extraOptions: [],
      }),
    );
  });

  it('매물에 추가 요금 옵션이 있으면 고를 수 있는 옵션 줄을 같이 준다. 금액은 옵션을 고르기 전(S-111 ②)', async () => {
    state.slots.set(SLOT, slot(SLOT, { extraOptions: OPTIONS }));
    await holdSlot(SLOT);
    expect(await getMyHold(SLOT)).toMatchObject(
      ok({ extraOptions: OPTIONS, optionsAmount: 0, bookingAmount: 23_450, amount: 23_450 }),
    );
  });

  it.each<[string, Partial<CheckoutSlot>]>([
    ['홀딩 없음', {}],
    ['다른 고객 홀딩', { holdCustomerId: 'customer-2', holdExpiresAt: at(5) }],
    ['내 홀딩이 끝남', { holdCustomerId: ME, holdExpiresAt: NOW }],
    ['홀딩 중 시작 시각이 지남', { holdCustomerId: ME, holdExpiresAt: at(5), startAt: NOW }],
  ])('%s → null', async (_, change) => {
    state.slots.set(SLOT, slot(SLOT, change));
    expect(await getMyHold(SLOT)).toEqual(ok(null));
  });
});

describe('startPayment', () => {
  it('결제 대기 주문을 저장하고 결제창에 넣을 값을 돌려준다. 금액은 서버가 정하고 복귀 주소는 /payment/result', async () => {
    await holdSlot(SLOT);
    state.now = at(2);
    const result = await startPayment({ slotId: SLOT, ...AGREED });
    expect(result).toEqual(
      ok({
        storeId: 'store-test',
        channelKey: 'channel-test',
        paymentId: expect.stringMatching(/^toori-[0-9a-f-]{36}$/),
        orderName: '샘플 헤어 커트',
        totalAmount: 23_450,
        currency: 'CURRENCY_KRW',
        redirectUrl: 'http://localhost:3000/payment/result',
      }),
    );
    expect(state.orders).toEqual([
      {
        paymentId: result.ok && result.data.paymentId,
        slotId: SLOT,
        customerId: ME,
        booker: { name: '김계정', phone: '010-1234-5678' },
        salePrice: 23_450,
        extraOptions: [],
        optionsAmount: 0,
        couponId: null,
        couponAmount: 0,
        amount: 23_450,
        agreedAt: at(2),
      },
    ]);
  });

  it('포트원 Store ID·채널 키가 없으면 PAYMENT_UNAVAILABLE이고 주문을 만들지 않는다', async () => {
    vi.stubEnv('NEXT_PUBLIC_PORTONE_STORE_ID', '');
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    await holdSlot(SLOT);
    const result = await startPayment({ slotId: SLOT, ...AGREED });
    expect(result.ok === false && result.error.code).toBe('PAYMENT_UNAVAILABLE');
    expect(state.orders).toEqual([]);
    expect(error).toHaveBeenCalled();
  });

  it('같은 홀딩 안에서 다시 부르면 새 결제 번호·새 주문(D12)', async () => {
    await holdSlot(SLOT);
    const first = await startPayment({ slotId: SLOT, ...AGREED });
    const second = await startPayment({ slotId: SLOT, ...AGREED });
    expect(first.ok && second.ok && first.data.paymentId !== second.data.paymentId).toBe(true);
    expect(state.orders).toHaveLength(2);
  });

  it.each([
    { refundPolicyAgreed: false, bookerInfoAgreed: true },
    { refundPolicyAgreed: true, bookerInfoAgreed: false },
  ])('필수 동의가 빠지면 CONSENT_REQUIRED (%o)', async (agreements) => {
    await holdSlot(SLOT);
    const result = await startPayment({ slotId: SLOT, ...agreements } as never);
    expect(result.ok === false && result.error.code).toBe('CONSENT_REQUIRED');
  });

  it('홀딩한 적이 없거나 다른 고객이 홀딩했으면 NOT_HOLDER, 내 홀딩이 끝났으면 HOLD_EXPIRED', async () => {
    const none = await startPayment({ slotId: SLOT, ...AGREED });
    expect(none.ok === false && none.error.code).toBe('NOT_HOLDER');

    state.slots.set(SLOT, slot(SLOT, { holdCustomerId: 'customer-2', holdExpiresAt: at(5) }));
    const other = await startPayment({ slotId: SLOT, ...AGREED });
    expect(other.ok === false && other.error.code).toBe('NOT_HOLDER');

    await holdSlot(OTHER_SLOT);
    state.now = at(10);
    const expired = await startPayment({ slotId: OTHER_SLOT, ...AGREED });
    expect(expired.ok === false && expired.error.code).toBe('HOLD_EXPIRED');
    expect(state.orders).toEqual([]);
  });

  it('연락처가 없으면 PHONE_REQUIRED', async () => {
    await holdSlot(SLOT);
    state.phone = null;
    const result = await startPayment({ slotId: SLOT, ...AGREED });
    expect(result.ok === false && result.error.code).toBe('PHONE_REQUIRED');
    expect(state.orders).toEqual([]);
  });

  it('예약자를 적으면 계정의 값 대신 그 이름과 번호를 저장하는 모양으로 맞춰 주문에 남긴다(#1248)', async () => {
    await holdSlot(SLOT);
    const booker = { name: ' 이\u200B예약 ', phone: '01087654321' };
    expect((await startPayment({ slotId: SLOT, ...AGREED, booker })).ok).toBe(true);
    // 계정에 번호가 없어도 예약자의 번호가 있으면 샵이 연락할 수 있다
    state.phone = null;
    expect((await startPayment({ slotId: SLOT, ...AGREED, booker })).ok).toBe(true);
    const saved = expect.objectContaining({ booker: { name: '이예약', phone: '010-8765-4321' } });
    expect(state.orders).toEqual([saved, saved]);
  });

  it('예약자를 잘못 적으면 계정의 값으로 바꿔 넣지 않고 INVALID_BOOKER로 막는다(#1248)', async () => {
    await holdSlot(SLOT);
    const phone = '010-8765-4321';
    for (const booker of [
      { name: ' ', phone },
      // 보이지 않는 글자
      { name: '\u3164', phone },
      { name: '가'.repeat(31), phone },
      { name: '이예약', phone: '' },
      // 휴대폰이 아닌 번호
      { name: '이예약', phone: '031-123-4567' },
    ]) {
      const result = await startPayment({ slotId: SLOT, ...AGREED, booker });
      expect(result, JSON.stringify(booker)).toEqual(paymentFail('INVALID_BOOKER'));
    }
    expect(state.orders).toEqual([]);
  });

  it('예약자의 이름과 번호 가운데 하나만 보내면 INVALID_INPUT(다른 사람의 이름과 계정의 번호가 섞이지 않게)', async () => {
    await holdSlot(SLOT);
    const result = await startPayment({
      slotId: SLOT,
      ...AGREED,
      booker: { name: '이예약' },
    } as never);
    expect(result.ok === false && result.error.code).toBe('INVALID_INPUT');
    expect(state.orders).toEqual([]);
  });

  it('신규 고객 전용은 결제 직전에 다시 확인한다', async () => {
    state.slots.set(SLOT, slot(SLOT, { newCustomerOnly: true }));
    await holdSlot(SLOT);
    state.isNew = false;
    const result = await startPayment({ slotId: SLOT, ...AGREED });
    expect(result.ok === false && result.error.code).toBe('NEW_CUSTOMER_ONLY');
  });

  it('요청 주소(origin)를 모르면 PAYMENT_UNAVAILABLE', async () => {
    await holdSlot(SLOT);
    state.origin = null;
    const result = await startPayment({ slotId: SLOT, ...AGREED });
    expect(result.ok === false && result.error.code).toBe('PAYMENT_UNAVAILABLE');
    expect(state.orders).toEqual([]);
  });
});

describe('쿠폰 (C-407, #300)', () => {
  it('previewCheckoutAmount: 고른 쿠폰을 뺀 금액, null이면 쿠폰 없이', async () => {
    await holdSlot(SLOT);
    expect(await previewCheckoutAmount({ slotId: SLOT, couponId: COUPON })).toEqual(
      ok({
        salePrice: 23_450,
        optionsAmount: 0,
        bookingAmount: 23_450,
        couponAmount: 3000,
        amount: 20_450,
      }),
    );
    expect(await previewCheckoutAmount({ slotId: SLOT, couponId: null })).toEqual(
      ok({
        salePrice: 23_450,
        optionsAmount: 0,
        bookingAmount: 23_450,
        couponAmount: 0,
        amount: 23_450,
      }),
    );
  });

  it('previewCheckoutAmount: 내 홀딩이 아니면 NOT_HOLDER, 끝났으면 HOLD_EXPIRED', async () => {
    expect(await previewCheckoutAmount({ slotId: SLOT, couponId: COUPON })).toMatchObject({
      ok: false,
      error: { code: 'NOT_HOLDER' },
    });
    await holdSlot(SLOT);
    state.now = at(11);
    expect(await previewCheckoutAmount({ slotId: SLOT, couponId: COUPON })).toMatchObject({
      ok: false,
      error: { code: 'HOLD_EXPIRED' },
    });
  });

  it('쿠폰 실패 코드: 남의 쿠폰·모양이 틀린 id는 NOT_FOUND, 쓴 쿠폰 USED, 기한 지남 EXPIRED, 최소 결제 금액 미만 NOT_APPLICABLE', async () => {
    await holdSlot(SLOT);
    const codeOf = async (couponId: string) => {
      const result = await previewCheckoutAmount({ slotId: SLOT, couponId });
      return result.ok ? null : result.error.code;
    };
    expect(await codeOf(OTHER_COUPON)).toBe('COUPON_NOT_FOUND');
    expect(await codeOf('not-a-uuid')).toBe('COUPON_NOT_FOUND');
    state.coupons.set(COUPON, { ...state.coupons.get(COUPON)!, usedOrderId: 'order-x' });
    expect(await codeOf(COUPON)).toBe('COUPON_USED');
    state.coupons.set(COUPON, {
      ...state.coupons.get(COUPON)!,
      usedOrderId: null,
      expiresAt: at(1),
    });
    state.now = at(1);
    expect(await codeOf(COUPON)).toBe('COUPON_EXPIRED');
    state.coupons.set(COUPON, { ...state.coupons.get(COUPON)!, expiresAt: at(90 * 24 * 60) });
    state.slots.set(SLOT, { ...state.slots.get(SLOT)!, salePrice: 3100 });
    expect(await codeOf(COUPON)).toBe('COUPON_NOT_APPLICABLE');
  });

  it('startPayment: 쿠폰을 다시 확인하고, 쿠폰을 뺀 금액으로 쿠폰과 같이 주문을 저장한다', async () => {
    await holdSlot(SLOT);
    const result = await startPayment({ slotId: SLOT, ...AGREED, couponId: COUPON });
    expect(result).toMatchObject({ ok: true, data: { totalAmount: 20_450 } });
    expect(state.orders).toEqual([
      expect.objectContaining({
        couponId: COUPON,
        salePrice: 23_450,
        couponAmount: 3000,
        amount: 20_450,
      }),
    ]);
  });

  it('startPayment: 쓸 수 없는 쿠폰이면 주문을 만들지 않고 그 코드', async () => {
    await holdSlot(SLOT);
    state.coupons.set(COUPON, { ...state.coupons.get(COUPON)!, usedOrderId: 'order-x' });
    expect(await startPayment({ slotId: SLOT, ...AGREED, couponId: COUPON })).toMatchObject({
      ok: false,
      error: { code: 'COUPON_USED', message: '이미 사용한 쿠폰이에요' },
    });
    expect(state.orders).toEqual([]);
  });

  it('최소 결제 금액 문구는 정책값으로 만든다', async () => {
    await holdSlot(SLOT);
    state.slots.set(SLOT, { ...state.slots.get(SLOT)!, salePrice: 3100 });
    expect(await startPayment({ slotId: SLOT, ...AGREED, couponId: COUPON })).toMatchObject({
      ok: false,
      error: {
        code: 'COUPON_NOT_APPLICABLE',
        message: '이 매물에는 쿠폰을 쓸 수 없어요(쿠폰을 빼면 결제 금액이 200원보다 작아져요)',
      },
    });
  });
});

describe('추가 요금 옵션 (S-111 ②, #659)', () => {
  beforeEach(() => {
    state.slots.set(SLOT, slot(SLOT, { extraOptions: OPTIONS }));
  });

  it('previewCheckoutAmount: 고른 옵션 금액을 할인 없이 판매가에 더하고, 쿠폰은 예약 금액에서 뺀다', async () => {
    await holdSlot(SLOT);
    expect(
      await previewCheckoutAmount({
        slotId: SLOT,
        couponId: null,
        optionIds: ['opt-clinic', 'opt-long'],
      }),
    ).toEqual(
      ok({
        salePrice: 23_450,
        optionsAmount: 8_000,
        bookingAmount: 31_450,
        couponAmount: 0,
        amount: 31_450,
      }),
    );
    expect(
      await previewCheckoutAmount({ slotId: SLOT, couponId: COUPON, optionIds: ['opt-long'] }),
    ).toEqual(
      ok({
        salePrice: 23_450,
        optionsAmount: 5_000,
        bookingAmount: 28_450,
        couponAmount: 3000,
        amount: 25_450,
      }),
    );
  });

  it('빈 목록이나 생략은 옵션 없음', async () => {
    await holdSlot(SLOT);
    for (const optionIds of [[], undefined]) {
      expect(await previewCheckoutAmount({ slotId: SLOT, couponId: null, optionIds })).toEqual(
        ok({
          salePrice: 23_450,
          optionsAmount: 0,
          bookingAmount: 23_450,
          couponAmount: 0,
          amount: 23_450,
        }),
      );
    }
  });

  it.each<[string, string[]]>([
    ['매물에 없는 id', ['opt-perm']],
    ['같은 id 두 번', ['opt-clinic', 'opt-clinic']],
    ['같은 묶음에서 둘', ['opt-long', 'opt-longer']],
    ['빈 id', ['']],
  ])('%s → INVALID_OPTIONS', async (_, optionIds) => {
    await holdSlot(SLOT);
    expect(await previewCheckoutAmount({ slotId: SLOT, couponId: null, optionIds })).toEqual(
      fail('INVALID_OPTIONS', '옵션을 다시 골라 주세요'),
    );
  });

  it('원장님이 옵션을 바꿔 매물에서 빠진 id면 INVALID_OPTIONS(매물의 지금 옵션으로 확인한다)', async () => {
    await holdSlot(SLOT);
    state.slots.set(SLOT, { ...state.slots.get(SLOT)!, extraOptions: [OPTIONS[2]!] });
    expect(
      await previewCheckoutAmount({ slotId: SLOT, couponId: null, optionIds: ['opt-long'] }),
    ).toMatchObject({ ok: false, error: { code: 'INVALID_OPTIONS' } });
  });

  it('쿠폰을 쓸 수 있는지는 예약 금액으로 본다(판매가만으로는 최소 결제 금액 미만이어도 옵션을 더하면 된다)', async () => {
    state.slots.set(SLOT, slot(SLOT, { salePrice: 3100, extraOptions: OPTIONS }));
    await holdSlot(SLOT);
    expect(await previewCheckoutAmount({ slotId: SLOT, couponId: COUPON })).toMatchObject({
      ok: false,
      error: { code: 'COUPON_NOT_APPLICABLE' },
    });
    expect(
      await previewCheckoutAmount({ slotId: SLOT, couponId: COUPON, optionIds: ['opt-clinic'] }),
    ).toEqual(
      ok({
        salePrice: 3100,
        optionsAmount: 3_000,
        bookingAmount: 6_100,
        couponAmount: 3000,
        amount: 3_100,
      }),
    );
  });

  it('startPayment: 고른 줄을 매물에 적힌 순서·이름·금액 그대로 주문에 복사하고, 옵션을 더한 금액으로 결제한다', async () => {
    await holdSlot(SLOT);
    const result = await startPayment({
      slotId: SLOT,
      ...AGREED,
      couponId: COUPON,
      optionIds: ['opt-clinic', 'opt-longer'],
    });
    expect(result).toMatchObject({ ok: true, data: { totalAmount: 33_450 } });
    expect(state.orders).toEqual([
      expect.objectContaining({
        salePrice: 23_450,
        extraOptions: [OPTIONS[1], OPTIONS[2]],
        optionsAmount: 13_000,
        couponId: COUPON,
        couponAmount: 3000,
        amount: 33_450,
      }),
    ]);
  });

  it('startPayment: 쿠폰도 예약 금액으로 다시 확인한다(판매가 3,100원 + 옵션 3,000원이면 3,000원 쿠폰을 쓸 수 있다)', async () => {
    state.slots.set(SLOT, slot(SLOT, { salePrice: 3100, extraOptions: OPTIONS }));
    await holdSlot(SLOT);
    expect(
      await startPayment({ slotId: SLOT, ...AGREED, couponId: COUPON, optionIds: ['opt-clinic'] }),
    ).toMatchObject({ ok: true, data: { totalAmount: 3_100 } });
    expect(state.orders).toEqual([
      expect.objectContaining({ optionsAmount: 3_000, couponAmount: 3000, amount: 3_100 }),
    ]);
  });

  it('startPayment: 고를 수 없는 옵션이면 주문을 만들지 않고 INVALID_OPTIONS', async () => {
    await holdSlot(SLOT);
    for (const optionIds of [['opt-long', 'opt-longer'], ['opt-perm'], ['x'.repeat(101)]]) {
      expect(await startPayment({ slotId: SLOT, ...AGREED, optionIds })).toEqual(
        fail('INVALID_OPTIONS', '옵션을 다시 골라 주세요'),
      );
    }
    expect(state.orders).toEqual([]);
  });

  it('startPayment: 옵션 id가 문자열 목록이 아니면 INVALID_INPUT', async () => {
    await holdSlot(SLOT);
    const result = await startPayment({ slotId: SLOT, ...AGREED, optionIds: 'opt-long' } as never);
    expect(result.ok === false && result.error.code).toBe('INVALID_INPUT');
    expect(state.orders).toEqual([]);
  });
});

describe('confirmPayment', () => {
  async function started(slotId = SLOT) {
    await holdSlot(slotId);
    const result = await startPayment({ slotId, ...AGREED });
    if (!result.ok) throw new Error('startPayment 실패');
    return result.data.paymentId;
  }
  const paidAs = (
    status: string,
    extra: Partial<{ amountTotal: number; paidAt: Date; failureCode: string }> = {},
  ) => {
    state.portone = {
      ok: true,
      payment: {
        status,
        amountTotal: extra.amountTotal ?? null,
        currency: 'KRW',
        paidAt: extra.paidAt ?? null,
        method: 'PaymentMethodCard',
        failureReason: status === 'FAILED' ? '카드 한도 초과' : null,
        failureCode: extra.failureCode ?? null,
        cancellations: [],
        cancelInProgress: false,
      },
    };
  };

  it('포트원에서 결제 완료·금액이 맞으면 트랜잭션 안에서 확정하고 예약을 돌려준다', async () => {
    const paymentId = await started();
    state.now = at(3);
    const result = await confirmPayment({ paymentId });
    expect(result).toEqual(
      ok({ reservationId: 'reservation-order-1', reservationCode: 'ABCD2345' }),
    );
    expect(state.portoneCalls).toEqual([paymentId]);
    expect(state.confirmCalls).toEqual([
      {
        tx: 'tx',
        orderId: 'order-1',
        pgStatus: 'PAID',
        payMethod: 'PaymentMethodCard',
        paidAt: at(3),
        now: at(3),
      },
    ]);
    expect(await getMyHold(SLOT)).toEqual(ok(null));
  });

  it('새로고침하면 포트원에 다시 묻지 않고 같은 예약', async () => {
    const paymentId = await started();
    const first = await confirmPayment({ paymentId });
    expect(await confirmPayment({ paymentId })).toEqual(first);
    expect(state.portoneCalls).toHaveLength(1);
  });

  it('브라우저가 보낸 code는 믿지 않는다: code가 붙어 와도 포트원이 결제 완료면 확정', async () => {
    const paymentId = await started();
    const result = await confirmPayment({ paymentId, code: 'FAILURE_TYPE_PG' });
    expect(result.ok).toBe(true);
  });

  it('결제 시각을 모르면 서버 시각으로 확정을 판단한다', async () => {
    const paymentId = await started();
    paidAs('PAID', { amountTotal: 23_450 });
    state.now = at(4);
    await confirmPayment({ paymentId });
    expect(state.confirmCalls).toMatchObject([{ paidAt: at(4) }]);
  });

  it('내 주문이 아니거나 모르는 결제 번호면 포트원에 묻지 않고 PAYMENT_NOT_FOUND', async () => {
    const paymentId = await started();
    state.auth = ok({ userId: 'user-2', customerId: 'customer-2' });
    const other = await confirmPayment({ paymentId });
    expect(other.ok === false && other.error.code).toBe('PAYMENT_NOT_FOUND');
    const unknown = await confirmPayment({ paymentId: 'toori-unknown' });
    expect(unknown.ok === false && unknown.error.code).toBe('PAYMENT_NOT_FOUND');
    expect(state.portoneCalls).toEqual([]);
  });

  it('포트원에 결제가 없으면(결제창까지 가지 않음) PAYMENT_CANCELLED와 홀딩이 남았는지. 같은 홀딩으로 다시 결제(D12)', async () => {
    const paymentId = await started();
    state.portone = { ok: false, reason: 'not_found' };
    state.now = at(2);
    const result = await confirmPayment({ paymentId, code: 'FAILURE_TYPE_PG' });
    expect(result.ok === false && result.error).toMatchObject({
      code: 'PAYMENT_CANCELLED',
      slotId: SLOT,
      holdActive: true,
    });
    expect(state.outcomes).toEqual([]);
    expect((await startPayment({ slotId: SLOT, ...AGREED })).ok).toBe(true);
  });

  it('결제창에서 결제하지 않고 돌아오면(READY + code) PAYMENT_CANCELLED, code가 없으면 PAYMENT_PENDING', async () => {
    const paymentId = await started();
    paidAs('READY');
    const cancelled = await confirmPayment({ paymentId, code: 'PAY_PROCESS_CANCELED' });
    expect(cancelled.ok === false && cancelled.error.code).toBe('PAYMENT_CANCELLED');
    const pending = await confirmPayment({ paymentId });
    expect(pending.ok === false && pending.error.code).toBe('PAYMENT_PENDING');
  });

  it('결제사가 처리 중(PENDING)이면 PAYMENT_PENDING이고 주문은 그대로', async () => {
    const paymentId = await started();
    paidAs('PENDING');
    const result = await confirmPayment({ paymentId });
    expect(result.ok === false && result.error.code).toBe('PAYMENT_PENDING');
    expect(state.outcomes).toEqual([]);
  });

  it('결제 실패(FAILED)면 주문에 실패를 기록하고 PAYMENT_FAILED. 새로고침해도 같은 답', async () => {
    const paymentId = await started();
    paidAs('FAILED');
    const result = await confirmPayment({ paymentId });
    expect(result.ok === false && result.error).toMatchObject({
      code: 'PAYMENT_FAILED',
      slotId: SLOT,
      holdActive: true,
    });
    expect(state.outcomes).toEqual([
      {
        orderId: 'order-1',
        outcome: {
          status: 'failed',
          pgStatus: 'FAILED',
          failureCode: 'FAILED',
          failureMessage: '카드 한도 초과',
        },
      },
    ]);
    const again = await confirmPayment({ paymentId });
    expect(again.ok === false && again.error.code).toBe('PAYMENT_FAILED');
  });

  it('고객이 결제창을 닫아 FAILED·PAY_PROCESS_CANCELED면 PAYMENT_CANCELLED, 주문에 결제사 코드를 남기고 새로고침해도 같은 답', async () => {
    const paymentId = await started();
    paidAs('FAILED', { failureCode: 'PAY_PROCESS_CANCELED' });
    const result = await confirmPayment({ paymentId, code: 'FAILURE_TYPE_PG' });
    expect(result.ok === false && result.error).toMatchObject({
      code: 'PAYMENT_CANCELLED',
      slotId: SLOT,
      holdActive: true,
    });
    expect(state.outcomes[0].outcome).toMatchObject({
      status: 'failed',
      pgStatus: 'FAILED',
      failureCode: 'PAY_PROCESS_CANCELED',
    });
    const again = await confirmPayment({ paymentId });
    expect(again.ok === false && again.error.code).toBe('PAYMENT_CANCELLED');
  });

  it('결제가 취소된 상태(CANCELLED)면 PAYMENT_CANCELLED', async () => {
    const paymentId = await started();
    paidAs('CANCELLED');
    const result = await confirmPayment({ paymentId });
    expect(result.ok === false && result.error.code).toBe('PAYMENT_CANCELLED');
  });

  it('금액이 다르면 확정하지 않고 주문을 결제 확인(paid)·AMOUNT_MISMATCH로 기록한 뒤 자동 취소한다', async () => {
    const paymentId = await started();
    paidAs('PAID', { amountTotal: 100, paidAt: at(1) });
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const result = await confirmPayment({ paymentId });
    expect(result).toEqual(autoCancelFail('AMOUNT_MISMATCH'));
    expect(state.confirmCalls).toEqual([]);
    expect(state.outcomes[0].outcome).toMatchObject({
      status: 'paid',
      failureCode: 'AMOUNT_MISMATCH',
    });
    expect(state.cancelCalls).toEqual([paymentId]);
    expect(state.orderRecords.get(paymentId)?.status).toBe('auto_cancelled');
  });

  it.each(['HOLD_EXPIRED', 'SLOT_SOLD', 'SLOT_STARTED', 'ALREADY_RESERVED'] as const)(
    '확정 저장이 %s면 포트원에서 취소하고 자동 취소로 기록한다(autoCancelled true)',
    async (code) => {
      const paymentId = await started();
      state.confirmOverride = { ok: false, code };
      const result = await confirmPayment({ paymentId });
      expect(result).toEqual(autoCancelFail(code));
      expect(state.cancelCalls).toEqual([paymentId]);
      expect(state.autoCancels).toEqual([
        {
          tx: 'tx',
          orderId: 'order-1',
          refundAmount: 23_450,
          pgCancellationId: 'cancellation-1',
          now: NOW,
        },
      ]);
    },
  );

  it('예약을 확정했으면 취소하지 않는다', async () => {
    const paymentId = await started();
    expect((await confirmPayment({ paymentId })).ok).toBe(true);
    expect(state.cancelCalls).toEqual([]);
  });

  it('자동 취소한 주문을 새로고침하면 다시 취소하지 않고 같은 답', async () => {
    const paymentId = await started();
    state.confirmOverride = { ok: false, code: 'HOLD_EXPIRED' };
    const first = await confirmPayment({ paymentId });
    state.portoneCalls = [];
    expect(await confirmPayment({ paymentId })).toEqual(first);
    expect(state.portoneCalls).toEqual([]);
    expect(state.cancelCalls).toEqual([paymentId]);
  });

  it.each([
    ['포트원 장애', { ok: false, reason: 'unavailable' }],
    ['결제사가 처리 중', { ok: false, reason: 'pending' }],
  ] as const)(
    '%s로 취소를 끝내지 못하면 autoCancelled false이고 주문은 paid로 남는다',
    async (_, cancel) => {
      const paymentId = await started();
      state.confirmOverride = { ok: false, code: 'HOLD_EXPIRED' };
      state.cancel = cancel;
      vi.spyOn(console, 'error').mockImplementation(() => {});
      const result = await confirmPayment({ paymentId });
      expect(result).toEqual(unconfirmedFail('HOLD_EXPIRED'));
      expect(state.autoCancels).toEqual([]);
      expect(state.orderRecords.get(paymentId)?.status).toBe('paid');
    },
  );

  it('취소를 끝내지 못한 주문을 새로고침하면 포트원 조회 없이 취소를 다시 시도한다', async () => {
    const paymentId = await started();
    state.confirmOverride = { ok: false, code: 'SLOT_SOLD' };
    state.cancel = { ok: false, reason: 'unavailable' };
    vi.spyOn(console, 'error').mockImplementation(() => {});
    await confirmPayment({ paymentId });
    state.portoneCalls = [];

    const stillFailing = await confirmPayment({ paymentId });
    expect(stillFailing.ok === false && stillFailing.error.autoCancelled).toBe(false);

    state.cancel = null;
    const done = await confirmPayment({ paymentId });
    expect(done).toEqual(autoCancelFail('SLOT_SOLD'));
    expect(state.cancelCalls).toHaveLength(3);
    expect(state.portoneCalls).toEqual([]);
    expect(state.orderRecords.get(paymentId)?.status).toBe('auto_cancelled');
  });

  describe('실패로 적힌 뒤 같은 결제 번호로 다시 시도한 주문 (#1023 서-5)', () => {
    async function failedOnce(failureCode = 'REJECT_CARD_COMPANY') {
      const paymentId = await started();
      Object.assign(state.orderRecords.get(paymentId)!, {
        status: 'failed',
        pgStatus: 'FAILED',
        failureCode,
      });
      return paymentId;
    }

    it('포트원에 다시 묻고, 결제됐으면 예약을 확정한다', async () => {
      const paymentId = await failedOnce();
      const result = await confirmPayment({ paymentId });
      expect(state.portoneCalls).toEqual([paymentId]);
      expect(result.ok).toBe(true);
    });

    it('결제됐는데 확정할 수 없으면 자동 취소한다', async () => {
      const paymentId = await failedOnce();
      state.confirmOverride = { ok: false, code: 'HOLD_EXPIRED' };
      expect(await confirmPayment({ paymentId })).toEqual(autoCancelFail('HOLD_EXPIRED'));
      expect(state.cancelCalls).toEqual([paymentId]);
    });

    it.each([
      ['REJECT_CARD_COMPANY', 'PAYMENT_FAILED'],
      ['PAY_PROCESS_CANCELED', 'PAYMENT_CANCELLED'],
    ])(
      '다시 시도만 하고 결제하지 않았으면(READY) 적혀 있던 결과(%s)대로 %s',
      async (failureCode, expected) => {
        const paymentId = await failedOnce(failureCode);
        paidAs('READY');
        const result = await confirmPayment({ paymentId });
        expect(result.ok === false && result.error.code).toBe(expected);
        expect(state.outcomes).toEqual([]);
      },
    );

    it('결제사가 처리 중이거나 포트원에 묻지 못하면 실패라고 답하지 않는다(다시 결제하지 않게)', async () => {
      const paymentId = await failedOnce();
      paidAs('PENDING');
      const pending = await confirmPayment({ paymentId });
      expect(pending.ok === false && pending.error.code).toBe('PAYMENT_PENDING');
      state.portone = { ok: false, reason: 'unavailable' };
      const down = await confirmPayment({ paymentId });
      expect(down.ok === false && down.error.code).toBe('PAYMENT_CHECK_UNAVAILABLE');
    });
  });

  describe('정리 작업이 결제 안 함(ABANDONED)으로 둔 주문', () => {
    async function abandoned() {
      const paymentId = await started();
      Object.assign(state.orderRecords.get(paymentId)!, {
        status: 'failed',
        pgStatus: 'READY',
        failureCode: 'ABANDONED',
      });
      return paymentId;
    }

    it('포트원에 다시 묻고, 그 뒤 결제됐으면 결제 대기처럼 처리한다', async () => {
      const paymentId = await abandoned();
      const result = await confirmPayment({ paymentId });
      expect(state.portoneCalls).toEqual([paymentId]);
      expect(result.ok).toBe(true);
    });

    it('그 뒤 결제됐는데 확정할 수 없으면 자동 취소한다', async () => {
      const paymentId = await abandoned();
      state.confirmOverride = { ok: false, code: 'HOLD_EXPIRED' };
      expect(await confirmPayment({ paymentId })).toEqual(autoCancelFail('HOLD_EXPIRED'));
      expect(state.cancelCalls).toEqual([paymentId]);
    });

    it('아직 결제하지 않았으면(READY) code가 없어도 PAYMENT_CANCELLED', async () => {
      const paymentId = await abandoned();
      paidAs('READY');
      const result = await confirmPayment({ paymentId });
      expect(result.ok === false && result.error.code).toBe('PAYMENT_CANCELLED');
    });

    it('포트원에 결제가 없으면 PAYMENT_CANCELLED', async () => {
      const paymentId = await abandoned();
      state.portone = { ok: false, reason: 'not_found' };
      const result = await confirmPayment({ paymentId });
      expect(result.ok === false && result.error.code).toBe('PAYMENT_CANCELLED');
    });
  });

  it('포트원에 묻지 못하거나 모르는 상태면 PAYMENT_CHECK_UNAVAILABLE이고 주문은 그대로', async () => {
    const paymentId = await started();
    state.portone = { ok: false, reason: 'unavailable' };
    const down = await confirmPayment({ paymentId });
    expect(down.ok === false && down.error.code).toBe('PAYMENT_CHECK_UNAVAILABLE');
    paidAs('SOMETHING_NEW');
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const unknown = await confirmPayment({ paymentId });
    expect(unknown.ok === false && unknown.error.code).toBe('PAYMENT_CHECK_UNAVAILABLE');
    expect(state.outcomes).toEqual([]);
  });
});

describe('실패 흉내 스위치 DEV_FAKE_PAYMENT_FAILURE (로컬 개발만)', () => {
  it('로컬 개발에서 함수와 코드를 적으면 그 실패를 돌려준다', async () => {
    vi.stubEnv('NODE_ENV', 'development');
    vi.stubEnv('DEV_FAKE_PAYMENT_FAILURE', 'holdSlot:HELD_BY_OTHER');
    expect(await holdSlot(SLOT)).toEqual(
      fail('HELD_BY_OTHER', '다른 고객이 결제 중이에요. 잠시 후 다시 확인해 주세요'),
    );
    expect(state.acquireCalls).toEqual([]);
  });

  it('confirmPayment의 금액 불일치는 자동 취소한 모양, _NOT_CANCELLED를 붙이면 취소하지 못한 모양', async () => {
    vi.stubEnv('NODE_ENV', 'development');
    vi.stubEnv('DEV_FAKE_PAYMENT_FAILURE', 'confirmPayment:AMOUNT_MISMATCH');
    const cancelled = await confirmPayment({ paymentId: 'toori-any' });
    expect(cancelled.ok === false && cancelled.error).toMatchObject({
      code: 'AMOUNT_MISMATCH',
      autoCancelled: true,
    });
    vi.stubEnv('DEV_FAKE_PAYMENT_FAILURE', 'confirmPayment:AMOUNT_MISMATCH_NOT_CANCELLED');
    const notCancelled = await confirmPayment({ paymentId: 'toori-any' });
    expect(notCancelled.ok === false && notCancelled.error).toMatchObject({
      code: 'AMOUNT_MISMATCH',
      autoCancelled: false,
    });
    expect(state.portoneCalls).toEqual([]);
    expect(state.cancelCalls).toEqual([]);
  });

  it('다른 함수를 가리키거나 그 함수에 없는 코드면 평소대로', async () => {
    vi.stubEnv('NODE_ENV', 'development');
    vi.stubEnv('DEV_FAKE_PAYMENT_FAILURE', 'confirmPayment:PAYMENT_FAILED');
    expect((await holdSlot(SLOT)).ok).toBe(true);
    vi.stubEnv('DEV_FAKE_PAYMENT_FAILURE', 'holdSlot:AMOUNT_MISMATCH');
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    expect((await holdSlot(SLOT)).ok).toBe(true);
    expect(warn).toHaveBeenCalled();
  });

  it('로컬 개발이 아니면(테스트·배포) 꺼져 있다', async () => {
    vi.stubEnv('DEV_FAKE_PAYMENT_FAILURE', 'holdSlot:HELD_BY_OTHER');
    expect((await holdSlot(SLOT)).ok).toBe(true);
  });
});

describe('서비스 점검 (A-117, OPS-22)', () => {
  const HOUR = 60;
  /** 결제만 멈춤 점검. 시작·끝은 지금부터 몇 분 뒤인지 */
  const maintenance = (startsIn: number, endsIn: number) => {
    state.maintenance = { mode: 'payments_only', startsAt: at(startsIn), endsAt: at(endsIn) };
  };
  const blocked = { ok: false, error: { code: 'MAINTENANCE' } };
  const mine = { slotId: SLOT, shopName: '', menuName: '', startAt: NOW, holdExpiresAt: at(5) };

  it('점검 중이면 새로 홀딩하지 않고, 언제 다시 하면 되는지 알린다', async () => {
    maintenance(-1, 2 * HOUR);
    expect(await holdSlot(SLOT)).toEqual(
      fail('MAINTENANCE', '결제 점검 중이에요. 14:00 뒤에 다시 시도해 주세요.'),
    );
    expect(state.acquireCalls).toEqual([]);
  });

  it('예약한 점검은 시작 10분 전부터 새 홀딩만 막고, 그 전에는 막지 않는다', async () => {
    maintenance(11, 2 * HOUR);
    expect((await holdSlot(SLOT)).ok).toBe(true);
    maintenance(10, 2 * HOUR);
    expect(await holdSlot(OTHER_SLOT)).toMatchObject(blocked);
    expect(state.acquireCalls).toHaveLength(1);
    // 이미 홀딩 중인 손님은 점검이 시작될 때까지 결제를 끝낼 수 있다
    expect(await startPayment({ slotId: SLOT, ...AGREED })).toMatchObject({ ok: true });
  });

  it('이미 홀딩 중이면 새 홀딩이 아니라서 그 홀딩을 그대로 돌려준다', async () => {
    await holdSlot(SLOT);
    state.activeHold = mine;
    maintenance(5, 2 * HOUR);
    expect(await holdSlot(SLOT)).toMatchObject({ ok: true, data: { slotId: SLOT } });
    expect(state.activeHoldReads).toEqual([{ customerId: ME, now: NOW }]);
  });

  it.each([
    ['시작 10분 전', 10],
    ['점검 중', -1],
  ])(
    '%s에 다른 매물을 결제 중이면 ALREADY_HOLDING이 아니라 점검을 알리고, 결제 중인 매물은 그대로 둔다(#1053)',
    async (_when, startsIn) => {
      await holdSlot(SLOT);
      state.activeHold = mine;
      // 점검이 없으면 지금처럼 결제 중인 매물을 알린다
      expect(await holdSlot(OTHER_SLOT)).toMatchObject({
        error: { code: 'ALREADY_HOLDING', heldSlotId: SLOT },
      });

      maintenance(startsIn, 2 * HOUR);
      expect(await holdSlot(OTHER_SLOT)).toMatchObject(blocked);
      expect(state.releaseCalls).toEqual([]);
      expect(await holdSlot(SLOT)).toMatchObject({ ok: true, data: { slotId: SLOT } });
    },
  );

  it('점검 중이면 결제를 시작하지 않는다(주문을 만들지 않고 홀딩은 그대로)', async () => {
    await holdSlot(SLOT);
    maintenance(0, 2 * HOUR);
    expect(await startPayment({ slotId: SLOT, ...AGREED })).toMatchObject(blocked);
    expect(state.orders).toEqual([]);
    expect(await getMyHold(SLOT)).toMatchObject({ ok: true, data: { slotId: SLOT } });
  });

  it('끝 시각이 되면 저절로 다시 된다', async () => {
    maintenance(-2 * HOUR, 0);
    expect((await holdSlot(SLOT)).ok).toBe(true);
    expect((await startPayment({ slotId: SLOT, ...AGREED })).ok).toBe(true);
  });

  it.each(['payments_only', 'full'])(
    '비상 스위치 %s도 막고, 이미 결제한 건의 확인·홀딩 풀기·금액 보기는 열어 둔다',
    async (mode) => {
      await holdSlot(SLOT);
      const started = await startPayment({ slotId: SLOT, ...AGREED });
      if (!started.ok) throw new Error('startPayment 실패');

      vi.stubEnv('MAINTENANCE_MODE', mode);
      expect(await holdSlot(OTHER_SLOT)).toMatchObject(blocked);
      expect(await startPayment({ slotId: SLOT, ...AGREED })).toMatchObject(blocked);
      expect(await previewCheckoutAmount({ slotId: SLOT, couponId: null })).toMatchObject({
        ok: true,
      });
      expect(await confirmPayment({ paymentId: started.data.paymentId })).toEqual(
        ok({ reservationId: 'reservation-order-1', reservationCode: 'ABCD2345' }),
      );
      expect(await releaseHold(OTHER_SLOT)).toEqual(ok(null));
    },
  );

  it('점검 중에도 확정할 수 없는 결제의 자동 취소를 시도한다(이미 낸 돈이라 기다리지 않는다)', async () => {
    await holdSlot(SLOT);
    const started = await startPayment({ slotId: SLOT, ...AGREED });
    if (!started.ok) throw new Error('startPayment 실패');
    vi.stubEnv('MAINTENANCE_MODE', 'payments_only');
    state.confirmOverride = { ok: false, code: 'SLOT_SOLD' };
    expect(await confirmPayment({ paymentId: started.data.paymentId })).toMatchObject({
      error: { code: 'SLOT_SOLD', autoCancelled: true },
    });
    expect(state.cancelCalls).toEqual([started.data.paymentId]);
  });
});
