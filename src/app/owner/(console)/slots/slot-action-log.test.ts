// 매물 서버 함수가 저장과 샵 작업 기록에 같은 트랜잭션을 넘기는지(MEMBER-18). 저장만 다른 연결로 보내면 기록에 실패해도 저장이 남는다.
// DB 테스트(slot-action-log.db.test.ts)는 연결 하나로 돌아서 이 실수를 보지 못한다. [다시 열기]는 reservations/reopen-actions.test.ts가 본다

import { beforeEach, describe, expect, it, vi } from 'vitest';

import { ok } from '@/lib/result';

import { createSlot } from './new/actions';
import { partialClose } from './partial-close/actions';
import { updateWindowRates } from './window/actions';
import { closeSlot, relistSlot, updateSlot } from './actions';

const AUTH = {
  userId: 'user-a',
  ownerId: 'owner-a',
  shopId: 'shop-a',
  role: 'manager',
  designerId: null,
};

/** 저장 함수와 기록이 받은 DB. 트랜잭션 안이면 'tx', 밖이면 getDb()가 준 것이다 */
const state = vi.hoisted(() => ({
  saved: [] as unknown[],
  recorded: [] as { tx: unknown; actor: unknown; actions: string[] }[],
}));
const save = vi.hoisted(() => (data: unknown) => async (db: unknown) => {
  state.saved.push(db);
  return { ok: true, data };
});

vi.mock('./require-approved-member', () => ({ requireApprovedMember: async () => ok(AUTH) }));
vi.mock('@/server/shops', () => ({ assertShopCanPublish: async () => ok(null) }));
vi.mock('@/db', () => ({
  getDb: () => ({ transaction: (run: (tx: string) => Promise<unknown>) => run('tx') }),
}));
vi.mock('@/lib/request-time', () => ({ getRequestNow: async () => new Date(0) }));
vi.mock('next/cache', () => ({ refresh: () => {} }));
vi.mock('next/navigation', () => ({ redirect: () => {} }));
vi.mock('@/server/notifications/condition-alerts', () => ({ queueConditionAlerts: () => {} }));
vi.mock('@/server/shop-actions', () => ({
  recordShopActions: async (tx: unknown, actor: unknown, entries: { action: string }[]) => {
    state.recorded.push({ tx, actor, actions: entries.map((entry) => entry.action) });
  },
}));
vi.mock('./slot-draft-store', () => ({ validateSlotDraft: vi.fn() }));
vi.mock('./slot-create-store', () => ({ createSlotInDb: save({ slotId: 'slot-a' }) }));
vi.mock('./relist-store', () => ({ relistSlotInDb: save({ slotId: 'slot-b' }) }));
vi.mock('./slot-edit-store', () => ({
  checkEditable: vi.fn(),
  updateSlotInDb: save({ slotId: 'slot-a', changed: ['startAt'] }),
  closeSlotInDb: save({ reason: 'other' }),
}));
vi.mock('./window/window-rates-store', () => ({
  updateWindowRatesInDb: save({ windowId: 'window-a', changedMenuIds: ['menu-a'] }),
}));
vi.mock('./partial-close/partial-close-store', () => ({
  previewPartialCloseInDb: vi.fn(),
  partialCloseInDb: save({ closedSlots: 1, closedWindows: 0, blockedWindows: 0 }),
}));

beforeEach(() => {
  state.saved = [];
  state.recorded = [];
});

describe('매물 저장과 샵 작업 기록은 같은 트랜잭션이다 (MEMBER-18)', () => {
  it.each([
    ['등록', 'slot.create', () => createSlot('shop-a', {})],
    ['재등록', 'slot.create', () => relistSlot('shop-a', 'slot-a')],
    ['수정', 'slot.update', () => updateSlot('shop-a', 'slot-a', {})],
    ['마감', 'slot.close', () => closeSlot('shop-a', 'slot-a', 'other')],
    ['시간대 할인율', 'window.update', () => updateWindowRates('shop-a', {})],
    ['부분 마감', 'shop.partial_close', () => partialClose('shop-a', {})],
  ])('%s(%s)', async (_name, action, run) => {
    await run();
    expect(state.saved).toEqual(['tx']);
    expect(state.recorded).toEqual([{ tx: 'tx', actor: AUTH, actions: [action] }]);
  });
});
