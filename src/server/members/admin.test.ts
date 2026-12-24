// 운영자가 연결 끊기 서버 함수 (S-415, MEMBER-19). 권한·입력 확인과 무엇을 넘기고 언제 알리는지만 본다. 로그인·DB는 가짜다.
// DB에 실제로 바뀌는 모양은 end-store.db.test.ts, 실제 권한 확인과 알림까지 이은 흐름은 end-flow.db.test.ts가 확인한다.

import { beforeEach, describe, expect, it, vi } from 'vitest';

import { fail, ok } from '@/lib/result';
import { ADMIN_REASON_LIMIT } from '@/server/policy/admin';

import { disconnectMember } from './admin';
import { MEMBER_ERRORS } from './errors';

const SHOP_ID = '2b3c4d5e-6f70-4812-9a3b-4c5d6e7f8091';
const MEMBER_ID = '5e6f7081-92a3-4b45-8d6e-7f8091021324';
const NOW = new Date('2026-12-22T03:00:00Z');

const state = vi.hoisted(() => ({
  requireAdmin: vi.fn(),
  disconnectMemberInDb: vi.fn(),
  notifyMemberDisconnected: vi.fn(),
}));

vi.mock('@/lib/request-time', () => ({ getRequestNow: async () => NOW }));
vi.mock('@/db', () => ({
  getDb: () => ({ transaction: async (run: (tx: string) => unknown) => run('tx') }),
}));
vi.mock('@/server/auth', () => ({ requireAdmin: state.requireAdmin }));
vi.mock('@/server/notifications/alerts', () => ({
  notifyMemberDisconnected: state.notifyMemberDisconnected,
}));
vi.mock('./end-store', () => ({ disconnectMemberInDb: state.disconnectMemberInDb }));

const INPUT = { shopId: SHOP_ID, memberId: MEMBER_ID, reason: '  신고 확인  ' };
const NOT_FOUND = fail('MEMBER_NOT_FOUND', MEMBER_ERRORS.MEMBER_NOT_FOUND);

/** 저장도 알림도 하지 않았다 */
function expectNothingDone() {
  expect(state.disconnectMemberInDb).not.toHaveBeenCalled();
  expect(state.notifyMemberDisconnected).not.toHaveBeenCalled();
}

describe('disconnectMember', () => {
  beforeEach(() => {
    state.requireAdmin.mockReset().mockResolvedValue(ok({ userId: 'admin-1' }));
    state.disconnectMemberInDb.mockReset().mockResolvedValue(ok(null));
    state.notifyMemberDisconnected.mockReset();
  });

  it('운영자가 아니면 연결을 끊지 않고 그 실패를 돌려준다', async () => {
    const denied = fail('FORBIDDEN', '권한이 없어요');
    state.requireAdmin.mockResolvedValue(denied);
    expect(await disconnectMember(INPUT)).toEqual(denied);
    expectNothingDone();
  });

  it('운영자·앞뒤 공백을 뺀 사유·지금 시각으로 끊고, 끊은 뒤에 알린다', async () => {
    expect(await disconnectMember(INPUT)).toEqual(ok(null));
    expect(state.disconnectMemberInDb).toHaveBeenCalledExactlyOnceWith('tx', {
      shopId: SHOP_ID,
      memberId: MEMBER_ID,
      adminId: 'admin-1',
      reason: '신고 확인',
      now: NOW,
    });
    expect(state.notifyMemberDisconnected).toHaveBeenCalledExactlyOnceWith(
      expect.anything(),
      MEMBER_ID,
    );
  });

  it('끊지 못했으면(원장님·끝난 연결·다른 샵) 알리지 않고 그 실패를 돌려준다', async () => {
    state.disconnectMemberInDb.mockResolvedValue(NOT_FOUND);
    expect(await disconnectMember(INPUT)).toEqual(NOT_FOUND);
    expect(state.notifyMemberDisconnected).not.toHaveBeenCalled();
  });

  it('샵·연결 id 모양이 틀리면 MEMBER_NOT_FOUND이고 DB를 보지 않는다', async () => {
    expect(await disconnectMember({ ...INPUT, shopId: 'x' })).toEqual(NOT_FOUND);
    expect(await disconnectMember({ ...INPUT, memberId: 'x' })).toEqual(NOT_FOUND);
    expect(await disconnectMember(undefined as never)).toEqual(NOT_FOUND);
    expectNothingDone();
  });

  it('사유가 비거나 너무 길면 막는다', async () => {
    const withReason = (reason: unknown) =>
      disconnectMember({ ...INPUT, reason } as Parameters<typeof disconnectMember>[0]);
    const required = fail('REASON_REQUIRED', MEMBER_ERRORS.REASON_REQUIRED);
    expect(await withReason('  ')).toEqual(required);
    expect(await withReason(undefined)).toEqual(required);
    expect(await withReason('가'.repeat(ADMIN_REASON_LIMIT + 1))).toEqual(
      fail('REASON_TOO_LONG', MEMBER_ERRORS.REASON_TOO_LONG),
    );
    expectNothingDone();
    expect(await withReason('가'.repeat(ADMIN_REASON_LIMIT))).toEqual(ok(null));
  });
});
