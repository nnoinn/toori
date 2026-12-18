// 예약 상세의 환불 내역(#528 제안 4번, 11/21 정찬형). 화면과 테스트가 같이 쓴다.
// 환불은 예약 하나에 보통 한 번이지만, 고객 취소로 일부 돌려받은 뒤 무효가 되면 나머지를 한 번 더 돌려받는다(VOID-02).
// 한 번이면 지금처럼 이름 없이, 두 번 이상이면 줄마다 이름을 붙이고 돌려받은 금액 합계를 둔다. 무효 환불에는 위약금이 없어서 위약금 줄을 뺀다.
// 하지 않은 옵션 환불(S-111 ②)은 취소가 아니라 이용을 마친 예약의 돈이라 한 번이어도 이름을 붙이고, 위약금이 없어서 위약금 줄을 뺀다

import type { RefundReason } from '@/db/schema/refunds';

export type MyRefund = {
  reason: RefundReason;
  refundAmount: number;
  penaltyAmount: number;
  penaltyRate: number;
  /** ISO */
  processedAt: string;
};

export type RefundHistoryRow = {
  /** 환불이 두 번 이상이거나 하지 않은 옵션 환불일 때만 붙는 이름(예약 취소, 예약 무효 등) */
  label: string | null;
  refundAmount: number;
  /** 무효·하지 않은 옵션 환불이면 null(위약금 줄을 그리지 않는다) */
  penalty: { amount: number; rate: number } | null;
  processedAt: string;
};

/** 손님이 보는 환불 이름. 자동 취소(예약 전 결제 취소)는 예약 상세에 오지 않지만 이름은 둔다 */
const REFUND_LABEL: Record<RefundReason, string> = {
  customer_cancel: '예약 취소',
  owner_fault: '원장님 사정 취소',
  agreed_cancel: '합의 후 취소',
  admin_exception: '운영자 처리',
  auto_cancel: '자동 취소',
  void: '예약 무효',
  option_skipped: '하지 않은 옵션',
};

/** 위약금이 없는 환불(위약금 줄을 그리지 않는다) */
const NO_PENALTY: ReadonlySet<RefundReason> = new Set(['void', 'option_skipped']);

/** 한 번이어도 이름을 붙이는 환불. 이용을 마친 예약의 환불이라 이름이 없으면 무슨 돈인지 알 수 없다 */
const ALWAYS_LABELED: ReadonlySet<RefundReason> = new Set(['option_skipped']);

/** 끝난 환불들 → 환불 내역 칸. 없으면 null(칸을 그리지 않는다) */
export function refundHistory(
  refunds: MyRefund[],
): { rows: RefundHistoryRow[]; total: number | null } | null {
  if (refunds.length === 0) return null;
  const several = refunds.length > 1;
  const rows = [...refunds]
    .sort((a, b) => a.processedAt.localeCompare(b.processedAt))
    .map((refund) => ({
      label: several || ALWAYS_LABELED.has(refund.reason) ? REFUND_LABEL[refund.reason] : null,
      refundAmount: refund.refundAmount,
      penalty: NO_PENALTY.has(refund.reason)
        ? null
        : { amount: refund.penaltyAmount, rate: refund.penaltyRate },
      processedAt: refund.processedAt,
    }));
  return {
    rows,
    total: several ? rows.reduce((sum, row) => sum + row.refundAmount, 0) : null,
  };
}

/**
 * 결제 내역의 '환불 뒤 결제 금액'(#877 리뷰 12/17 nnoinn): 결제 금액에서 끝난 환불을 사유와 상관없이 모두 뺀, 실제로 낸 금액.
 * 환불이 없으면 null(줄을 두지 않는다)
 */
export function paidAfterRefunds(paidAmount: number, refunds: MyRefund[]): number | null {
  if (refunds.length === 0) return null;
  const refunded = refunds.reduce((sum, refund) => sum + refund.refundAmount, 0);
  return Math.max(0, paidAmount - refunded);
}
