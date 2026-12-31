// 운영자 신고 처리 (A-111). 권한, 대상·결과·사유 검사, 한 트랜잭션 안의 처리·처리 기록, 확인 중 신고가 없을 때를 본다.
// DB는 가짜로 바꿔서 DB 없이 돈다. 화면에서 본 확인 중 신고만 바뀌는지는 src/app/admin/reports/queries.db.test.ts가 본다.

import { beforeEach, describe, expect, it, vi } from 'vitest';

import { fail, ok } from '@/lib/result';

const ADMIN_ID = '5e6f7a8b-9c0d-4e1f-9a2b-3c4d5e6f7a8b';
const WINDOW_ID = '4d5e6f7a-8b9c-4d0e-8f1a-2b3c4d5e6f7a';
const NOW = new Date('2026-12-01T03:00:00Z');
const SEEN = ['6f7a8b9c-0d1e-4f2a-8b3c-4d5e6f7a8b9c', '7a8b9c0d-1e2f-4a3b-9c4d-5e6f7a8b9c0d'];

const state = vi.hoisted(() => ({
  admin: null as unknown,
  handled: 2,
  left: 0,
  calls: [] as [string, unknown][],
}));

vi.mock('@/db', () => ({
  getDb: () => ({ transaction: async (fn: (tx: string) => Promise<unknown>) => fn('tx') }),
}));
vi.mock('@/lib/request-time', () => ({ getRequestNow: async () => NOW }));
vi.mock('@/server/auth', () => ({ requireAdmin: async () => state.admin }));
vi.mock('./admin-store', async (original) => ({
  ...(await original<typeof import('./admin-store')>()),
  markReportsHandled: async (db: unknown, input: unknown) => {
    state.calls.push(['mark', { db, input }]);
    return state.handled;
  },
  countOpenReportsOf: async (db: unknown, target: unknown) => {
    state.calls.push(['left', { db, target }]);
    return state.left;
  },
}));
vi.mock('@/server/admin/action-store', () => ({
  recordAdminAction: async (db: unknown, row: unknown) => {
    state.calls.push(['action', { db, row }]);
  },
}));

const { handleReports } = await import('./admin');

const INPUT = {
  target: { kind: 'window', id: WINDOW_ID },
  reportIds: SEEN,
  outcome: 'actioned',
  reason: '  시간대 운영자 마감함 ',
};

beforeEach(() => {
  state.admin = ok({ userId: ADMIN_ID });
  state.handled = 2;
  state.left = 0;
  state.calls = [];
});

describe('신고 처리', () => {
  it('운영자가 아니면 그 실패를 그대로 돌려주고 아무것도 바꾸지 않는다', async () => {
    state.admin = fail('FORBIDDEN', '운영자만 할 수 있어요');
    expect(await handleReports(INPUT)).toEqual({
      ok: false,
      error: { code: 'FORBIDDEN', message: '운영자만 할 수 있어요' },
    });
    expect(state.calls).toEqual([]);
  });

  it('대상·처리 결과·본 신고의 모양이 틀리면 TARGET_NOT_FOUND, 사유가 빈칸이면 REASON_REQUIRED이고 아무것도 바꾸지 않는다', async () => {
    for (const input of [
      { ...INPUT, target: { kind: 'reservation', id: WINDOW_ID } },
      { ...INPUT, target: { kind: 'window', id: 'x' } },
      { ...INPUT, outcome: 'open' },
      { ...INPUT, reportIds: [] },
      { ...INPUT, reportIds: [SEEN[0], 'x'] },
    ]) {
      expect(await handleReports(input)).toMatchObject({
        ok: false,
        error: { code: 'TARGET_NOT_FOUND' },
      });
    }
    expect(await handleReports({ ...INPUT, reason: '  ' })).toEqual({
      ok: false,
      error: { code: 'REASON_REQUIRED', message: '사유를 적어 주세요' },
    });
    expect(state.calls).toEqual([]);
  });

  it('화면에서 본 신고를 처리하고, 같은 트랜잭션에서 대상 종류와 건수·사유를 처리 기록에 남긴다', async () => {
    expect(await handleReports(INPUT)).toEqual({ ok: true, data: { handled: 2, left: 0 } });
    expect(state.calls).toEqual([
      [
        'mark',
        {
          db: 'tx',
          input: {
            target: { kind: 'window', id: WINDOW_ID },
            reportIds: SEEN,
            outcome: 'actioned',
            adminId: ADMIN_ID,
            now: NOW,
          },
        },
      ],
      [
        'action',
        {
          db: 'tx',
          row: {
            adminId: ADMIN_ID,
            action: 'report.action',
            targetType: 'slot_window',
            targetId: WINDOW_ID,
            memo: '신고 2건: 시간대 운영자 마감함',
          },
        },
      ],
      ['left', { db: 'tx', target: { kind: 'window', id: WINDOW_ID } }],
    ]);
  });

  it('문제 없음은 report.dismiss, 샵 신고는 대상 종류 shop으로 남긴다', async () => {
    await handleReports({
      ...INPUT,
      target: { kind: 'shop', id: WINDOW_ID },
      outcome: 'dismissed',
    });
    expect(state.calls[1]).toMatchObject([
      'action',
      { row: { action: 'report.dismiss', targetType: 'shop' } },
    ]);
  });

  it('화면을 연 뒤에 들어온 신고가 있으면 확인 중으로 남은 수를 같이 돌려준다', async () => {
    state.left = 1;
    expect(await handleReports(INPUT)).toEqual({ ok: true, data: { handled: 2, left: 1 } });
  });

  it('확인 중 신고가 없으면(다른 운영자가 먼저 처리) NOTHING_OPEN이고 처리 기록을 남기지 않는다', async () => {
    state.handled = 0;
    expect(await handleReports(INPUT)).toMatchObject({
      ok: false,
      error: { code: 'NOTHING_OPEN' },
    });
    expect(state.calls.map(([name]) => name)).toEqual(['mark']);
  });
});
