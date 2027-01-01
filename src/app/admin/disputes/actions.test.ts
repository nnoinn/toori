// 운영자 이의제기 화면이 부르는 서버 함수: 처리한 뒤 화면을 새로 읽는지 (A-104).

import { revalidatePath } from 'next/cache';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { changeToOwnerFault } from '@/server/refunds/dispute-owner-fault';
import { ownerFaultChangeFail } from '@/server/refunds/dispute-owner-fault-errors';

import { changeToOwnerFaultAction } from './actions';

vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('@/server/disputes/admin', () => ({
  registerKakaoDispute: vi.fn(),
  resolveDispute: vi.fn(),
}));
vi.mock('@/server/refunds/dispute-owner-fault', () => ({ changeToOwnerFault: vi.fn() }));

const INPUT = { disputeId: 'dispute', memo: '샵이 닫혀 있던 것을 확인함' };

beforeEach(() => vi.clearAllMocks());

describe('원장님 사정 취소로 바꾸기', () => {
  it('끝났거나 환불 결과를 기다리면 화면을 새로 읽고, 받은 결과를 그대로 준다', async () => {
    const done = {
      ok: true as const,
      data: { disputeId: 'dispute', reservationId: 'reservation', refundAmount: 14_000 },
    };
    for (const result of [done, ownerFaultChangeFail('CHANGE_FINISHING')]) {
      vi.mocked(revalidatePath).mockClear();
      vi.mocked(changeToOwnerFault).mockResolvedValue(result);
      expect(await changeToOwnerFaultAction(INPUT)).toEqual(result);
      expect(changeToOwnerFault).toHaveBeenLastCalledWith(INPUT);
      expect(revalidatePath).toHaveBeenCalledExactlyOnceWith('/admin', 'layout');
    }
  });

  it('바뀐 것이 없으면 새로 읽지 않는다(고른 결론과 메모가 남는다)', async () => {
    for (const code of ['REFUND_FAILED', 'CUSTOMER_CANCELLED', 'MEMO_REQUIRED'] as const) {
      const failed = ownerFaultChangeFail(code);
      vi.mocked(changeToOwnerFault).mockResolvedValue(failed);
      expect(await changeToOwnerFaultAction(INPUT)).toEqual(failed);
    }
    expect(revalidatePath).not.toHaveBeenCalled();
  });
});
