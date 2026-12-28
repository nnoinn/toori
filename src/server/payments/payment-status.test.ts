// 포트원 결제 상태마다 주문을 어떻게 할지 (X-201, W12·W13). 저장은 가짜로 바꿔서 무엇을 부르는지만 본다.
// 상태 이름의 근거: 포트원 V2 결제 조회 API의 status

import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { getDb } from '@/db';

import { applyPaymentStatus } from './payment-status';
import type { PortOnePayment } from './portone';
import { recordFailedPayment, settlePaidOrder } from './settle-order';

vi.mock('./settle-order', () => ({ recordFailedPayment: vi.fn(), settlePaidOrder: vi.fn() }));

const DB = {} as ReturnType<typeof getDb>;
const ORDER = { orderId: 'order-1', paymentId: 'pay-1', amount: 21000 };
const NOW = new Date('2026-12-27T03:00:00Z');

function apply(status: string) {
  const payment: PortOnePayment = {
    status,
    amountTotal: ORDER.amount,
    currency: 'KRW',
    paidAt: null,
    method: null,
    failureReason: null,
    failureCode: null,
    cancellations: [],
    cancelInProgress: false,
  };
  return applyPaymentStatus(DB, ORDER, payment, NOW);
}

describe('applyPaymentStatus', () => {
  const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it.each(['READY', 'PENDING', 'VIRTUAL_ACCOUNT_ISSUED'])(
    '%s는 아직 결제하는 중이라 주문을 그대로 두고, 오류로 남기지 않는다',
    async (status) => {
      expect(await apply(status)).toBe('left');
      expect(settlePaidOrder).not.toHaveBeenCalled();
      expect(recordFailedPayment).not.toHaveBeenCalled();
      expect(logged).not.toHaveBeenCalled();
    },
  );

  it('모르는 상태면 주문을 건드리지 않고, 우리가 알 수 있게 오류로 남긴다', async () => {
    expect(await apply('SOMETHING_NEW')).toBe('left');
    expect(settlePaidOrder).not.toHaveBeenCalled();
    expect(recordFailedPayment).not.toHaveBeenCalled();
    expect(logged).toHaveBeenCalledWith(expect.stringContaining('포트원'), 'SOMETHING_NEW');
  });

  it.each(['FAILED', 'CANCELLED', 'PARTIAL_CANCELLED'])('%s는 실패로 적는다', async (status) => {
    expect(await apply(status)).toBe('failed');
    expect(recordFailedPayment).toHaveBeenCalledOnce();
    expect(settlePaidOrder).not.toHaveBeenCalled();
  });
});
