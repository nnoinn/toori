// DB 테스트에서 같이 쓰는 데이터 만들기 (docs/tech-guide.md 3-4 "DB 테스트").
// withRollback 안에서 부른다. 만든 데이터는 테스트가 끝나면 되돌려진다.

import { and, eq } from 'drizzle-orm';
import { authUsers } from 'drizzle-orm/supabase';

import {
  designers,
  customers,
  menus,
  optionRefundRequestItems,
  optionRefundRequests,
  orders,
  owners,
  profiles,
  type ReservationStatus,
  reservations,
  shops,
  type SlotStatus,
  slots,
  slotWindowMenus,
  slotWindows,
} from '@/db/schema';
import type { SeenShopValues } from '@/server/shops/seen-values-rules';
import { MENU_DURATION_STEP_MINUTES, SLOT_START_STEP_MINUTES } from '@/server/policy';

import type { TestTx } from './test-db';

/** 가짜 샵 위치(안산시청 근처) */
export const TEST_LOCATION = { lng: 126.8308, lat: 37.3219 };

/** 로그인 정보(auth.users)와 profiles 한 줄. 돌려주는 값은 profiles.id(= auth.users.id) */
export async function createTestUser(tx: TestTx) {
  const userId = crypto.randomUUID();
  await tx.insert(authUsers).values({ id: userId });
  await tx.insert(profiles).values({ id: userId, email: `${userId}@test.invalid` });
  return userId;
}

/** 로그인 정보와 profiles를 count명만큼 한 번에 만든다. 받을 사람이 많은 알림 테스트에 쓴다(NOTI-23) */
export async function createTestUsers(tx: TestTx, count: number): Promise<string[]> {
  const ids = Array.from({ length: count }, () => crypto.randomUUID());
  await tx.insert(authUsers).values(ids.map((id) => ({ id })));
  await tx.insert(profiles).values(ids.map((id) => ({ id, email: `${id}@test.invalid` })));
  return ids;
}

/** 고객 계정. 홀딩·예약 테스트에 쓴다 */
export async function createTestCustomer(tx: TestTx) {
  const userId = await createTestUser(tx);
  const [customer] = await tx
    .insert(customers)
    .values({ userId, name: '테스트 고객', nickname: '테스트 고객' })
    .returning();
  return { userId, customerId: customer.id };
}

/**
 * 원장님 계정 → 샵 → 메뉴(커트 20,000원 60분)를 만들고 매물에 필요한 id를 돌려준다.
 * 샵 상태 등 바꿀 값은 shop으로 넘긴다. 예: createTestShop(tx, { status: 'approved' })
 */
export async function createTestShop(tx: TestTx, shop: Partial<typeof shops.$inferInsert> = {}) {
  const userId = await createTestUser(tx);
  const [owner] = await tx
    .insert(owners)
    .values({ userId, name: '테스트 원장', phone: '000-0000-0000' })
    .returning();
  const [row] = await tx
    .insert(shops)
    .values({
      ownerId: owner.id,
      name: '테스트 미용실',
      category: 'hair',
      phone: '000-0000-0000',
      roadAddress: '경기 안산시 단원구 테스트로 1',
      sido: '경기',
      sigungu: '안산시 단원구',
      sigunguCode: '41273',
      location: TEST_LOCATION,
      businessName: '테스트 미용실',
      representativeName: '테스트 원장',
      businessRegistrationNumber: '000-00-00000',
      openedOn: '2026-01-01',
      businessDocPath: 'test/business-doc.pdf',
      ...shop,
    })
    .returning();
  const [menu] = await tx
    .insert(menus)
    .values({
      shopId: row.id,
      serviceType: 'cut',
      name: '커트',
      listPrice: 20000,
      durationMinutes: 60,
      sortOrder: 0,
    })
    .returning();
  return { shopId: row.id, menuId: menu.id, createdBy: userId };
}

export type TestShop = Awaited<ReturnType<typeof createTestShop>>;

/** 운영자가 입점 심사 화면을 지금 열었을 때 보는 값(AIREVIEW-14). 승인·반려할 때 같이 넘긴다 */
export async function seenShop(
  db: Pick<TestTx, 'select'>,
  shopId: string,
): Promise<SeenShopValues> {
  const [row] = await db.select().from(shops).where(eq(shops.id, shopId));
  return {
    category: row.category,
    businessName: row.businessName,
    representativeName: row.representativeName,
    businessRegistrationNumber: row.businessRegistrationNumber,
    openedOn: row.openedOn,
    businessDocPath: row.businessDocPath,
    shopName: row.name,
    roadAddress: row.roadAddress,
    addressDetail: row.addressDetail,
  };
}

/** 원장님 화면 조회에 넘기는 범위(S-415): 그 샵 원장님이면 샵 전체 */
export function ownerScope(shopId: string) {
  return { shopId, role: 'owner', designerId: null } as const;
}

/** 원장님 화면 조회에 넘기는 범위(S-415): 그 샵 디자이너면 자기 디자이너 것만 */
export function designerScope(shopId: string, designerId: string) {
  return { shopId, role: 'designer', designerId } as const;
}

