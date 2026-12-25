// 운영자 대상 지정 알림 (A-109). 권한, 입력 검사, 밤 시간, 받을 사람 수 확인, 한 트랜잭션 안의 알림함·처리 기록, 응답 뒤 푸시를 본다.
// DB는 가짜로 바꿔서 DB 없이 돈다. 받을 사람을 실제로 고르는 것은 store.db.test.ts가 본다.
// 기댓값의 근거: docs/stage3-spec.md A-109, 12/10 계획(원장님은 정보성만, 받는 사람 수에 제한이 없음(12/25 nnoinn, NOTI-23), 확인한 수와 다르면 보내지 않음)

import { beforeEach, describe, expect, it, vi } from 'vitest';

import { fail, ok } from '@/lib/result';
import { PUSH_QUEUE_AFTER_SECONDS } from '@/server/policy/notifications';

const ADMIN_ID = '5e6f7a8b-9c0d-4e1f-9a2b-3c4d5e6f7a8b';
const CUSTOMER_ID = '4d5e6f7a-8b9c-4d0e-8f1a-2b3c4d5e6f7a';
const SEND_ID = '7a8b9c0d-1e2f-4a3b-8c4d-5e6f7a8b9c0d';
const OTHER_ID = '6f7a8b9c-0d1e-4f2a-8b3c-4d5e6f7a8b9c';
// 한국 시간 12/10 14:00(낮), 12/10 21:00(밤 시작), 12/11 07:59(밤 끝 직전), 12/11 08:00(아침)
const DAY = new Date('2026-12-10T05:00:00Z');
const NIGHT_START = new Date('2026-12-10T12:00:00Z');
const NIGHT_END = new Date('2026-12-10T22:59:00Z');
const MORNING = new Date('2026-12-10T23:00:00Z');

const state = vi.hoisted(() => ({
  admin: null as unknown,
  now: new Date(0),
  count: 0,
  userIds: [] as string[],
  saved: { saved: 0, queued: 0 },
  hasTime: null as null | (() => boolean),
  calls: [] as [string, unknown][],
  afterTasks: [] as (() => Promise<void>)[],
}));

vi.mock('next/server', () => ({
  after: (task: () => Promise<void>) => state.afterTasks.push(task),
}));
vi.mock('@/db', () => ({
  getDb: () => ({
    transaction: async (fn: (tx: string) => Promise<unknown>) => fn('tx'),
  }),
}));
vi.mock('@/lib/request-time', () => ({ getRequestNow: async () => state.now }));
vi.mock('@/server/auth', () => ({ requireAdmin: async () => state.admin }));
vi.mock('./store', () => ({
  countTargetRecipients: async (_db: unknown, filter: unknown) => {
    state.calls.push(['count', filter]);
    return state.count;
  },
  selectTargetRecipients: async (_db: unknown, filter: unknown) => {
    state.calls.push(['select', filter]);
    return state.userIds;
  },
}));
vi.mock('@/server/notifications/push-queue-store', () => ({
  queueNotifications: async (db: unknown, input: unknown) => {
    state.calls.push(['queue', { db, input }]);
    return state.saved;
  },
}));
vi.mock('@/server/notifications/push-queue', () => ({
  drainPushQueue: async (_db: unknown, _now: Date, options: { hasTime: () => boolean }) => {
    state.calls.push(['push', null]);
    state.hasTime = options.hasTime;
    return { sent: 1, failed: 0, quiet: 0, left: 0 };
  },
}));
vi.mock('@/server/admin/action-store', () => ({
  recordAdminAction: async (db: unknown, row: unknown) => {
    state.calls.push(['action', { db, row }]);
  },
}));

const { previewTargetNotification, sendTargetNotification } = await import('./admin');

const INPUT = {
  audience: 'customer',
  kind: 'ad',
  regionCodes: ['41271'],
  categories: [],
  accountIds: null,
  title: ' 주말 특가 ',
  body: '이번 주말 빈 시간을 할인해요',
  url: '',
  expectedCount: 2,
  sendId: SEND_ID,
};

