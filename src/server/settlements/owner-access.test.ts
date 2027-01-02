// 원장님 정산 내역·정산서 함수(S-501·S-502)의 권한(docs/security-review.md 1장, X-102 "원장님은 본인 샵만").
// 다른 샵 id로 부르면 FORBIDDEN이고 아무것도 읽지 않는지, 원장님 모드가 아니면 막히는지, 내 샵이면 그 샵 id로만 읽는지 본다.
// 샵 확인 함수(requireShopOwner)는 진짜를 쓰고, 로그인한 계정과 DB 읽기만 가짜로 바꾼다(DB 없이 돈다).

import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { CurrentAccount } from '@/server/auth/current-account';

import type { SettlementRow } from './settlement-view';

const state = vi.hoisted(() => ({
  account: null as CurrentAccount | null,
  /** 불린 DB 읽기와 넘긴 샵 id */
  reads: [] as [string, unknown][],
  /** 샵의 끝난 예약으로 돌려줄 값 */
  rows: [] as SettlementRow[],
}));

/** DB 읽기를 기록하고 빈 값을 돌려주는 가짜 */
const reader = vi.hoisted(
  () => (name: string, empty: unknown) => async (_db: unknown, input: unknown) => {
    const shopId = typeof input === 'string' ? input : (input as { shopId?: string }).shopId;
    state.reads.push([name, shopId]);
    return empty;
  },
);

vi.mock('@/server/auth/current-account', () => ({
  checkCurrentAccount: async () => ({ account: state.account, unchecked: false }),
}));
vi.mock('@/server/auth', async () => ({
  requireShopOwner: (await import('@/server/auth/require')).requireShopOwner,
}));
vi.mock('@/db', () => ({ getDb: () => 'db' }));
vi.mock('@/lib/request-time', () => ({
  getRequestNow: async () => new Date('2026-11-23T03:00:00.000Z'),
}));
vi.mock('./settlement-store', () => ({
  readShopSettlementRows: async (db: unknown, input: unknown) => {
    await reader('readShopSettlementRows', null)(db, input);
    return state.rows;
  },
  readOutstandingPenalty: reader('readOutstandingPenalty', 0),
}));
vi.mock('./statement-store', () => ({
  readShopSettlements: reader('readShopSettlements', []),
  readUnpaidPenalties: reader('readUnpaidPenalties', []),
  readLastPayoutDate: reader('readLastPayoutDate', null),
  readPayoutAccount: reader('readPayoutAccount', null),
  readPenaltyCollections: async () => [],
}));

const { getSettlementItems } = await import('./get-settlement-items');
const { getSettlementStatement, getSettlementStatements } =
  await import('./get-settlement-statements');

const MY_SHOP = 'shop-mine';
const OTHER_SHOP = 'shop-other';

function account(extra: Partial<CurrentAccount>): CurrentAccount {
  return {
    userId: 'user-1',
    email: 'owner@seed.test',
    mode: 'owner',
    customerId: null,
    ownerId: 'owner-1',
    shopId: MY_SHOP,
    shopRole: 'owner',
    designer: null,
    isAdmin: false,
    ...extra,
  };
}

/** 세 함수를 그 샵 id로 부른다 */
const callAll = (shopId: string) =>
  Promise.all([
    getSettlementItems({ shopId, from: '2026-11-01', to: '2026-11-30' }),
    getSettlementStatements({ shopId, from: '2026-11-01', to: '2026-11-30' }),
    getSettlementStatement({ shopId, payoutDate: '2026-11-26' }),
  ]);

/** 11/20(금) 16시에 방문 처리한 일반 등급 예약. 이의제기 기한이 11/25 0시에 지나 11/26에 지급한다 */
function standardRow(extra: Partial<SettlementRow> = {}): SettlementRow {
  return {
    reservationId: 'reservation-1',
    reservationCode: '123456789012',
    status: 'completed',
    startAt: new Date('2026-11-20T15:00:00+09:00'),
    voidedAt: null,
    visitResult: 'visited',
    visitRecordedAt: new Date('2026-11-20T16:00:00+09:00'),
    cancelledAt: null,
    optionRejectedAt: null,
    cancelActor: null,
    cancelPenaltyRate: null,
    hasAdminRefund: false,
    menuName: '커트',
    listPrice: 50_000,
    salePrice: 45_000,
    optionsAmount: 0,
    skippedOptionsAmount: 0,
    platformFeeRate: 10,
    feeGrade: 'standard',
    discountRate: 10,
    couponUsed: false,
    hasOpenDispute: false,
    openDisputeReceivedAt: null,
    hasAdminHold: false,
    adminHoldCode: null,
    ownerPenalty: null,
    item: null,
    ...extra,
  };
}

