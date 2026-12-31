// 푸시를 기다리는 중·보내는 중이라는 표시 (#1023 서-12·서-18). 계산만 한다. 화면과 서버 어디서나 가져올 수 있다.
// 둘 다 '보내지 못함(failed)'과 이 표시로 적어 두고, 한 기기라도 받은 뒤에만 '보냄(sent)'으로 바꾼다.
// - 기다리는 중: 여러 사람에게 보내는 알림은 먼저 모두 이 표시로 적고, 보내는 일(push-queue.ts)이 차례로 꺼내 보낸다
// - 보내는 중: 보내다 서버가 멈추면 '보냄'이 아니라 이 표시로 남고, 운영자가 알림 목록 화면에서 다시 보낼 수 있다

export const SENDING_PREFIX = 'sending:';
export const QUEUED_PREFIX = 'queued:';

/** 광고성 푸시가 차례를 기다리다 밤 9시가 지나 보내지 않은 알림에 적는 값(알림함에는 있다) */
export const QUIET_PUSH_ERROR = 'quiet_hours';

/** 예약 리마인드가 차례를 기다리다 때가 지나 보내지 않은 알림에 적는 값(알림함에는 있다) */
export const TOO_LATE_PUSH_ERROR = 'too_late';

/** notifications.error에 적는 보내는 중 표시. 보내기 시작한 시각이 붙는다 */
export function sendingMark(startedAt: Date): string {
  return `${SENDING_PREFIX}${startedAt.toISOString()}`;
}

/** notifications.error에 적는 기다리는 중 표시. 기다리기 시작한 시각이 붙는다 */
export function queuedMark(queuedAt: Date): string {
  return `${QUEUED_PREFIX}${queuedAt.toISOString()}`;
}

export function isSendingMark(error: string): boolean {
  return error.startsWith(SENDING_PREFIX);
}

export function isQueuedMark(error: string): boolean {
  return error.startsWith(QUEUED_PREFIX);
}
