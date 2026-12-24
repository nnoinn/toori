/** 보내려는 알림 하나와 그 번호. 서버는 같은 번호로는 한 사람에게 한 번만 보낸다(target-notify/deliver.ts) */
export type SendTicket = { content: string; sendId: string };

/**
 * 보내기 번호를 정한다. 연결이 끊겨 결과를 못 받고 같은 알림을 다시 보내면 같은 번호라 두 번 가지 않고,
 * 내용이나 받을 사람을 바꿨으면 다른 알림이라 새 번호다. 다 보냈으면 화면이 last를 비워서 다음 알림은 새 번호로 보낸다
 */
export function sendTicketFor(last: SendTicket | null, notice: unknown): SendTicket {
  const content = JSON.stringify(notice);
  return last?.content === content ? last : { content, sendId: crypto.randomUUID() };
}
