// 푸시를 보내는 중이라는 표시 (#1023 서-12). 계산만 한다. 화면과 서버 어디서나 가져올 수 있다.
// 보내기 전에 '보내지 못함(failed)'과 이 표시로 적어 두고, 한 기기라도 받은 뒤에만 '보냄(sent)'으로 바꾼다.
// 그래서 보내다 서버가 멈추면 '보냄'이 아니라 이 표시로 남고, 운영자가 알림 확인 화면에서 다시 보낼 수 있다.

const SENDING_PREFIX = 'sending:';

/** notifications.error에 적는 표시. 보내기 시작한 시각이 붙는다 */
export function sendingMark(startedAt: Date): string {
  return `${SENDING_PREFIX}${startedAt.toISOString()}`;
}

export function isSendingMark(error: string): boolean {
  return error.startsWith(SENDING_PREFIX);
}
