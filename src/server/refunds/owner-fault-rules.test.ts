// 시작한 뒤에 확인된 원장님 사정 취소(이의제기 결론 [원장님 사정 취소로 바꿈], A-104)의 규칙.
// 시작 전 취소(S-409)의 규칙은 owner-fault-cancel.test.ts가 서버 함수로 보고, 두 취소가 만나는 곳만 여기서 본다.

import { describe, expect, it } from 'vitest';

import {
  ownerFaultChangeBlock,
  ownerFaultChangeRequest,
  type OwnerFaultChangeState,
  ownerFaultRequest,
} from './owner-fault-rules';
import type { RequestedCancel } from './refund-store';

const NOW = new Date('2026-11-02T10:00:00+09:00');

/** 방문으로 처리된 예약의 확인 중인 이의제기 */
const OPEN: OwnerFaultChangeState = {
  disputeStatus: 'open',
  status: 'completed',
  cancelActor: null,
  voidedAt: null,
  settlementBundled: false,
  otherRefundInProgress: false,
};
const block = (extra: Partial<OwnerFaultChangeState>) =>
  ownerFaultChangeBlock({ ...OPEN, ...extra });

describe('ownerFaultChangeBlock', () => {
  it('확인 중인 이의제기의 예약은 방문·노쇼로 처리됐든 아직 처리 전이든 바꿀 수 있다', () => {
    expect(block({ status: 'completed' })).toBeNull();
    expect(block({ status: 'confirmed' })).toBeNull();
  });

  it('이미 결론을 기록했으면 ALREADY_RESOLVED', () => {
    expect(block({ disputeStatus: 'resolved' })).toBe('ALREADY_RESOLVED');
  });

  it('손님이 먼저 취소했으면 CUSTOMER_CANCELLED, 그 밖의 취소면 ALREADY_CANCELLED', () => {
    expect(block({ status: 'cancelled', cancelActor: 'customer' })).toBe('CUSTOMER_CANCELLED');
    for (const cancelActor of ['owner_fault', 'agreed', 'admin', 'system'] as const) {
      expect(block({ status: 'cancelled', cancelActor })).toBe('ALREADY_CANCELLED');
    }
  });

  it('무효로 한 예약은 손님이 취소했던 것이라도 ALREADY_VOIDED(무효로 처리하라고 다시 안내하지 않는다)', () => {
    expect(block({ voidedAt: NOW })).toBe('ALREADY_VOIDED');
    expect(block({ voidedAt: NOW, status: 'cancelled', cancelActor: 'customer' })).toBe(
      'ALREADY_VOIDED',
    );
  });

  it('정산에 묶였거나 다른 환불이 진행 중이면 막는다', () => {
    expect(block({ settlementBundled: true })).toBe('SETTLEMENT_BUNDLED');
    expect(block({ otherRefundInProgress: true })).toBe('REFUND_IN_PROGRESS');
  });
});

describe('ownerFaultChangeRequest', () => {
  const TARGET = { paidAmount: 52_000, refundedAmount: 0, requested: null };

  it('결제액에서 이미 돌려준 금액을 뺀 나머지를 모두 돌려주고 위약금은 없다', () => {
    expect(ownerFaultChangeRequest(TARGET, NOW)).toEqual({
      reason: 'owner_fault',
      band: null,
      penaltyRate: 0,
      refundAmount: 52_000,
      penaltyAmount: 0,
      requestedAt: NOW,
    });
    expect(ownerFaultChangeRequest({ ...TARGET, refundedAmount: 10_000 }, NOW).refundAmount).toBe(
      42_000,
    );
    expect(ownerFaultChangeRequest({ ...TARGET, refundedAmount: 52_000 }, NOW).refundAmount).toBe(
      0,
    );
  });

  it('포트원에서 더 많이 돌려준 기록이 있어도 음수로 돌려주지 않는다', () => {
    expect(ownerFaultChangeRequest({ ...TARGET, refundedAmount: 60_000 }, NOW).refundAmount).toBe(
      0,
    );
  });

  it('진행 중인 것이 있으면 처음 저장한 값 그대로다', () => {
    const requested: RequestedCancel = {
      reason: 'owner_fault',
      band: null,
      penaltyRate: 0,
      refundAmount: 41_000,
      penaltyAmount: 0,
      requestedAt: new Date('2026-11-02T09:00:00+09:00'),
    };
    expect(ownerFaultChangeRequest({ ...TARGET, requested }, NOW)).toBe(requested);
  });
});

describe('ownerFaultRequest(시작 전 취소)', () => {
  it('이의제기에서 바꾸는 중이어도 방문·노쇼로 처리된 예약은 시작 전 취소로 이어서 하지 않는다', () => {
    const requested: RequestedCancel = {
      reason: 'owner_fault',
      band: null,
      penaltyRate: 0,
      refundAmount: 42_000,
      penaltyAmount: 0,
      requestedAt: NOW,
    };
    const target = {
      reservationId: 'reservation-1',
      orderId: 'order-1',
      slotId: 'slot-1',
      paymentId: 'payment-1',
      paidAmount: 52_000,
      refundedAmount: 10_000,
      startAt: new Date('2026-11-01T15:00:00+09:00'),
      bookedAt: new Date('2026-10-31T15:00:00+09:00'),
      bookingAmount: 52_000,
      couponAmount: 0,
      requested,
      voidInProgress: false,
    };
    expect(ownerFaultRequest({ ...target, status: 'completed' }, NOW)).toEqual({
      ok: false,
      code: 'ALREADY_STARTED',
    });
    // 아직 처리 전인 예약이면 같은 취소라 저장한 값으로 이어서 한다
    expect(ownerFaultRequest({ ...target, status: 'confirmed' }, NOW)).toEqual({
      ok: true,
      requested,
    });
  });
});
