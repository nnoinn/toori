// 운영자 [서비스 점검] 서버 함수 (A-117, OPS-22): 운영자만, 한 트랜잭션 안의 저장·처리 기록, 실패 종류를 본다.
// DB는 가짜로 바꿔서 DB 없이 돈다. 입력 검사는 admin-rules.test.ts, 저장은 admin-store.db.test.ts가 본다.

import { beforeEach, describe, expect, it, vi } from 'vitest';

import { fail, ok } from '@/lib/result';

const ADMIN_ID = '5e6f7a8b-9c0d-4e1f-9a2b-3c4d5e6f7a8b';
const ID = '4d5e6f7a-8b9c-4d0e-8f1a-2b3c4d5e6f7a';
const NOW = new Date('2026-12-19T22:00:00+09:00');
const STARTS = new Date('2026-12-20T02:00:00+09:00');
const ENDS = new Date('2026-12-20T04:00:00+09:00');

const state = vi.hoisted(() => ({
  admin: null as unknown,
  inserted: null as string | null,
  open: null as unknown,
  calls: [] as [string, ...unknown[]][],
  synced: 0,
  syncError: null as Error | null,
}));

vi.mock('@/db', () => ({
  getDb: () => ({ transaction: async (fn: (tx: string) => Promise<unknown>) => fn('tx') }),
}));
vi.mock('@/lib/request-time', () => ({ getRequestNow: async () => NOW }));
vi.mock('@/server/auth', () => ({ requireAdmin: async () => state.admin }));
vi.mock('./admin-store', () => ({
  insertMaintenance: async (db: unknown, input: unknown) => {
    state.calls.push(['insert', db, input]);
    return state.inserted;
  },
  lockOpenMaintenance: async (db: unknown, id: unknown, now: unknown) => {
    state.calls.push(['lock', db, id, now]);
    return state.open;
  },
  closeMaintenance: async (db: unknown, input: unknown) => {
    state.calls.push(['close', db, input]);
  },
  updateMaintenanceEnd: async (db: unknown, input: unknown) => {
    state.calls.push(['end', db, input]);
  },
}));
vi.mock('@/server/admin/action-store', () => ({
  recordAdminAction: async (db: unknown, row: unknown) => {
    state.calls.push(['action', db, row]);
  },
}));

vi.mock('@/server/refunds/answer-deadlines', () => ({
  syncAnswerDeadlines: async () => {
    state.synced += 1;
    if (state.syncError) throw state.syncError;
    return 0;
  },
}));

const { changeMaintenanceEnd, createMaintenance, endMaintenance } = await import('./admin');

const INPUT = {
  mode: 'full',
  startsAt: '2026-12-20T02:00:00+09:00' as string | null,
  endsAt: '2026-12-20T04:00:00+09:00',
  message: '',
};
const action = (name: string, memo: string) => [
  'action',
  'tx',
  { adminId: ADMIN_ID, action: name, targetType: 'maintenance', targetId: ID, memo },
];

beforeEach(() => {
  state.admin = ok({ userId: ADMIN_ID });
  state.inserted = ID;
  state.open = { mode: 'full', startsAt: STARTS, endsAt: ENDS };
  state.calls = [];
  state.synced = 0;
  state.syncError = null;
});

it('점검을 만들거나 끝 시각을 바꾸거나 끝내면 답 기한을 다시 맞추고, 맞추기가 실패해도 점검은 바뀐다(OPS-33)', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  state.syncError = new Error('DB 오류');
  const changes = [
    () => createMaintenance(INPUT),
    () => changeMaintenanceEnd({ maintenanceId: ID, endsAt: '2026-12-20T05:00:00+09:00' }),
    () => endMaintenance({ maintenanceId: ID }),
  ];
  for (const [index, change] of changes.entries()) {
    expect(await change()).toEqual(ok({ maintenanceId: ID }));
    expect(state.synced).toBe(index + 1);
  }

  // 바뀐 점검이 없으면 맞추지 않는다
  state.inserted = null;
  state.open = null;
  for (const change of changes) expect(await change()).toMatchObject({ ok: false });
  expect(state.synced).toBe(3);
  vi.restoreAllMocks();
});

it('운영자가 아니면 모두 막고 DB를 건드리지 않는다', async () => {
  state.admin = fail('FORBIDDEN', '운영자만 할 수 있어요');
  for (const run of [
    () => createMaintenance(INPUT),
    () => endMaintenance({ maintenanceId: ID }),
    () => changeMaintenanceEnd({ maintenanceId: ID, endsAt: INPUT.endsAt }),
  ]) {
    expect(await run()).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } });
  }
  expect(state.calls).toEqual([]);
});

it('값 없이 불러도 서버가 멈추지 않고 실패로 답한다', async () => {
  const nothing = undefined as never;
  expect(await createMaintenance(nothing)).toMatchObject({ error: { code: 'MODE_INVALID' } });
  expect(await endMaintenance(nothing)).toMatchObject({ error: { code: 'NOT_OPEN' } });
  expect(await changeMaintenanceEnd(nothing)).toMatchObject({ error: { code: 'NOT_OPEN' } });
  expect(state.calls).toEqual([]);
});