const FILTER = {
  audience: 'customer',
  accountIds: null,
  kind: 'ad',
  regionCodes: ['41271'],
  categories: [],
};

beforeEach(() => {
  state.admin = ok({ userId: ADMIN_ID });
  state.now = DAY;
  state.count = 2;
  state.userIds = ['user-1', 'user-2'];
  state.saved = { saved: 2, queued: 1 };
  state.hasTime = null;
  state.calls = [];
  state.afterTasks = [];
});

describe('받을 사람 수 확인', () => {
  it('운영자가 아니면 막고 세지 않는다', async () => {
    state.admin = fail('FORBIDDEN', '운영자만 할 수 있어요');
    expect(await previewTargetNotification(FILTER)).toEqual({
      ok: false,
      error: { code: 'FORBIDDEN', message: '운영자만 할 수 있어요' },
    });
    expect(state.calls).toEqual([]);
  });

  it('조건이 틀리면 그 실패 문구를 돌려주고 세지 않는다', async () => {
    const result = await previewTargetNotification({ ...FILTER, audience: 'owner' });
    expect(result.ok || result.error.code).toBe('AD_OWNER_NOT_ALLOWED');
    expect(state.calls).toEqual([]);
  });

  it('다듬은 조건으로 세고, 광고성이면 밤 9시~아침 8시인지 같이 돌려준다', async () => {
    expect(await previewTargetNotification(FILTER)).toEqual({
      ok: true,
      data: { count: 2, quietHours: false },
    });
    expect(state.calls).toEqual([['count', FILTER]]);
    for (const [now, quiet] of [
      [NIGHT_START, true],
      [NIGHT_END, true],
      [MORNING, false],
    ] as const) {
      state.now = now;
      const result = await previewTargetNotification(FILTER);
      expect(result.ok && result.data.quietHours).toBe(quiet);
    }
    state.now = NIGHT_START;
    const info = await previewTargetNotification({ ...FILTER, kind: 'info' });
    expect(info.ok && info.data.quietHours).toBe(false);
  });

  it('특정 계정이 없으면(0명) ACCOUNT_NOT_FOUND, 여러 사람 조건은 0명도 그대로 돌려준다', async () => {
    state.count = 0;
    const one = await previewTargetNotification({
      ...FILTER,
      regionCodes: [],
      accountIds: [CUSTOMER_ID],
    });
    expect(one.ok || one.error.code).toBe('ACCOUNT_NOT_FOUND');
    expect(await previewTargetNotification(FILTER)).toEqual({
      ok: true,
      data: { count: 0, quietHours: false },
    });
  });
});

