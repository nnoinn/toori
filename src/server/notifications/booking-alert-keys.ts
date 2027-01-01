// 예약 확정·취소 알림의 이름과 중복 막는 키 (#131). 계산만 한다.
// 보내는 쪽(alerts.ts)과 빠진 알림을 찾는 쪽(missed-booking-alert-store.ts, #1023 서-13)이 같이 쓴다. 둘이 다르면 이미 간 알림을 빠졌다고 본다.

export const BOOKING_EVENTS = {
  confirmed: 'reservation.confirmed',
  /** 손님 취소와 운영자 취소 */
  cancelled: 'reservation.cancelled',
  ownerFaultCancelled: 'reservation.owner_fault_cancelled',
  /** 매니저가 원장님 사정으로 취소했을 때 샵에(S-415, MEMBER-23) */
  ownerFaultCancelledByManager: 'reservation.owner_fault_cancelled_by_manager',
  /** 이의제기로 시작한 뒤에 원장님 사정 취소가 됐을 때 샵에(A-104) */
  ownerFaultCancelledByDispute: 'reservation.owner_fault_cancelled_by_dispute',
  agreedCancelled: 'reservation.agreed_cancel_agreed',
  voided: 'reservation.voided',
  /** 예약을 확정하지 못해 결제를 돌려줬다. 예약이 없어서 id는 주문 id다 */
  paymentAutoCancelled: 'payment.auto_cancelled',
} as const;
export type BookingEvent = (typeof BOOKING_EVENTS)[keyof typeof BOOKING_EVENTS];

/** 같은 예약(자동 취소는 주문)의 같은 알림이 한 사람에게 한 번만 가게 막는 키 */
export function bookingAlertKey(event: BookingEvent, to: 'customer' | 'owner', id: string): string {
  return `${event}:${to}:${id}`;
}
