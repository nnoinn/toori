// 원장님 사정 취소 뒤 [다시 열기] 서버 함수 (S-110, SAME-05·07, #787). 권한 점검표(docs/security-review.md)의 두 줄.
// 원장님과 매니저가 한다(S-415, MEMBER-23). 디자이너는 막고, 다른 샵 예약은 로그인한 사람의 샵 id로만 찾아서 열지 않는다.
// 다시 열 수 있는지·한 번만 여는지는 src/server/slots/same-time.db.test.ts가 본다. DB와 다른 확인은 가짜로 바꾼다

import { beforeEach, describe, expect, it, vi } from 'vitest';

import { fail, ok } from '@/lib/result';

import { readOwnerFaultReopen, reopenOwnerFaultSameTime } from './actions';

const RESERVATION_ID = '11111111-1111-4111-8111-111111111111';
const NOW = new Date('2026-12-10T03:00:00Z');
const OWNER = { userId: 'owner-user', ownerId: 'owner-a', shopId: 'shop-a', role: 'owner' };

const state = vi.hoisted(() => ({
  auth: null as unknown,
  read: [] as unknown[],
  reopened: [] as unknown[],
  /** 남긴 샵 작업 기록 */
  recorded: [] as unknown[],
  /** 트랜잭션 안에서 불렸는지 */
  inTransaction: false,
}));

vi.mock('@/server/auth', () => ({ requireManager: async () => state.auth }));
vi.mock('@/lib/request-time', () => ({ getRequestNow: async () => NOW }));
vi.mock('next/cache', () => ({ refresh: () => {} }));
vi.mock('@/db', () => ({
  getDb: () => ({
    transaction: async (run: (tx: string) => Promise<unknown>) => {
      state.inTransaction = true;
      try {
        return await run('tx');
      } finally {
        state.inTransaction = false;
      }
    },
  }),
}));
vi.mock('@/server/shop-actions', () => ({
  recordShopActions: async (tx: unknown, actor: unknown, entries: unknown) => {
    state.recorded.push({ tx, inTransaction: state.inTransaction, actor, entries });
  },
}));
vi.mock('@/server/slots/same-time', () => ({
  readSameTimeReopen: async (_db: unknown, input: unknown) => {
    state.read.push(input);
    return { status: 'available', slotCount: 2, windowCount: 1 };
  },
  reopenSameTimeAfterOwnerFault: async (tx: unknown, input: unknown) => {
    state.reopened.push({ tx, inTransaction: state.inTransaction, input });
    return { status: 'reopened', slotCount: 2, windowCount: 1 };
  },
}));

beforeEach(() => {
  state.auth = ok(OWNER);
  state.read = [];
  state.reopened = [];
  state.recorded = [];
});

describe('readOwnerFaultReopen: [다시 열기] 상태', () => {
  it('로그인한 원장님의 샵 id와 서버 시각으로 읽는다', async () => {
    expect(await readOwnerFaultReopen(RESERVATION_ID)).toEqual(
      ok({ status: 'available', slotCount: 2, windowCount: 1 }),
    );
    expect(state.read).toEqual([{ reservationId: RESERVATION_ID, shopId: 'shop-a', now: NOW }]);
  });
});

describe('reopenOwnerFaultSameTime: [다시 열기]', () => {
  it('로그인한 원장님의 샵 id로 한 트랜잭션 안에서 열고 연 개수를 돌려준다', async () => {
    expect(await reopenOwnerFaultSameTime(RESERVATION_ID)).toEqual(
      ok({ status: 'reopened', slotCount: 2, windowCount: 1 }),
    );
    expect(state.reopened).toEqual([
      {
        tx: 'tx',
        inTransaction: true,
        input: { reservationId: RESERVATION_ID, shopId: 'shop-a', now: NOW },
      },
    ]);
    // 누가 열었는지 같은 트랜잭션에 남긴다(MEMBER-18)
    expect(state.recorded).toEqual([
      {
        tx: 'tx',
        inTransaction: true,
        actor: OWNER,
        entries: [
          {
            action: 'reservation.reopen',
            targetId: RESERVATION_ID,
            detail: { slotCount: 2, windowCount: 1 },
          },
        ],
      },
    ]);
  });
});

describe('매니저', () => {
  it('매니저도 자기 샵의 예약을 읽고 열며, 기록에는 매니저가 한 일로 남긴다', async () => {
    const manager = { userId: 'staff-user', ownerId: 'staff-a', shopId: 'shop-a', role: 'manager' };
    state.auth = ok(manager);

    expect(await readOwnerFaultReopen(RESERVATION_ID)).toMatchObject({ ok: true });
    expect(await reopenOwnerFaultSameTime(RESERVATION_ID)).toMatchObject({
      data: { status: 'reopened' },
    });
    expect(state.read).toMatchObject([{ shopId: 'shop-a' }]);
    expect(state.reopened).toMatchObject([{ input: { shopId: 'shop-a' } }]);
    expect(state.recorded).toMatchObject([{ actor: manager }]);
  });
});

describe('막히는 경우', () => {
  it('디자이너면 그 이유를 주고 읽지도 열지도 않는다', async () => {
    const forbidden = fail('MANAGER_ONLY', '원장님이나 매니저만 할 수 있어요');
    state.auth = forbidden;

    expect(await readOwnerFaultReopen(RESERVATION_ID)).toEqual(forbidden);
    expect(await reopenOwnerFaultSameTime(RESERVATION_ID)).toEqual(forbidden);
    expect(state.read).toEqual([]);
    expect(state.reopened).toEqual([]);
  });

  it('모양이 틀린 예약 id는 원장님 사정 취소 예약이 아닌 것으로 보고 DB를 보지 않는다', async () => {
    expect(await readOwnerFaultReopen('not-a-uuid')).toEqual(ok({ status: 'not_owner_fault' }));
    expect(await reopenOwnerFaultSameTime('not-a-uuid')).toEqual(ok({ status: 'not_owner_fault' }));
    expect(state.read).toEqual([]);
    expect(state.reopened).toEqual([]);
  });
});