/** 지급 예정 예약 하나와, 이의제기로 보류 중이라 정산서 목록에 줄로 나오는 예약 하나 */
const gradedRows = () => [
  standardRow(),
  standardRow({
    reservationId: 'reservation-2',
    hasOpenDispute: true,
    openDisputeReceivedAt: new Date('2026-11-21T10:00:00+09:00'),
  }),
];

beforeEach(() => {
  state.account = account({});
  state.reads = [];
  state.rows = [];
});

describe('원장님 정산 내역·정산서 권한', () => {
  it('원장님 A가 다른 샵 B의 id로 부르면 세 함수 모두 FORBIDDEN이고 아무것도 읽지 않는다', async () => {
    for (const result of await callAll(OTHER_SHOP)) {
      expect(result).toEqual({
        ok: false,
        error: { code: 'FORBIDDEN', message: '접근 권한이 없어요' },
      });
    }
    expect(state.reads).toEqual([]);
  });

  it('로그인하지 않았거나 고객 모드면 막고(관리자여도) 아무것도 읽지 않는다', async () => {
    state.account = null;
    for (const result of await callAll(MY_SHOP)) {
      expect(result).toMatchObject({ ok: false, error: { code: 'UNAUTHENTICATED' } });
    }
    state.account = account({ mode: 'customer', isAdmin: true });
    for (const result of await callAll(MY_SHOP)) {
      expect(result).toMatchObject({ ok: false, error: { code: 'WRONG_MODE' } });
    }
    expect(state.reads).toEqual([]);
  });

  it('같은 샵이어도 매니저·디자이너는 세 함수 모두 OWNER_ONLY이고 아무것도 읽지 않는다(S-415, MEMBER-08)', async () => {
    for (const shopRole of ['manager', 'designer'] as const) {
      state.account = account({ shopRole });
      for (const result of await callAll(MY_SHOP)) {
        expect(result).toMatchObject({ ok: false, error: { code: 'OWNER_ONLY' } });
      }
    }
    expect(state.reads).toEqual([]);
  });

  it('내 샵이면 세 함수 모두 내 샵 id로만 읽는다', async () => {
    await callAll(MY_SHOP);
    expect(state.reads.length).toBeGreaterThan(0);
    expect(new Set(state.reads.map(([, shopId]) => shopId))).toEqual(new Set([MY_SHOP]));
  });

  it('원장님에게는 세 함수 모두 줄마다 예약에 남긴 수수료 등급을 준다(S-506, SETTLE-31)', async () => {
    state.rows = gradedRows();
    for (const result of await callAll(MY_SHOP)) {
      expect(result.ok).toBe(true);
      expect(JSON.stringify(result)).toContain('"feeGrade":"standard"');
    }
  });

  // 계정마다 '정산·통계 보기'를 켤 수 있게 되면(#1197) 매니저·디자이너도 비율은 보지만 등급은 보지 않는다
  it('매니저·디자이너에게는 어떤 답에도 수수료 등급이 들어가지 않는다(S-506, SETTLE-31)', async () => {
    state.rows = gradedRows();
    for (const shopRole of ['manager', 'designer'] as const) {
      state.account = account({ shopRole });
      for (const result of await callAll(MY_SHOP)) {
        expect(JSON.stringify(result)).not.toContain('"feeGrade":"standard"');
      }
    }
  });

  it('DB에 없는 0년의 지급일이면 조회하지 않고 정산서가 없다고 답한다(#1023 61번)', async () => {
    const result = await getSettlementStatement({ shopId: MY_SHOP, payoutDate: '0000-01-01' });
    expect(result).toMatchObject({ ok: false, error: { code: 'STATEMENT_NOT_FOUND' } });
    expect(state.reads).toEqual([]);
  });
});
