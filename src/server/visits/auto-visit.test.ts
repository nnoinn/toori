// 방문 처리 알림 보내기·자동 방문 처리 돌리기 (S-405 ②, #829). 고르기·저장·보내기는 가짜다.
// 어떤 예약을 고르고 어떻게 저장하는지는 auto-visit-store.db.test.ts가 실제 DB로 본다.

import { beforeEach, describe, expect, it, vi } from 'vitest';

const NOW = new Date('2026-11-02T12:00:00+09:00');
const PERIODS = [
  {
    startsAt: new Date('2026-11-02T02:00:00+09:00'),
    endsAt: new Date('2026-11-02T04:00:00+09:00'),
  },
];
const state = vi.hoisted(() => ({
  periodsSince: [] as Date[],
  prompts: [] as unknown[],
  autoIds: [] as string[],
  sent: [] as unknown[],
  targets: [] as unknown[],
  failFor: null as string | null,
  readInput: [] as unknown[],
  outcomes: new Map<string, 'recorded' | 'skipped' | 'throw'>(),
  recorded: [] as unknown[],
}));

vi.mock('@/server/maintenance/periods', () => ({
  readPausedPeriods: async (_db: unknown, since: Date) => {
    state.periodsSince.push(since);
    return PERIODS;
  },
}));
vi.mock('./auto-visit-store', () => ({
  readDueVisitPrompts: async (_db: unknown, input: unknown) => {
    state.readInput.push(['prompts', input]);
    return state.prompts;
  },
  readDueAutoVisits: async (_db: unknown, input: unknown) => {
    state.readInput.push(['auto', input]);
    return state.autoIds;
  },
  autoRecordVisitInTx: async (tx: unknown, input: { reservationId: string }) => {
    state.recorded.push([tx, input]);
    const outcome = state.outcomes.get(input.reservationId) ?? 'recorded';
    if (outcome === 'throw') throw new Error('저장 실패');
    return outcome;
  },
}));
// 받는 사람은 샵마다 원장님 한 명으로 두고, 고를 때 넘긴 디자이너를 본다(고르기는 shop-recipients.db.test.ts)
vi.mock('@/server/notifications/shop-recipients', () => ({
  readShopRecipients: async (_db: unknown, target: { shopId: string }) => {
    state.targets.push(target);
    return [{ userId: target.shopId.replace('shop', 'owner'), isOwner: true }];
  },
}));
vi.mock('@/server/notifications/notify', () => ({
  notify: async (_db: unknown, input: { userId: string }) => {
    if (input.userId === state.failFor) throw new Error('보내기 실패');
    state.sent.push(input);
  },
}));

const { autoRecordVisits, sendVisitPrompts } = await import('./auto-visit');

const db = {
  transaction: async <T>(run: (tx: string) => Promise<T>) => run('tx'),
} as never;

const prompt = (n: number) => ({
  reservationId: `00000000-0000-4000-8000-00000000000${n}`,
  shopId: `shop-${n}`,
  designerId: n === 1 ? null : `designer-${n}`,
  menuName: `메뉴 ${n}`,
  startAt: new Date('2026-11-01T10:00:00+09:00'),
});

beforeEach(() => {
  state.periodsSince = [];
  state.prompts = [];
  state.autoIds = [];
  state.sent = [];
  state.targets = [];
  state.failFor = null;
  state.readInput = [];
  state.outcomes = new Map();
  state.recorded = [];
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

describe('방문 처리 알림 보내기', () => {
  it('고른 예약마다 그 매물의 디자이너·원장님·매니저에게 한 번만 가게 보내고, 한 건이 실패해도 나머지는 보낸다', async () => {
    state.prompts = [prompt(1), prompt(2), prompt(3)];
    state.failFor = 'owner-2';
    expect(await sendVisitPrompts(db, NOW)).toEqual({ due: 3, failed: 1 });
    expect(state.readInput).toEqual([['prompts', { now: NOW, limit: 200, periods: PERIODS }]]);
    expect(state.sent).toEqual([
      {
        userId: 'owner-1',
        accountType: 'owner',
        event: 'reservation.visit_prompt',
        dedupeKey: 'reservation.visit_prompt:owner:00000000-0000-4000-8000-000000000001',
        title: '방문 처리해 주세요',
        // 그사이 점검이 2시간이라 자동 처리도 2시간 늦다(A-117)
        body: '메뉴 1 · 11/1(일) 10:00 예약이에요. 11/2(월) 12:00에 방문 완료로 처리돼요',
        url: '/owner/reservations/00000000-0000-4000-8000-000000000001',
      },
      expect.objectContaining({ userId: 'owner-3', accountType: 'owner' }),
    ]);
    // '정하지 않음' 매물은 디자이너 없이(원장님·매니저만) 고른다
    expect(state.targets).toEqual([
      { shopId: 'shop-1', designerIds: [] },
      { shopId: 'shop-2', designerIds: ['designer-2'] },
      { shopId: 'shop-3', designerIds: ['designer-3'] },
    ]);
  });

  it('보낼 예약이 없으면 아무것도 보내지 않는다', async () => {
    expect(await sendVisitPrompts(db, NOW)).toEqual({ due: 0, failed: 0 });
    expect(state.sent).toEqual([]);
  });
});

describe('자동 방문 처리 돌리기', () => {
  it('고른 예약을 하나씩 자기 트랜잭션에서 처리하고, 건너뜀·실패를 따로 센다(실패해도 나머지는 한다)', async () => {
    state.autoIds = ['r1', 'r2', 'r3', 'r4'];
    state.outcomes.set('r2', 'skipped');
    state.outcomes.set('r3', 'throw');
    expect(await autoRecordVisits(db, NOW)).toEqual({
      due: 4,
      recorded: 2,
      skipped: 1,
      failed: 1,
    });
    // 점검으로 처리할 수 없던 시간을 빼려고 지난 점검을 같이 넘긴다(A-117)
    expect(state.periodsSince).toEqual([new Date('2026-10-26T12:00:00+09:00')]);
    expect(state.readInput).toEqual([['auto', { now: NOW, limit: 200, periods: PERIODS }]]);
    expect(state.recorded).toEqual(
      ['r1', 'r2', 'r3', 'r4'].map((reservationId) => [
        'tx',
        { reservationId, now: NOW, periods: PERIODS },
      ]),
    );
  });

  it('원장님에게 따로 알리지 않는다(끝나는 시각의 방문 처리 알림이 자동 처리 시각을 이미 알렸다)', async () => {
    state.autoIds = ['r1'];
    await autoRecordVisits(db, NOW);
    expect(state.sent).toEqual([]);
  });
});
