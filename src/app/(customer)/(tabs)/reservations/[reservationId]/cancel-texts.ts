// 예약 취소 확인 창 문구 (J13, C-503). 금액은 서버 미리보기(previewRefund) 그대로 쓰고, 여기서는 문구만 만든다.
// 화면과 서버 어디서나 쓴다. 숫자는 정책값(REFUND_BANDS 등)에서만 온다.

import { formatWon } from '@/lib/format';
import { NO_SHOW_PENALTY_RATE, REFUND_BANDS } from '@/server/policy';

import { refundPolicyLines } from '../../slots/[slotId]/detail-format';

/**
 * 이 취소에 적용되는 환불 규정 한 줄(매물 상세·결제 동의와 같은 문구). 구간마다 위약금 비율이 달라서 비율로 찾는다.
 * 예: 30 → "24시간 이상 남음: 70% 환불(위약금 30%)". 맞는 구간이 없으면 null
 */
export function appliedRefundRule(penaltyRate: number): string | null {
  const index = REFUND_BANDS.findIndex((band) => band.penaltyRate === penaltyRate);
  return index === -1 ? null : refundPolicyLines(REFUND_BANDS, NO_SHOW_PENALTY_RATE)[index];
}

/** 취소한 뒤 안내. 돌려줄 금액이 0원이면(쿠폰으로 전액 결제 등) 환불 문구 대신 그 사실을 알린다 */
export function cancelDoneText(refundAmount: number): string {
  return refundAmount > 0
    ? `${formatWon(refundAmount)}을 환불해 드려요.`
    : '돌려드릴 결제 금액은 없어요.';
}

/**
 * [예약 취소하기]를 눌렀는데 답을 받지 못했을 때(인터넷이 끊기는 등, #1012 12/25 사용자 결정). 서버에서는 취소됐을 수도
 * 있어서 "못 했다"고 하지 않는다. 다시 누르면 이미 취소된 예약은 서버가 막고(ALREADY_CANCELLED) 창을 닫으면 상세를 새로
 * 읽는다. 서버가 분명히 거절한 경우는 서버 문구를 그대로 쓴다
 */
export const CANCEL_UNKNOWN_MESSAGE =
  '취소됐는지 확인하지 못했어요. 인터넷을 확인하고 다시 눌러 주세요';
