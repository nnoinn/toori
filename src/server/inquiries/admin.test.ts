// 운영자 문의 답변 (A-116). 운영자만, 답변 검사(빈칸·2,000자), 한 번만(이미 답변함·없는 문의 가르기), 처리 기록, 답변 알림을 본다.
// DB는 가짜로 바꿔서 DB 없이 돈다. 답변을 한 번만 남기는 저장은 src/app/admin/inquiries/queries.db.test.ts가 실제 DB로 본다.

import { beforeEach, describe, expect, it, vi } from 'vitest';

import { fail, ok } from '@/lib/result';

const INQUIRY_ID = '9c0d1e2f-3a4b-4c5d-8e6f-7a8b9c0d1e2f';
const NOW = new Date('2026-12-03T05:00:00Z');

const state = vi.hoisted(() => ({
  auth: null as unknown,
  marked: true,
  exists: true,
  calls: [] as [string, unknown][],
}));

vi.mock('@/db', () => ({
  getDb: () => ({
    transaction: async (run: (tx: unknown) => Promise<unknown>) => run('tx'),
  }),
}));
vi.mock('@/lib/request-time', () => ({ getRequestNow: async () => NOW }));
vi.mock('@/server/auth', () => ({ requireAdmin: async () => state.auth }));
vi.mock('@/server/admin/action-store', () => ({
  recordAdminAction: async (_tx: unknown, row: unknown) => {
    state.calls.push(['action', row]);
  },
}));
vi.mock('@/server/notifications/alerts', () => ({
  notifyInquiryAnswered: (_db: unknown, inquiryId: string) => {
    state.calls.push(['notify', inquiryId]);
  },
}));
vi.mock('./admin-store', () => ({
  markInquiryAnswered: async (_tx: unknown, input: unknown) => {
    state.calls.push(['mark', input]);
    return state.marked;
  },
  inquiryExists: async (_db: unknown, inquiryId: string) => {
    state.calls.push(['exists', inquiryId]);
    return state.exists;
  },
}));

const { answerInquiry } = await import('./admin');

beforeEach(() => {
  state.auth = ok({ userId: 'admin-user' });
  state.marked = true;
  state.exists = true;
  state.calls = [];
});

describe('운영자 문의 답변', () => {
  it('다듬은 답변을 한 번 남기고, 처리 기록(답변 내용은 빼고)과 답변 알림을 보낸다', async () => {
    expect(await answerInquiry({ inquiryId: INQUIRY_ID, answer: '  3일 안에 들어와요\n' })).toEqual(
      {
        ok: true,
        data: { answeredAt: NOW },
      },
    );
    expect(state.calls).toEqual([
      [
        'mark',
        { inquiryId: INQUIRY_ID, answer: '3일 안에 들어와요', adminId: 'admin-user', now: NOW },
      ],
      [
        'action',
        {
          adminId: 'admin-user',
          action: 'inquiry.answer',
          targetType: 'inquiry',
          targetId: INQUIRY_ID,
          memo: null,
        },
      ],
      ['notify', INQUIRY_ID],
    ]);
  });

  it('운영자가 아니면 그 실패를 그대로 돌려주고 아무것도 하지 않는다', async () => {
    state.auth = fail('FORBIDDEN', '접근 권한이 없어요');
    expect(await answerInquiry({ inquiryId: INQUIRY_ID, answer: '답변' })).toEqual({
      ok: false,
      error: { code: 'FORBIDDEN', message: '접근 권한이 없어요' },
    });
    expect(state.calls).toEqual([]);
  });

  it('id 모양이 틀리거나 답변이 빈칸이거나 2,000자를 넘으면 저장하지 않는다', async () => {
    expect(await answerInquiry({ inquiryId: 'x', answer: '답변' })).toMatchObject({
      error: { code: 'INQUIRY_NOT_FOUND' },
    });
    expect(await answerInquiry({ inquiryId: INQUIRY_ID, answer: ' \n\t ' })).toEqual({
      ok: false,
      error: { code: 'ANSWER_REQUIRED', message: '답변을 적어 주세요' },
    });
    expect(await answerInquiry({ inquiryId: INQUIRY_ID, answer: '가'.repeat(2001) })).toEqual({
      ok: false,
      error: { code: 'ANSWER_TOO_LONG', message: '답변은 2,000자까지 쓸 수 있어요' },
    });
    expect(await answerInquiry({ inquiryId: INQUIRY_ID, answer: '가'.repeat(2000) })).toMatchObject(
      { ok: true },
    );
    expect(state.calls.filter(([name]) => name === 'mark')).toHaveLength(1);
  });

  it('남기지 못했으면 이미 답변한 문의인지 없는 문의인지 가르고, 처리 기록·알림을 남기지 않는다', async () => {
    state.marked = false;
    expect(await answerInquiry({ inquiryId: INQUIRY_ID, answer: '답변' })).toEqual({
      ok: false,
      error: { code: 'ALREADY_ANSWERED', message: '이미 답변한 문의예요. 화면을 새로 고쳐 주세요' },
    });
    state.exists = false;
    expect(await answerInquiry({ inquiryId: INQUIRY_ID, answer: '답변' })).toMatchObject({
      error: { code: 'INQUIRY_NOT_FOUND' },
    });
    expect(state.calls.map(([name]) => name)).toEqual(['mark', 'exists', 'mark', 'exists']);
  });
});
