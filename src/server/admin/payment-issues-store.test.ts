// 환불 사유를 더하고 '멈춘 환불'(STUCK_REFUND_REASONS)에 넣는 것을 잊지 않게 한다(OPS-02).
// 예약 무효가 빠져 있어서, 무효 환불이 멈춰도 운영자 화면에 나오지 않았다(12/28, #1174)

import { describe, expect, it } from 'vitest';

import { REFUND_REASONS, type RefundReason } from '@/db/schema/refunds';

import { STUCK_REFUND_REASONS } from './payment-issues-store';

/** 멈춘 환불 목록에 넣지 않는 사유와 그 이유. 돈이 돌아간 뒤에만 저장해서 진행 중으로 남을 수 없는 것만 적는다 */
const NEVER_STUCK: Partial<Record<RefundReason, string>> = {
  auto_cancel:
    '포트원 취소가 끝난 뒤에 저장한다(recordAutoCancel). 취소하지 못하면 주문이 남아 정리되지 않은 주문 목록에 보인다',
  admin_exception: '포트원에서 이미 끝난 취소를 받아 적는다(앱을 거치지 않은 운영자 취소)',
};

describe('멈춘 환불로 볼 사유 (OPS-02)', () => {
  it('환불 사유는 모두 멈춘 환불 목록에 있거나, 넣지 않는 이유가 적혀 있다', () => {
    const covered: string[] = [...STUCK_REFUND_REASONS, ...Object.keys(NEVER_STUCK)];
    expect(
      REFUND_REASONS.filter((reason) => !covered.includes(reason)),
      '멈춘 환불 목록에 없는 환불 사유가 있어요. 진행 중으로 저장하는 사유면 STUCK_REFUND_REASONS에 넣고 [다시 시도]도 되게 해 주세요. 돈이 돌아간 뒤에만 저장하면 이 파일의 NEVER_STUCK에 이유를 적어 주세요',
    ).toEqual([]);
  });

  it('목록에 있는 사유를 넣지 않는 이유에도 적어 두지 않았다', () => {
    expect(STUCK_REFUND_REASONS.filter((reason) => reason in NEVER_STUCK)).toEqual([]);
  });
});