/** 그 샵의 디자이너(S-414)를 만들고 id를 돌려준다. 숨김·순서 등은 extra로 넘긴다 */
export async function createTestDesigner(
  tx: TestTx,
  shopId: string,
  name: string,
  extra: Partial<typeof designers.$inferInsert> = {},
): Promise<string> {
  const [row] = await tx
    .insert(designers)
    .values({ shopId, name, sortOrder: 0, ...extra })
    .returning({ id: designers.id });
  return row.id;
}

/**
 * 메뉴·매물·시간대 서비스·막은 시간에 넣을 디자이너 이름과 그 디자이너(S-414). 같은 시간 묶음은 디자이너(id)로 보므로 둘을 같이 넣는다.
 * 그 샵에 그 이름의 디자이너가 있으면 그 사람, 없으면 만든다. 이름이 null이면 '정하지 않음'(둘 다 null)
 */
export async function designerNamed(
  tx: TestTx,
  shopId: string,
  name: string | null,
): Promise<{ designerName: string | null; designerId: string | null }> {
  if (name === null) return { designerName: null, designerId: null };
  const [found] = await tx
    .select({ id: designers.id })
    .from(designers)
    .where(and(eq(designers.shopId, shopId), eq(designers.name, name)));
  return {
    designerName: name,
    designerId: found?.id ?? (await createTestDesigner(tx, shopId, name)),
  };
}

/**
 * 매물 한 건의 값(넣지는 않는다). 시각은 'HH:MM'(2026-11-01, 한국 시간). 기본은 게시중·30% 할인.
 * 소요 시간은 끝 − 시작이다(D10). 시작 시각과 소요 시간이 정책 단위(#108, 30분)가 아니면 멈춘다
 */
export function testSlot(
  ids: TestShop,
  start: string,
  end: string,
  extra: Partial<typeof slots.$inferInsert> = {},
) {
  const at = (hm: string) => new Date(`2026-11-01T${hm}:00+09:00`);
  const minutesOf = (hm: string) => {
    const [h, m] = hm.split(':').map(Number);
    return h * 60 + m;
  };
  const durationMinutes = minutesOf(end) - minutesOf(start);
  if (
    minutesOf(start) % SLOT_START_STEP_MINUTES !== 0 ||
    durationMinutes % MENU_DURATION_STEP_MINUTES !== 0
  ) {
    throw new Error(
      `testSlot: 매물 시작 시각은 ${SLOT_START_STEP_MINUTES}분, 소요 시간은 ${MENU_DURATION_STEP_MINUTES}분 단위로 넣어요(#108). 받은 값 ${start}~${end}`,
    );
  }
  return {
    ...ids,
    serviceType: 'cut',
    menuName: '커트',
    listPrice: 20000,
    durationMinutes,
    discountRate: 30,
    salePrice: 14000,
    startAt: at(start),
    endAt: at(end),
    publishAt: new Date('2026-10-30T10:00:00+09:00'),
    status: 'published',
    ...extra,
  } satisfies typeof slots.$inferInsert;
}

/** 예약 상태에 맞는 매물 상태(확정 → 예약됨, 이용 완료 → 완료, 취소 → 취소) */
const SLOT_STATUS_OF = {
  confirmed: 'reserved',
  completed: 'completed',
  cancelled: 'cancelled',
} as const satisfies Record<ReservationStatus, SlotStatus>;

/**
 * 매물 → 주문(결제 완료) → 예약 한 벌. 매물 상태는 예약 상태에 맞춘다. 시각은 testSlot과 같은 'HH:MM'.
 * 노쇼·취소 시각 등 예약에 더 넣을 값은 reservation으로, 할인율·시간대·디자이너 등 매물에 더 넣을 값은 slotExtra로 넘긴다.
 * 예: createTestReservation(tx, shop, customerId, '09:00', '10:00', 'completed', { visitResult: 'no_show' })
 */
export async function createTestReservation(
  tx: TestTx,
  shop: TestShop,
  customerId: string,
  start: string,
  end: string,
  status: ReservationStatus,
  reservation: Partial<typeof reservations.$inferInsert> = {},
  slotExtra: Partial<typeof slots.$inferInsert> = {},
) {
  const [slot] = await tx
    .insert(slots)
    .values(testSlot(shop, start, end, { status: SLOT_STATUS_OF[status], ...slotExtra }))
    .returning();
  const [order] = await tx
    .insert(orders)
    .values({
      paymentId: `test_${crypto.randomUUID()}`,
      slotId: slot.id,
      customerId,
      salePrice: slot.salePrice,
      amount: slot.salePrice,
      refundPolicyVersion: 'test',
      refundPolicyAgreedAt: new Date('2026-10-30T10:00:00+09:00'),
      status: 'confirmed',
      paidAt: new Date('2026-10-30T10:05:00+09:00'),
    })
    .returning();
  // 예약 번호는 유일해야 해서, 여러 테스트 파일이 동시에 돌아도 겹치지 않게 무작위로 만든다
  const [row] = await tx
    .insert(reservations)
    .values({
      code: `T${crypto.randomUUID().slice(0, 8)}`,
      slotId: slot.id,
      orderId: order.id,
      customerId,
      status,
      ...reservation,
    })
    .returning();
  return { slot, order, reservation: row };
}