describe('점검 예약·지금 시작', () => {
  it('예약은 점검과 처리 기록(점검 예약)을 한 트랜잭션에 남긴다', async () => {
    expect(await createMaintenance(INPUT)).toEqual({ ok: true, data: { maintenanceId: ID } });
    expect(state.calls).toEqual([
      [
        'insert',
        'tx',
        {
          mode: 'full',
          startsAt: STARTS,
          endsAt: ENDS,
          message: null,
          createdBy: ADMIN_ID,
          now: NOW,
        },
      ],
      action('maintenance.schedule', '전체 점검, 2026-12-20 02:00 ~ 2026-12-20 04:00'),
    ]);
  });

  it('[지금 시작]은 누른 시각부터이고 처리 기록도 따로 구분한다', async () => {
    await createMaintenance({ ...INPUT, startsAt: null });
    expect(state.calls).toMatchObject([
      ['insert', 'tx', { startsAt: NOW }],
      action('maintenance.start', '전체 점검, 2026-12-19 22:00 ~ 2026-12-20 04:00'),
    ]);
  });

  it('끝나지 않은 점검이 있으면 막고 처리 기록을 남기지 않는다', async () => {
    state.inserted = null;
    expect(await createMaintenance(INPUT)).toMatchObject({
      ok: false,
      error: {
        code: 'ALREADY_OPEN',
        message: '이미 예약했거나 하고 있는 점검이 있어요. 화면을 새로 고쳐 주세요',
      },
    });
    expect(state.calls.map(([name]) => name)).toEqual(['insert']);
  });

  it('입력이 틀리면 그 문구를 돌려주고 저장하지 않는다', async () => {
    expect(await createMaintenance({ ...INPUT, mode: '' })).toEqual({
      ok: false,
      error: { code: 'MODE_INVALID', message: '점검 종류를 골라 주세요' },
    });
    expect(state.calls).toEqual([]);
  });
});

describe('지금 끝내기·예약 취소', () => {
  it('시작 전이면 예약 취소로 남긴다', async () => {
    expect(await endMaintenance({ maintenanceId: ID })).toEqual({
      ok: true,
      data: { maintenanceId: ID },
    });
    expect(state.calls).toEqual([
      ['lock', 'tx', ID, NOW],
      ['close', 'tx', { id: ID, endedBy: ADMIN_ID, now: NOW }],
      action('maintenance.cancel', '전체 점검, 2026-12-20 02:00 ~ 2026-12-20 04:00'),
    ]);
  });

  it('시작한 뒤면(시작 시각 포함) 지금 끝내기로 남긴다', async () => {
    state.open = { mode: 'payments_only', startsAt: NOW, endsAt: ENDS };
    await endMaintenance({ maintenanceId: ID });
    expect(state.calls.at(-1)).toEqual(
      action('maintenance.end', '결제만 멈춤, 2026-12-19 22:00 ~ 2026-12-20 04:00'),
    );
  });

  it('없거나 이미 끝난 점검이면 알리고 아무것도 바꾸지 않는다', async () => {
    state.open = null;
    expect(await endMaintenance({ maintenanceId: ID })).toEqual({
      ok: false,
      error: { code: 'NOT_OPEN', message: '이미 끝난 점검이에요. 화면을 새로 고쳐 주세요' },
    });
    expect(state.calls.map(([name]) => name)).toEqual(['lock']);
    expect(await endMaintenance({ maintenanceId: 'x' })).toMatchObject({
      error: { code: 'NOT_OPEN' },
    });
    expect(state.calls).toHaveLength(1);
  });
});

describe('끝 시각 바꾸기', () => {
  it('새 끝 시각을 저장하고, 바꾸기 전과 뒤를 처리 기록에 남긴다', async () => {
    expect(
      await changeMaintenanceEnd({ maintenanceId: ID, endsAt: '2026-12-20T05:30:00+09:00' }),
    ).toEqual({ ok: true, data: { maintenanceId: ID } });
    expect(state.calls).toEqual([
      ['lock', 'tx', ID, NOW],
      ['end', 'tx', { id: ID, endsAt: new Date('2026-12-20T05:30:00+09:00'), now: NOW }],
      action('maintenance.change_end', '2026-12-20 04:00 → 2026-12-20 05:30'),
    ]);
  });

  it('끝난 점검이거나 새 끝 시각이 틀리면 아무것도 바꾸지 않는다', async () => {
    const change = (endsAt: string | null, maintenanceId = ID) =>
      changeMaintenanceEnd({ maintenanceId, endsAt });
    expect(await change(null)).toMatchObject({ error: { code: 'END_INVALID' } });
    expect(await change(INPUT.endsAt)).toMatchObject({ error: { code: 'END_SAME' } });
    expect(await change(INPUT.endsAt, 'x')).toMatchObject({ error: { code: 'NOT_OPEN' } });
    state.open = null;
    expect(await change('2026-12-20T05:30:00+09:00')).toMatchObject({
      error: { code: 'NOT_OPEN' },
    });
    expect(state.calls.map(([name]) => name)).toEqual(['lock', 'lock', 'lock']);
  });
});
