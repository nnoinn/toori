// 결제 실패 뒤 다음 행동 (J11, C-406, D12). 화면이 실패 코드로 고른다.

import { maintenanceMessageOf } from '@/lib/maintenance-message';
import { CUSTOMER_HOME } from '@/server/auth/paths';
import type { PaymentError } from '@/server/payments/errors';

import type { CompletedReservation } from './actions';

export type FailureAction = { label: string; href: string };

/** 결제 확인 요청이 서버에 닿지 않았을 때(인터넷 끊김 등). 화면에서만 만든다 */
export const CONFIRM_FAILED: PaymentError = {
  code: 'CONFIRM_FAILED',
  message: '결제 결과를 확인하지 못했어요. 잠시 후 다시 확인해 주세요',
};

/**
 * 결제 확인 요청이 실패로 끝났을 때 보여 줄 것. 전체 점검이 막 시작해서 막힌 것이면 문구만 점검 문구로 바꾼다.
 * "확인하지 못했어요"만 보이면 돈만 나간 줄 안다(#1159, 12/29 nnoinn). 코드는 같아서 제목과 '다시 확인'은 그대로다
 */
export function confirmFailure(caught: unknown): PaymentError {
  return { ...CONFIRM_FAILED, message: maintenanceMessageOf(caught) ?? CONFIRM_FAILED.message };
}

/**
 * 결제 결과를 아직 모르는 코드(#155): 결제사가 처리 중이거나, 포트원에 묻지 못했거나, 요청이 서버에 닿지 않았다.
 * 실패가 아니라서 '다시 확인'으로 결제 확인을 다시 부른다(다시 불러도 같은 예약이라 두 번 확정되지 않는다)
 */
const RECHECK_CODES: readonly string[] = [
  'PAYMENT_PENDING',
  'PAYMENT_CHECK_UNAVAILABLE',
  CONFIRM_FAILED.code,
];

export function canRecheck(error: PaymentError): boolean {
  return RECHECK_CODES.includes(error.code);
}

/**
 * - 결제창을 닫았거나 결제가 안 됐고 홀딩이 남았으면: 예약 확인으로 돌아가 남은 시간 안에 다시 결제(D12)
 * - 홀딩이 끝났으면: 그 매물 상세에서 다시 예약
 * - 이미 예약한 매물이라 이번 결제를 취소했으면(두 탭에서 결제, #1073): 앞 결제로 한 예약이 있으니 내 예약으로.
 *   손님이 가장 궁금한 것은 "내 예약이 제대로 됐나"다(12/25 nnoinn)
 * - 자동 취소(환불)했거나 결제 정보를 못 찾으면: 고객 홈
 */
export function failureAction(error: PaymentError): FailureAction {
  if (error.code === 'ALREADY_RESERVED') return { label: '내 예약 보기', href: '/reservations' };
  if (error.autoCancelled) return { label: '홈으로', href: CUSTOMER_HOME };
  if (error.slotId && (error.code === 'PAYMENT_CANCELLED' || error.code === 'PAYMENT_FAILED')) {
    return error.holdActive
      ? { label: '예약 확인으로 돌아가기', href: `/checkout/${error.slotId}` }
      : { label: '매물 다시 보기', href: `/slots/${error.slotId}` };
  }
  return { label: '홈으로', href: CUSTOMER_HOME };
}

/**
 * 결제 결과 주소를 나중에 다시 열었을 때(#1012 40번, 12/25 nnoinn): 결제 확인은 처음 확정한 예약을 그대로 돌려주므로,
 * 그 사이 취소됐거나(손님·원장님 사정·합의 후·운영자 취소, 예정이던 예약의 무효) 이용을 마친(노쇼, 이용 뒤 무효 포함)
 * 예약이면 "예약이 확정됐어요" 대신 예약 상세로 보낸다. 예약 상세가 지금 상태를 보여 준다. 예정이면 null(결과 화면 그대로)
 */
export function reopenedResultPath(
  reservationId: string,
  status: CompletedReservation['status'],
): string | null {
  return status === 'confirmed' ? null : `/reservations/${reservationId}`;
}