/**
 * 취소된 예약을 한꺼번에 여러 개 만든다. 쪽으로 나뉘는 목록(#1010)처럼 줄이 많이 필요한 테스트에 쓴다.
 * 매물·주문·예약을 종류마다 한 번에 넣어서 빠르다. 취소된 매물은 같은 시각에 여러 개 있을 수 있다
 */
export async function createManyTestReservations(
  tx: TestTx,
  shop: TestShop,
  customerId: string,
  count: number,
) {
  const madeSlots = await tx
    .insert(slots)
    .values(
      Array.from({ length: count }, () =>
        testSlot(shop, '09:00', '10:00', { status: SLOT_STATUS_OF.cancelled }),
      ),
    )
    .returning();
  const madeOrders = await tx
    .insert(orders)
    .values(
      madeSlots.map((slot) => ({
        paymentId: `test_${crypto.randomUUID()}`,
        slotId: slot.id,
        customerId,
        salePrice: slot.salePrice,
        amount: slot.salePrice,
        refundPolicyVersion: 'test',
        refundPolicyAgreedAt: new Date('2026-10-30T10:00:00+09:00'),
        status: 'confirmed',
        paidAt: new Date('2026-10-30T10:05:00+09:00'),
      })),
    )
    .returning();
  return tx
    .insert(reservations)
    .values(
      madeOrders.map((order) => ({
        code: `T${crypto.randomUUID().slice(0, 8)}`,
        slotId: order.slotId,
        orderId: order.id,
        customerId,
        status: 'cancelled',
      })),
    )
    .returning();
}

/**
 * 받지 않은 옵션 환불 신청(S-111 ③) 하나와 신청한 옵션 하나(기장 추가). 상태에 맞는 나머지 칸(답 기한·넘긴 시각·답한 계정)은 여기서 채운다.
 * 답한 신청은 answered에 답한 시각과 결과를 준다. 예: createTestOptionRefundRequest(tx, reservationId, { requestedAt, answered: { at, result: 'rejected' } })
 */
export async function createTestOptionRefundRequest(
  tx: TestTx,
  reservationId: string,
  input: {
    requestedAt: Date;
    /** 답하지 않은 신청의 상태. 안 주면 원장님 답 기다림(pending) */
    status?: 'pending' | 'admin_review' | 'closed';
    answered?: { at: Date; result: 'refunded' | 'rejected' };
  },
) {
  const { requestedAt, status = 'pending', answered } = input;
  const answerDueAt = new Date(requestedAt.getTime() + 24 * 60 * 60 * 1000);
  const [request] = await tx
    .insert(optionRefundRequests)
    .values({
      reservationId,
      requestedAt,
      answerDueAt,
      ...(answered
        ? {
            status: 'answered',
            answeredAt: answered.at,
            answeredBy: await createTestUser(tx),
            rejectReason: answered.result === 'rejected' ? '기장을 추가했어요' : null,
          }
        : { status, escalatedAt: status === 'admin_review' ? answerDueAt : null }),
    })
    .returning({ id: optionRefundRequests.id });
  await tx.insert(optionRefundRequestItems).values({
    requestId: request.id,
    optionId: 'opt-long',
    result: answered?.result ?? null,
  });
  return request.id;
}

/**
 * 게시 중인 1시간짜리 시간대를 from부터 한 시간마다 count개 만든다. 시간대가 아주 많을 때(#1023 서-19)를 보는 테스트에 쓴다.
 * 서비스는 시간대마다 샵의 기본 메뉴(커트 60분) 하나고, service로 값을 바꾼다. 시작 순서대로 시간대 id를 준다
 */
export async function createManyTestWindows(
  tx: TestTx,
  shop: TestShop,
  count: number,
  input: { from: Date; service?: Partial<typeof slotWindowMenus.$inferInsert> },
): Promise<string[]> {
  const hour = 60 * 60 * 1000;
  const made = await tx
    .insert(slotWindows)
    .values(
      Array.from({ length: count }, (_, index) => ({
        shopId: shop.shopId,
        startAt: new Date(input.from.getTime() + index * hour),
        endAt: new Date(input.from.getTime() + (index + 1) * hour),
        publishAt: new Date('2026-10-30T13:00:00+09:00'),
        status: 'published',
        createdBy: shop.createdBy,
      })),
    )
    .returning({ id: slotWindows.id });
  await tx.insert(slotWindowMenus).values(
    made.map((window) => ({
      windowId: window.id,
      menuId: shop.menuId,
      serviceType: 'cut',
      menuName: '커트',
      listPrice: 20000,
      durationMinutes: 60,
      discountRate: 10,
      salePrice: 18000,
      ...input.service,
    })),
  );
  return made.map((window) => window.id);
}
