// 서브관리자(매니저·디자이너) 계정도 원장님 계정과 똑같이 지키는 규칙 (MEMBER-20·21, S-415).
// - MEMBER-20: 입점 승인 전이거나 운영자가 게시를 멈춘 샵에서는 누구도 매물을 올리지 못한다
// - MEMBER-21: 원장님 쪽 계정으로는 예약·결제를 할 수 없고, 같은 로그인으로 고객 계정을 따로 만들면 예약할 수 있다
// 실제 서버 함수를 테스트 DB에서 부르고, 로그인·시각·포트원·푸시와 요청이 있어야 도는 Next.js 도구만 가짜로 바꾼다(fakes.ts)

import { and, asc, eq } from 'drizzle-orm';
import { afterAll, afterEach, beforeEach, expect, it, vi } from 'vitest';

import {
  customers,
  menus,
  owners,
  reservations,
  shopMembers,
  shops,
  slots,
  slotWindows,
} from '@/db/schema';
import { relistSlot } from '@/app/owner/(console)/slots/actions';
import { checkSlotDraft, createSlot } from '@/app/owner/(console)/slots/new/actions';
import { seenMenu } from '@/app/owner/(console)/slots/seen-menu';
import { createWindows } from '@/app/owner/(console)/slots/window/actions';
import { createCustomerAccount } from '@/server/auth/customer-account';
import { requireMember } from '@/server/auth';
import { confirmPayment, holdSlot, startPayment } from '@/server/payments/checkout';
import { PUBLISH_PAUSE_CODES } from '@/server/policy/admin-notice';
import { holdWindowSlot } from '@/server/slot-windows/actions';

import { createTestDesigner, createTestShop, createTestUser, testSlot } from '../db/fixtures';
import { closeTestDb, describeDb, type TestTx, withRollback } from '../db/test-db';
import { bookSlot, publishSlot } from './booking';
import { dataOf, flow, resetFlow, signIn } from './fakes';

vi.mock('@/db', async () => (await import('./fakes')).fakeDb);
vi.mock('@/lib/request-time', async () => (await import('./fakes')).fakeRequestTime);
vi.mock('@/server/supabase/server', async () => (await import('./fakes')).fakeSupabase);
vi.mock('next/headers', async () => (await import('./fakes')).fakeNextHeaders);
vi.mock('next/server', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/server')>()),
  ...(await import('./fakes')).fakeNextServer,
}));
// 저장한 뒤 화면을 다시 그리는 refresh()는 요청 안에서만 돈다
vi.mock('next/cache', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/cache')>()),
  refresh: () => {},
}));
vi.mock('@/server/payments/portone', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/server/payments/portone')>()),
  ...(await import('./fakes')).fakePortOne,
}));
vi.mock('@/server/notifications/send-web-push', async () => (await import('./fakes')).fakeWebPush);

const kst = (dateTime: string) => new Date(`${dateTime}:00+09:00`);
const NOW = kst('2026-11-01T11:00');

/**
 * 계정마다 올릴 매물의 시각. 같은 디자이너의 매물은 겹칠 수 없어서 서로 다른 시각에 올린다.
 * again은 다시 올릴 취소 매물(11/1), slot은 한 시술 매물, window는 시간대(11/2)
 */
const TIMES = {
  owner: { again: ['14:00', '15:00'], slot: '10:00', window: ['14:00', '16:00'] },
  manager: { again: ['15:00', '16:00'], slot: '11:00', window: ['16:00', '18:00'] },
  designer: { again: ['16:00', '17:00'], slot: '12:00', window: ['18:00', '20:00'] },
} as const;
type Role = keyof typeof TIMES;
const ROLES = Object.keys(TIMES) as Role[];

/** 원장님, 매니저, 디자이너 민지가 있는 샵. 메뉴는 민지의 커트 하나라 세 계정 모두 올릴 수 있다 */
async function setup(tx: TestTx, shopValues: Partial<typeof shops.$inferInsert>) {
  flow.db = tx;
  flow.now = NOW;
  const shop = await createTestShop(tx, shopValues);
  const [{ ownerId }] = await tx
    .select({ ownerId: shops.ownerId })
    .from(shops)
    .where(eq(shops.id, shop.shopId));
  const minji = await createTestDesigner(tx, shop.shopId, '민지');
  const [menu] = await tx
    .update(menus)
    .set({ designerId: minji, designerName: '민지' })
    .where(eq(menus.id, shop.menuId))
    .returning();
  const addStaff = async (staff: { designerId?: string; isManager?: boolean }) => {
    const userId = await createTestUser(tx);
    const [account] = await tx
      .insert(owners)
      .values({ userId, name: '김민지', phone: '000-0000-0000' })
      .returning({ id: owners.id });
    await tx.insert(shopMembers).values({
      shopId: shop.shopId,
      ownerId: account.id,
      role: 'staff',
      isManager: staff.isManager ?? false,
      designerId: staff.designerId ?? null,
      invitedBy: ownerId,
      joinedAt: kst('2026-10-25T12:00'),
    });
    return userId;
  };
  const users: Record<Role, string> = {
    owner: shop.createdBy,
    manager: await addStaff({ isManager: true }),
    designer: await addStaff({ designerId: minji }),
  };
  return { shop, minji, menu, users };
}
type Base = Awaited<ReturnType<typeof setup>>;

