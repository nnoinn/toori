// 답하지 않은 옵션 환불 신청 넘기기 (S-111 ③ 4번, #825). 답 기한이 지난 신청마다 운영자 확인으로 넘기고 손님과 원장님에게 알리는지,
// 한 건이 실패하거나 그사이 바뀌어도 나머지를 계속하는지 본다. DB 저장은 가짜로 바꾼다(실제 저장은 option-refund-request-store.db.test.ts).

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { getDb } from '@/db';

const NOW = new Date('2026-11-12T03:00:00.000Z');
const state = vi.hoisted(() => ({
  due: [] as { requestId: string; reservationId: string }[],
  read: [] as unknown[],
  escalated: [] as unknown[],
  sent: [] as unknown[],
  /** 원장님에게 보낸 알림 */
  ownerSent: [] as unknown[],
  /** 그사이 원장님이 답했거나 닫힌 신청 */
  changed: null as string | null,
  saveFailsOn: null as string | null,
  notifyFailsOn: null as string | null,
  ownerNotifyFailsOn: null as string | null,
}));

vi.mock('./option-refund-request-store', () => ({
  readDueOptionRefunds: async (_db: unknown, input: unknown) => {
    state.read.push(input);
    return state.due;
  },
  escalateOptionRefundRequest: async (_db: unknown, input: { requestId: string }) => {
    if (input.requestId === state.saveFailsOn) throw new Error('db down');
    state.escalated.push(input);
    return input.requestId !== state.changed;
  },
}));
vi.mock('@/server/notifications/alerts', () => ({
  sendOptionRefundEscalated: async (_db: unknown, input: { requestId: string }) => {
    if (input.requestId === state.notifyFailsOn) throw new Error('push down');
    state.sent.push(input);
  },
  sendOptionRefundUnanswered: async (_db: unknown, input: { requestId: string }) => {
    if (input.requestId === state.ownerNotifyFailsOn) throw new Error('push down');
    state.ownerSent.push(input);
  },
}));

const { escalateDueOptionRefunds } = await import('./option-refund-escalation');
const db = 'db' as unknown as ReturnType<typeof getDb>;

const FIRST = { requestId: 'request-1', reservationId: 'reservation-1' };
const SECOND = { requestId: 'request-2', reservationId: 'reservation-2' };

beforeEach(() => {
  state.due = [FIRST, SECOND];
  state.read = [];
  state.escalated = [];
  state.sent = [];
  state.ownerSent = [];
  state.changed = null;
  state.saveFailsOn = null;
  state.notifyFailsOn = null;
  state.ownerNotifyFailsOn = null;
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('escalateDueOptionRefunds', () => {
  it('답 기한이 지난 신청마다 서버 시각으로 운영자 확인으로 넘기고 손님과 원장님에게 알린다', async () => {
    expect(await escalateDueOptionRefunds(db, NOW)).toEqual({
      due: 2,
      escalated: 2,
      skipped: 0,
      failed: 0,
      notifyFailed: 0,
    });
    expect(state.read).toEqual([{ now: NOW, limit: 200 }]);
    expect(state.escalated).toEqual([
      { requestId: 'request-1', now: NOW },
      { requestId: 'request-2', now: NOW },
    ]);
    expect(state.sent).toEqual([FIRST, SECOND]);
    expect(state.ownerSent).toEqual([FIRST, SECOND]);
    expect(console.error).not.toHaveBeenCalled();
  });

  it('그사이 원장님이 답했거나 예약이 끝나 닫힌 신청은 건너뛰고 아무에게도 알리지 않는다', async () => {
    state.changed = 'request-1';
    expect(await escalateDueOptionRefunds(db, NOW)).toEqual({
      due: 2,
      escalated: 1,
      skipped: 1,
      failed: 0,
      notifyFailed: 0,
    });
    expect(state.sent).toEqual([SECOND]);
    expect(state.ownerSent).toEqual([SECOND]);
  });

  it('하나를 넘기지 못해도 나머지는 넘기고, 넘기지 못한 신청은 아무에게도 알리지 않는다', async () => {
    state.saveFailsOn = 'request-1';
    expect(await escalateDueOptionRefunds(db, NOW)).toEqual({
      due: 2,
      escalated: 1,
      skipped: 0,
      failed: 1,
      notifyFailed: 0,
    });
    expect(state.sent).toEqual([SECOND]);
    expect(state.ownerSent).toEqual([SECOND]);
    expect(console.error).toHaveBeenCalledTimes(1);
  });

  it('알림 하나가 실패해도 넘긴 것은 그대로 두고 나머지에게 보내며, 실패 수를 따로 센다', async () => {
    state.notifyFailsOn = 'request-1';
    expect(await escalateDueOptionRefunds(db, NOW)).toEqual({
      due: 2,
      escalated: 2,
      skipped: 0,
      failed: 0,
      notifyFailed: 1,
    });
    expect(state.sent).toEqual([SECOND]);
    // 손님 알림이 실패한 신청도 원장님에게는 보낸다
    expect(state.ownerSent).toEqual([FIRST, SECOND]);
    expect(console.error).toHaveBeenCalledTimes(1);
  });

  it('원장님 알림이 실패해도 손님에게는 보내고, 둘 다 실패한 신청도 한 건으로 센다', async () => {
    state.notifyFailsOn = 'request-2';
    state.ownerNotifyFailsOn = 'request-1';
    expect(await escalateDueOptionRefunds(db, NOW)).toMatchObject({
      escalated: 2,
      notifyFailed: 2,
    });
    expect(state.sent).toEqual([FIRST]);
    expect(state.ownerSent).toEqual([SECOND]);

    state.ownerNotifyFailsOn = 'request-2';
    expect(await escalateDueOptionRefunds(db, NOW)).toMatchObject({
      escalated: 2,
      notifyFailed: 1,
    });
    expect(console.error).toHaveBeenCalledTimes(4);
  });

  it('넘길 신청이 없으면 아무것도 하지 않는다', async () => {
    state.due = [];
    expect(await escalateDueOptionRefunds(db, NOW)).toEqual({
      due: 0,
      escalated: 0,
      skipped: 0,
      failed: 0,
      notifyFailed: 0,
    });
    expect(state.escalated).toEqual([]);
    expect(state.sent).toEqual([]);
  });
});
