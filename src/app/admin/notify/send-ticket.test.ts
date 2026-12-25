// 알림 보내기 번호 (3-1 점검 56번). 같은 알림을 다시 누르면 같은 번호, 다른 알림이면 새 번호인지 본다.

import { describe, expect, it } from 'vitest';

import { sendTicketFor } from './send-ticket';

const NOTICE = { audience: 'customer', regionCodes: ['41271'], title: '주말 특가', body: '본문' };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

describe('sendTicketFor', () => {
  it('같은 알림을 다시 보내면 같은 번호다(연결이 끊긴 뒤 다시 누름)', () => {
    const first = sendTicketFor(null, NOTICE);
    expect(first.sendId).toMatch(UUID);
    expect(sendTicketFor(first, { ...NOTICE }).sendId).toBe(first.sendId);
  });

  it('제목·본문·받을 사람이 하나라도 바뀌면 새 번호다', () => {
    const first = sendTicketFor(null, NOTICE);
    for (const changed of [{ title: '평일 특가' }, { body: '다른 본문' }, { regionCodes: [] }]) {
      expect(sendTicketFor(first, { ...NOTICE, ...changed }).sendId).not.toBe(first.sendId);
    }
  });

  it('다 보낸 뒤(번호를 비운 뒤)에는 같은 내용이어도 새 번호다', () => {
    const first = sendTicketFor(null, NOTICE);
    expect(sendTicketFor(null, NOTICE).sendId).not.toBe(first.sendId);
  });
});
