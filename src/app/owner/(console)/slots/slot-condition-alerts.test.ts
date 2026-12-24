// 원장님이 한 시술 매물을 올리거나(주간 권유 포함) 재등록하면, 저장한 매물로 조건 알림(C-604, 연결 26 #750)을 응답 뒤로 예약한다(NOTI-16).
// 맞추기·보내기는 src/server/notifications/condition-alerts.test.ts가 본다. 여기서는 언제 무엇으로 부르는지만 본다.
// DB와 다른 확인은 가짜로 바꾼다

import { beforeEach, describe, expect, it, vi } from 'vitest';

import { fail, ok } from '@/lib/result';
import { PUBLISH_PAUSED_MESSAGE } from '@/server/shops/publish-pause-message';

import { createSlot } from './new/actions';
import { relistSlot, updateSlot } from './actions';

const SHOP_ID = 'shop-a';
const SLOT_ID = 'slot-a';
const SAVED = { slotId: 'slot-new', salePrice: 21_000, publishAt: null };
const INPUT = { menuId: 'menu-a' };

const state = vi.hoisted(() => ({
  auth: null as unknown,
  publishable: null as unknown,
  /** 저장 함수(등록·재등록·수정)가 돌려줄 값 */
  saved: null as unknown,
  /** 일어난 순서. 예약이 저장 뒤이고 redirect 전인지 본다 */
  events: [] as string[],
  queued: [] as unknown[],
}));

vi.mock('./require-approved-member', () => ({ requireApprovedMember: async () => state.auth }));
vi.mock('@/server/shops', () => ({ assertShopCanPublish: async () => state.publishable }));
vi.mock('@/db', () => ({
  getDb: () => ({ transaction: (run: (tx: string) => Promise<unknown>) => run('tx') }),
}));
vi.mock('@/server/shop-actions', () => ({
  recordShopActions: async () => {
    state.events.push('record');
  },
}));
vi.mock('@/lib/request-time', () => ({
  getRequestNow: async () => new Date('2026-12-09T03:00:00Z'),
}));
vi.mock('next/cache', () => ({ refresh: () => state.events.push('refresh') }));
// 진짜 redirect는 던져서 끝낸다. 여기서는 불린 것만 남긴다
vi.mock('next/navigation', () => ({
  redirect: (path: string) => state.events.push(`redirect ${path}`),
}));
vi.mock('@/server/notifications/condition-alerts', () => ({
  queueConditionAlerts: (input: unknown) => {
    state.events.push('queue');
    state.queued.push(input);
  },
}));
vi.mock('./slot-draft-store', () => ({
  validateSlotDraft: async () => ok({ end: new Date('2026-12-09T05:00:00Z') }),
}));
vi.mock('./slot-create-store', () => ({
  createSlotInDb: async () => {
    state.events.push('save');
    return state.saved;
  },
}));
vi.mock('./relist-store', () => ({
  relistSlotInDb: async () => {
    state.events.push('save');
    return state.saved;
  },
}));
vi.mock('./slot-edit-store', () => ({
  checkEditable: async () => ok({ status: 'published', startAt: new Date('2026-12-09T05:00:00Z') }),
  updateSlotInDb: async () => {
    state.events.push('save');
    return state.saved;
  },
  closeSlotInDb: async () => ok({ reason: 'other' }),
}));

beforeEach(() => {
  state.auth = ok({
    userId: 'owner-user',
    ownerId: 'owner-a',
    shopId: SHOP_ID,
    role: 'owner',
    designerId: null,
  });
  state.publishable = ok(null);
  state.saved = ok(SAVED);
  state.events = [];
  state.queued = [];
});

describe('매물을 저장하면 그 매물로 조건 알림을 예약한다 (C-604, #750)', () => {
  it('한 시술 매물을 저장하면 그 매물로 조건 알림을 예약하고 화면 값을 다시 받는다', async () => {
    expect(await createSlot(SHOP_ID, INPUT)).toEqual(ok(SAVED));

    expect(state.queued).toEqual([{ slotIds: ['slot-new'] }]);
    expect(state.events).toEqual(['save', 'record', 'queue', 'refresh']);
  });

  it('재등록하면 새 매물로 조건 알림을 예약한 뒤 대시보드로 보낸다', async () => {
    await relistSlot(SHOP_ID, SLOT_ID);

    expect(state.queued).toEqual([{ slotIds: ['slot-new'] }]);
    expect(state.events).toEqual(['save', 'record', 'queue', 'redirect /owner']);
  });
});

describe('저장하지 않았으면 예약하지 않는다', () => {
  it('저장 함수가 막으면(예: 시간 겹침) 그 이유만 돌려주고 예약하지 않는다', async () => {
    const overlap = fail('SLOT_OVERLAP', '같은 시간에 이미 올린 매물이 있어요');
    state.saved = overlap;

    expect(await createSlot(SHOP_ID, INPUT)).toEqual(overlap);
    expect(await relistSlot(SHOP_ID, SLOT_ID)).toEqual(overlap);
    expect(state.queued).toEqual([]);
    expect(state.events).toEqual(['save', 'save']);
  });

  it('게시를 멈춘 샵이면 저장도 예약도 하지 않는다', async () => {
    const paused = fail('PUBLISH_PAUSED', PUBLISH_PAUSED_MESSAGE);
    state.publishable = paused;

    expect(await createSlot(SHOP_ID, INPUT)).toEqual(paused);
    expect(await relistSlot(SHOP_ID, SLOT_ID)).toEqual(paused);
    expect(state.events).toEqual([]);
  });

  it('그 샵 원장님이 아니거나 입점 승인 전이면 저장도 예약도 하지 않는다', async () => {
    const forbidden = fail('SHOP_NOT_APPROVED', '입점 승인 후에 매물을 올릴 수 있어요');
    state.auth = forbidden;

    expect(await createSlot(SHOP_ID, INPUT)).toEqual(forbidden);
    expect(await relistSlot(SHOP_ID, SLOT_ID)).toEqual(forbidden);
    expect(state.events).toEqual([]);
  });
});

describe('매물 수정', () => {
  it('매물 수정은 조건 알림을 예약하지 않는다(부를지 #750에서 묻는 중)', async () => {
    state.saved = ok({ ...SAVED, changed: ['startAt'] });
    // 바뀐 칸 이름은 작업 기록에만 쓰고 화면에는 보내지 않는다
    expect(await updateSlot(SHOP_ID, SLOT_ID, INPUT)).toEqual(ok(SAVED));

    expect(state.queued).toEqual([]);
    expect(state.events).toEqual(['save', 'record', 'refresh']);
  });
});