/** 그 계정으로 매물을 올리는 서버 함수 넷: 등록 확인, 등록, 취소된 매물 다시 올리기, 시간대 등록 */
async function postingCalls(tx: TestTx, base: Base, role: Role) {
  const { shop, menu, minji } = base;
  const times = TIMES[role];
  const [cancelled] = await tx
    .insert(slots)
    .values(
      testSlot(shop, times.again[0], times.again[1], {
        status: 'cancelled',
        designerId: minji,
        designerName: '민지',
      }),
    )
    .returning({ id: slots.id });
  const slotInput = {
    menuId: menu.id,
    startAt: kst(`2026-11-02T${times.slot}`).toISOString(),
    discountRate: 10,
    newCustomerOnly: false,
    seen: seenMenu(menu),
  };
  const windowInput = {
    ranges: [
      {
        startAt: kst(`2026-11-02T${times.window[0]}`).toISOString(),
        endAt: kst(`2026-11-02T${times.window[1]}`).toISOString(),
      },
    ],
    menus: [{ menuId: menu.id, discountRate: 10 }],
    newCustomerOnly: false,
  };
  return {
    checkSlotDraft: () => checkSlotDraft(shop.shopId, slotInput),
    createSlot: () => createSlot(shop.shopId, slotInput),
    relistSlot: () => relistSlot(shop.shopId, cancelled.id, seenMenu(menu)),
    createWindows: () => createWindows(shop.shopId, windowInput, [seenMenu(menu)]),
  };
}

/** 그 샵에 판매 중으로 올라간 것: 한 시술 매물과 시간대의 시작 시각(한국 시각 '일 시') */
async function postedOf(tx: TestTx, shopId: string) {
  const label = (at: Date) =>
    new Date(at.getTime() + 9 * 3_600_000).toISOString().slice(8, 16).replace('T', ' ');
  const single = await tx
    .select({ startAt: slots.startAt })
    .from(slots)
    .where(and(eq(slots.shopId, shopId), eq(slots.status, 'published')))
    .orderBy(asc(slots.startAt));
  const windows = await tx
    .select({ startAt: slotWindows.startAt })
    .from(slotWindows)
    .where(eq(slotWindows.shopId, shopId))
    .orderBy(asc(slotWindows.startAt));
  return {
    slots: single.map((row) => label(row.startAt)),
    windows: windows.map((row) => label(row.startAt)),
  };
}

/** 새 매물을 올릴 수 없는 샵과 그때의 실패 코드 */
const BLOCKED_SHOPS = [
  ['승인 대기', { status: 'pending' }, 'SHOP_NOT_APPROVED'],
  ['반려', { status: 'rejected', rejectionReason: '서류 확인 필요' }, 'SHOP_NOT_APPROVED'],
  [
    '게시 멈춤',
    {
      status: 'approved',
      publishPausedAt: kst('2026-10-31T12:00'),
      publishPausedReason: '확인 중',
      publishPausedCode: PUBLISH_PAUSE_CODES[0],
    },
    'PUBLISH_PAUSED',
  ],
] as const;

const codeOf = (result: { ok: boolean; error?: { code: string } }) =>
  result.ok ? 'ok' : result.error!.code;

describeDb('승인 전·게시를 멈춘 샵의 매니저와 디자이너 (MEMBER-20, 실제 DB)', () => {
  beforeEach(resetFlow);
  afterAll(closeTestDb);

  it.each(BLOCKED_SHOPS)(
    '%s 샵이면 매물을 올리는 함수 넷이 모두 막힌다',
    async (_name, shopValues, code) => {
      await withRollback(async (tx) => {
        const base = await setup(tx, shopValues);
        for (const role of ROLES) {
          const calls = await postingCalls(tx, base, role);
          signIn(base.users[role], 'owner');
          const codes: Record<string, string> = {};
          for (const [name, call] of Object.entries(calls)) codes[name] = codeOf(await call());
          expect({ role, ...codes }).toEqual({
            role,
            checkSlotDraft: code,
            createSlot: code,
            relistSlot: code,
            createWindows: code,
          });
        }
        expect(await postedOf(tx, base.shop.shopId)).toEqual({ slots: [], windows: [] });
      });
    },
  );

  it('승인되고 게시를 멈추지 않은 샵이면 세 계정 모두 같은 값으로 올릴 수 있다', async () => {
    await withRollback(async (tx) => {
      const base = await setup(tx, { status: 'approved' });
      for (const role of ROLES) {
        const calls = await postingCalls(tx, base, role);
        signIn(base.users[role], 'owner');
        expect([role, codeOf(await calls.checkSlotDraft())]).toEqual([role, 'ok']);
        expect([role, codeOf(await calls.createSlot())]).toEqual([role, 'ok']);
        // 다시 올리면 대시보드로 보낸다
        await expect(calls.relistSlot()).rejects.toThrow('NEXT_REDIRECT');
        expect([role, codeOf(await calls.createWindows())]).toEqual([role, 'ok']);
      }
      expect(await postedOf(tx, base.shop.shopId)).toEqual({
        slots: ['01 14:00', '01 15:00', '01 16:00', '02 10:00', '02 11:00', '02 12:00'],
        windows: ['02 14:00', '02 16:00', '02 18:00'],
      });
    });
  });
});