describe('보내기', () => {
  it('운영자가 아니거나 입력이 틀리면 아무것도 하지 않는다', async () => {
    state.admin = fail('FORBIDDEN', '운영자만 할 수 있어요');
    expect((await sendTargetNotification(INPUT)).ok).toBe(false);
    state.admin = ok({ userId: ADMIN_ID });
    const result = await sendTargetNotification({ ...INPUT, title: ' ' });
    expect(result.ok || result.error.code).toBe('TITLE_REQUIRED');
    expect(state.calls).toEqual([]);
    expect(state.afterTasks).toEqual([]);
  });

  it('광고성은 밤 9시~아침 8시에 보내지 않고(QUIET_HOURS), 정보성은 보낸다', async () => {
    for (const now of [NIGHT_START, NIGHT_END]) {
      state.now = now;
      const result = await sendTargetNotification(INPUT);
      expect(result.ok || result.error.code).toBe('QUIET_HOURS');
    }
    expect(state.calls).toEqual([]);
    state.now = NIGHT_START;
    expect((await sendTargetNotification({ ...INPUT, kind: 'info' })).ok).toBe(true);
    state.now = MORNING;
    expect((await sendTargetNotification(INPUT)).ok).toBe(true);
  });

  it('받을 사람이 없으면 NO_RECIPIENTS(특정 계정이면 ACCOUNT_NOT_FOUND), 확인한 수와 다르면 COUNT_CHANGED', async () => {
    state.userIds = [];
    let result = await sendTargetNotification(INPUT);
    expect(result.ok || result.error.code).toBe('NO_RECIPIENTS');
    result = await sendTargetNotification({ ...INPUT, regionCodes: [], accountIds: [CUSTOMER_ID] });
    expect(result.ok || result.error.code).toBe('ACCOUNT_NOT_FOUND');

    state.userIds = ['user-1', 'user-2', 'user-3'];
    for (const expectedCount of [2, '3', undefined]) {
      result = await sendTargetNotification({ ...INPUT, expectedCount });
      expect(result.ok || result.error.code).toBe('COUNT_CHANGED');
    }
    expect(state.calls.filter(([name]) => name === 'queue')).toEqual([]);
  });

  it('받을 사람이 2,000명을 넘어도 모두에게 보낸다', async () => {
    state.userIds = Array.from({ length: 12_345 }, (_, i) => `u-${i}`);
    state.saved = { saved: 12_345, queued: 9_000 };
    const result = await sendTargetNotification({ ...INPUT, expectedCount: 12_345 });
    expect(result.ok && result.data).toEqual({ sendId: SEND_ID, count: 12_345, pushCount: 9_000 });
    const queued = state.calls.find(([name]) => name === 'queue')?.[1] as {
      input: { items: { userId: string }[] };
    };
    expect(queued.input.items.map((item) => item.userId)).toEqual(state.userIds);
  });

  it('보내기 번호가 없거나 모양이 틀리면 SEND_ID_INVALID이고 받을 사람도 고르지 않는다', async () => {
    for (const sendId of [undefined, null, '', 'send-1']) {
      const result = await sendTargetNotification({ ...INPUT, sendId });
      expect(result.ok || result.error.code).toBe('SEND_ID_INVALID');
    }
    expect(state.calls).toEqual([]);
  });

  it.each([
    ['모두 이미 받았으면', 0],
    ['그 사이 받을 사람이 늘어 일부만 새로 넣게 되어도', 1],
  ])(
    '같은 번호로 다시 보내면 ALREADY_SENT: %s 처리 기록도 푸시도 남기지 않는다',
    async (_, left) => {
      state.saved = { saved: left, queued: left };
      const result = await sendTargetNotification(INPUT);
      expect(result.ok || result.error.code).toBe('ALREADY_SENT');
      expect(state.calls.map(([name]) => name)).toEqual(['select', 'queue']);
      expect(state.afterTasks).toEqual([]);
    },
  );

  it('광고성 문구로 알림함에 넣고 같은 트랜잭션에서 처리 기록을 남기며, 푸시는 응답 뒤에 보낸다', async () => {
    const result = await sendTargetNotification(INPUT);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.data).toEqual({ sendId: SEND_ID, count: 2, pushCount: 1 });
    const message = {
      title: '(광고) 주말 특가',
      body: '이번 주말 빈 시간을 할인해요\n알림 끄기: 내 정보 > 알림 설정',
      url: '/notifications',
    };
    expect(state.calls).toEqual([
      ['select', { ...FILTER, title: '주말 특가', body: INPUT.body, url: null }],
      [
        'queue',
        {
          db: 'tx',
          input: {
            accountType: 'customer',
            event: 'admin.target_notify',
            ad: true,
            items: ['user-1', 'user-2'].map((userId) => ({
              userId,
              dedupeKey: `admin.target_notify:${SEND_ID}:customer:${userId}`,
              ...message,
            })),
          },
        },
      ],
      [
        'action',
        {
          db: 'tx',
          row: {
            adminId: ADMIN_ID,
            action: 'notification.target_send',
            targetType: 'target_notification',
            targetId: result.data.sendId,
            memo: '고객, 안산시 상록구, 광고성, 받은 2명: 주말 특가',
          },
        },
      ],
    ]);

    expect(state.afterTasks).toHaveLength(1);
    await state.afterTasks[0]();
    expect(state.calls.at(-1)).toEqual(['push', null]);
  });

  it(`응답 뒤 푸시는 ${PUSH_QUEUE_AFTER_SECONDS}초까지만 보내고 남은 것은 다음 차례로 넘긴다`, async () => {
    const clock = vi.spyOn(performance, 'now').mockReturnValue(1_000);
    try {
      await sendTargetNotification(INPUT);
      await state.afterTasks[0]();
      clock.mockReturnValue(1_000 + PUSH_QUEUE_AFTER_SECONDS * 1000 - 1);
      expect(state.hasTime?.()).toBe(true);
      clock.mockReturnValue(1_000 + PUSH_QUEUE_AFTER_SECONDS * 1000);
      expect(state.hasTime?.()).toBe(false);
    } finally {
      clock.mockRestore();
    }
  });

  it('특정 계정이면 처리 기록의 대상이 그 계정이고, 푸시를 켜 둔 사람이 없으면 응답 뒤 일을 남기지 않는다', async () => {
    state.userIds = ['user-1'];
    state.saved = { saved: 1, queued: 0 };
    const result = await sendTargetNotification({
      ...INPUT,
      audience: 'owner',
      kind: 'info',
      regionCodes: [],
      accountIds: [CUSTOMER_ID],
      url: '/owner/slots',
      expectedCount: 1,
    });
    expect(result.ok && result.data).toMatchObject({ count: 1, pushCount: 0 });
    // 정보성이면 광고성 표시를 하지 않는다. 밤에도 푸시가 간다
    expect(state.calls.find(([name]) => name === 'queue')?.[1]).toMatchObject({
      input: { accountType: 'owner', ad: false },
    });
    expect(state.calls.find(([name]) => name === 'action')?.[1]).toMatchObject({
      row: {
        targetType: 'owner',
        targetId: CUSTOMER_ID,
        memo: '원장님 1명 지정, 정보성, 받은 1명: 주말 특가',
      },
    });
    expect(state.afterTasks).toEqual([]);
  });

  it('여러 계정을 골랐으면 그 계정들만 골라 한 번에 보내고, 처리 기록은 이 보내기 하나로 남긴다', async () => {
    const accountIds = [CUSTOMER_ID, OTHER_ID];
    const result = await sendTargetNotification({ ...INPUT, regionCodes: [], accountIds });
    expect(result.ok && result.data).toMatchObject({ count: 2, pushCount: 1 });
    if (!result.ok) return;
    expect(state.calls.filter(([name]) => name === 'select')).toEqual([
      ['select', expect.objectContaining({ accountIds })],
    ]);
    expect(state.calls.filter(([name]) => name === 'action')).toEqual([
      [
        'action',
        {
          db: 'tx',
          row: {
            adminId: ADMIN_ID,
            action: 'notification.target_send',
            targetType: 'target_notification',
            targetId: result.data.sendId,
            memo: '고객 2명 지정, 광고성, 받은 2명: 주말 특가',
          },
        },
      ],
    ]);
  });

  it('고른 계정이 빈 목록이면 모두에게 보내지 않고 아무것도 하지 않는다', async () => {
    const empty = { ...INPUT, regionCodes: [], accountIds: [] };
    const preview = await previewTargetNotification(empty);
    expect(preview.ok || preview.error.code).toBe('ACCOUNTS_REQUIRED');
    const sent = await sendTargetNotification(empty);
    expect(sent.ok || sent.error.code).toBe('ACCOUNTS_REQUIRED');
    expect(state.calls).toEqual([]);
  });
});
