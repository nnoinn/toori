// 빠진 예약 확정·취소 알림 보내기 (#1023 서-13). 예약 작업(/api/cron/reminders)이 5분마다 부른다.
// 저장한 뒤 알림을 보내기 전에 서버가 멈추면 손님도 원장님도 모른다. 그런 알림을 찾아서 보낸다.
// 원래 보내던 함수(alerts.ts)를 그대로 불러서 문구가 같고, 같은 알림은 한 사람에게 한 번만 가므로 이미 받은 사람에게는 다시 가지 않는다.
// 거래 알림이라 밤 시간 제한이 없다.

import 'server-only';

import type { getDb } from '@/db';
import { MISSED_ALERT_HOURS, MISSED_ALERT_WAIT_MINUTES } from '@/server/policy/notifications';

import {
  sendAgreedCancelResult,
  sendOwnerFaultCancelled,
  sendPaymentAutoCancelled,
  sendReservationCancelled,
  sendReservationConfirmed,
  sendReservationVoided,
} from './alerts';
import { type MissedBookingAlert, readMissedBookingAlerts } from './missed-booking-alert-store';

type Db = ReturnType<typeof getDb>;

const MINUTE_MS = 60_000;
/** 동시에 보내는 수 */
const SEND_CONCURRENCY = 10;

export type MissedAlertSummary = {
  /** 빠져서 이번에 보낸 예약(자동 취소는 주문) 수. 보내지 못한 것도 센다 */
  due: number;
  failed: number;
};

function send(db: Db, alert: MissedBookingAlert, now: Date): Promise<void> {
  switch (alert.kind) {
    case 'confirmed':
      return sendReservationConfirmed(db, alert.reservationId);
    case 'cancelled':
      return sendReservationCancelled(db, alert.reservationId, { by: alert.by, now });
    case 'owner_fault':
      return sendOwnerFaultCancelled(db, alert.reservationId, alert);
    case 'agreed_cancel':
      // 동의 알림의 키는 요청이 아니라 예약 id다(finish-cancel.ts와 같다)
      return sendAgreedCancelResult(db, {
        reservationId: alert.reservationId,
        requestId: alert.reservationId,
        result: 'agreed',
      });
    case 'voided':
      return sendReservationVoided(db, alert.reservationId, alert);
    case 'auto_cancelled':
      return sendPaymentAutoCancelled(db, alert.orderId);
  }
}

/**
 * 빠진 알림을 모두 보낸다. 하나가 실패해도 나머지는 보내고, 실패한 것은 다음 실행(5분 뒤)이 다시 찾는다.
 * 방금 끝난 것은 응답 뒤에 보내는 중일 수 있어서 MISSED_ALERT_WAIT_MINUTES가 지난 것부터 본다
 */
export async function sendMissedBookingAlerts(db: Db, now: Date): Promise<MissedAlertSummary> {
  const missed = await readMissedBookingAlerts(db, {
    after: new Date(now.getTime() - MISSED_ALERT_HOURS * 60 * MINUTE_MS),
    until: new Date(now.getTime() - MISSED_ALERT_WAIT_MINUTES * MINUTE_MS),
  });
  let failed = 0;
  for (let start = 0; start < missed.length; start += SEND_CONCURRENCY) {
    const results = await Promise.allSettled(
      missed.slice(start, start + SEND_CONCURRENCY).map((alert) => send(db, alert, now)),
    );
    for (const result of results) {
      if (result.status === 'fulfilled') continue;
      failed += 1;
      console.error(
        '[notify] 빠진 예약 알림 실패:',
        result.reason instanceof Error ? result.reason.name : 'unknown',
      );
    }
  }
  return { due: missed.length, failed };
}