describeDb('매니저와 디자이너의 예약 (MEMBER-21, 실제 DB)', () => {
  beforeEach(() => {
    resetFlow();
    // 결제 시작은 포트원 상점 값이 있어야 결제창 값을 돌려준다. 가짜 값이고 포트원은 부르지 않는다
    vi.stubEnv('NEXT_PUBLIC_PORTONE_STORE_ID', 'store-flow-test');
    vi.stubEnv('NEXT_PUBLIC_PORTONE_CHANNEL_KEY', 'channel-flow-test');
  });
  afterEach(() => {
    vi.unstubAllEnvs();
  });
  afterAll(closeTestDb);

  const TARGET = {
    startAt: kst('2026-11-02T15:00'),
    endAt: kst('2026-11-02T16:00'),
    publishAt: kst('2026-11-01T10:00'),
  };

  it.each(['manager', 'designer'] as const)(
    '원장님 쪽으로 들어온 %s는 홀딩도 결제도 할 수 없고, 고객 계정이 없으면 고객 쪽으로 들어와도 막힌다',
    async (role) => {
      await withRollback(async (tx) => {
        const { users } = await setup(tx, { status: 'approved' });
        const slotId = await publishSlot(
          tx,
          await createTestShop(tx, { status: 'approved' }),
          TARGET,
        );
        const calls = async () => ({
          holdSlot: codeOf(await holdSlot(slotId)),
          holdWindowSlot: codeOf(
            await holdWindowSlot({
              windowId: crypto.randomUUID(),
              menuId: crypto.randomUUID(),
              startAt: TARGET.startAt.toISOString(),
            }),
          ),
          startPayment: codeOf(
            await startPayment({ slotId, refundPolicyAgreed: true, bookerInfoAgreed: true }),
          ),
          confirmPayment: codeOf(await confirmPayment({ paymentId: 'payment-1' })),
        });
        const allOf = (code: string) => ({
          holdSlot: code,
          holdWindowSlot: code,
          startPayment: code,
          confirmPayment: code,
        });

        signIn(users[role], 'owner');
        expect(await calls()).toEqual(allOf('WRONG_MODE'));
        signIn(users[role], 'customer');
        expect(await calls()).toEqual(allOf('NO_CUSTOMER_ACCOUNT'));

        const [slot] = await tx
          .select({ status: slots.status, holdExpiresAt: slots.holdExpiresAt })
          .from(slots)
          .where(eq(slots.id, slotId));
        expect(slot).toEqual({ status: 'published', holdExpiresAt: null });
      });
    },
  );

  it.each(['manager', 'designer'] as const)(
    '%s가 같은 로그인으로 고객 계정을 만들면 그 계정으로 예약하고, 샵 연결은 그대로다',
    async (role) => {
      await withRollback(async (tx) => {
        const { users, shop } = await setup(tx, { status: 'approved' });
        const userId = users[role];

        signIn(userId, 'owner');
        const before = dataOf(await requireMember());
        // 가입하면 결과를 돌려주지 않고 홈으로 보낸다
        await expect(
          createCustomerAccount({
            agreements: {
              age14: true,
              service: true,
              privacy: true,
              location: true,
              marketing: false,
            },
            name: '김민지',
            phone: '010-0000-0000',
          }),
        ).rejects.toThrow('NEXT_REDIRECT');
        const [{ customerId }] = await tx
          .select({ customerId: customers.id })
          .from(customers)
          .where(eq(customers.userId, userId));

        const booked = await bookSlot(tx, {
          ...TARGET,
          shop: await createTestShop(tx, { status: 'approved' }),
          customer: { userId, customerId },
          browseAt: NOW,
          paidAt: kst('2026-11-01T11:05'),
        });
        const [reservation] = await tx
          .select({ customerId: reservations.customerId, status: reservations.status })
          .from(reservations)
          .where(eq(reservations.id, booked.reservationId));
        expect(reservation).toEqual({ customerId, status: 'confirmed' });

        // 고객 계정이 생겨도 원장님 쪽 계정은 그대로 샵에 연결돼 있고, 그쪽으로는 여전히 예약하지 못한다
        signIn(userId, 'owner');
        expect(dataOf(await requireMember())).toEqual(before);
        expect(before).toMatchObject({ shopId: shop.shopId, role });
        expect(codeOf(await holdSlot(booked.slotId))).toBe('WRONG_MODE');
      });
    },
  );
});
