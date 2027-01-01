// 수수료 등급 알림 보내기 (X-210, S-506, NOTI-37). 읽기와 알림함에 넣기는 가짜로 바꾼다.
// 어떤 기록을 읽는지는 fee-grade-notice-store.db.test.ts, 날짜와 문구는 fee-grade-notice-rules.test.ts가 본다.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { getDb } from '@/db';
import { NOTIFICATION_SAVE_CHUNK } from '@/server/policy/notifications';

import type { QueueItem } from './push-queue-store';

const state = vi.hoisted(() => ({
  partners: [] as { gradeId: string; userId: string }[],
  endings: [] as { gradeId: string; userId: string; endsAt: Date }[],
  /** 읽을 때 넘긴 값 */
  partnerReads: [] as (Date | null)[],
  endingReads: [] as Date[],
  sentKeys: new Set<string>(),
  queued: [] as { accountType: string; event: string; ad: boolean; items: QueueItem[] }[],
  /** 이 사람이 든 묶음은 넣지 못한다 */
  failFor: null as string | null,
}));

vi.mock('./fee-grade-notice-store', () => ({
  readPartnerNotices: async (_db: unknown, createdAfter: Date | null) => {
    state.partnerReads.push(createdAfter);
    return state.partners;
  },
  readEndingNotices: async (_db: unknown, now: Date) => {
    state.endingReads.push(now);
    return state.endings;
  },
}));
vi.mock('./consent-recheck-store', () => ({
  readSentDedupeKeys: async (_db: unknown, keys: readonly string[]) =>
    new Set(keys.filter((key) => state.sentKeys.has(key))),
}));
vi.mock('./push-queue-store', () => ({
  queueNotifications: async (_db: unknown, input: (typeof state.queued)[number]) => {
    if (input.items.some((item) => item.userId === state.failFor)) throw new Error('save failed');
    state.queued.push(input);
    return { saved: input.items.length, queued: 0 };
  },
}));

const { sendFeeGradeNotices } = await import('./fee-grade-notices');

const db = {} as ReturnType<typeof getDb>;
const kst = (text: string) => new Date(`${text}+09:00`);
const launchDate = '2027-04-01';
/** 런칭하는 날 오후 1시 */
const LAUNCH_DAY = kst('2027-04-01T13:00:00');
const LATER = kst('2028-01-24T13:00:00');
const NOTHING = { due: 0, sent: 0, failed: 0, left: 0 };

const partner = () => ({ gradeId: crypto.randomUUID(), userId: crypto.randomUUID() });
const ending = () => ({ ...partner(), endsAt: kst('2028-02-01T00:00:00') });
const queuedUsers = () => state.queued.flatMap(({ items }) => items.map((item) => item.userId));

beforeEach(() => {
  state.partners = [];
  state.endings = [];
  state.partnerReads = [];
  state.endingReads = [];
  state.sentKeys = new Set();
  state.queued = [];
  state.failFor = null;
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('sendFeeGradeNotices', () => {
  it('지금은 런칭일이 비어 있어서 읽지도 보내지도 않는다', async () => {
    state.partners = [partner()];
    expect(await sendFeeGradeNotices(db, LAUNCH_DAY)).toEqual(NOTHING);
    expect(state.partnerReads).toEqual([]);
    expect(state.queued).toEqual([]);
  });

  it('런칭일 0시 전에는 보내지 않고, 0시부터 그때까지 된 파트너 모두에게 보낸다', async () => {
    state.partners = [partner()];
    const midnight = kst('2027-04-01T00:00:00');
    const before = new Date(midnight.getTime() - 1);
    expect(await sendFeeGradeNotices(db, before, { launchDate })).toEqual(NOTHING);
    expect(state.queued).toEqual([]);

    expect(await sendFeeGradeNotices(db, midnight, { launchDate })).toEqual({
      ...NOTHING,
      due: 1,
      sent: 1,
    });
    expect(state.partnerReads).toEqual([null]);
  });

  it('원장님 계정에 광고성이 아닌 알림으로 넣는다: 파트너가 된 것과 우수가 끝나는 것', async () => {
    const [newPartner, endingShop] = [partner(), ending()];
    state.partners = [newPartner];
    state.endings = [endingShop];

    expect(await sendFeeGradeNotices(db, LATER, { launchDate })).toEqual({
      ...NOTHING,
      due: 2,
      sent: 2,
    });

    expect(state.partnerReads).toEqual([kst('2027-12-25T13:00:00')]);
    expect(state.endingReads).toEqual([LATER]);
    expect(state.queued).toEqual([
      {
        accountType: 'owner',
        event: 'fee_grade.partner',
        ad: false,
        items: [
          {
            userId: newPartner.userId,
            dedupeKey: `fee_grade.partner:${newPartner.gradeId}`,
            title: '파트너가 됐어요',
            body: '플랫폼 수수료를 계속 받지 않아요. 결제 수수료는 따로 있어요.',
            url: '/owner/account',
          },
        ],
      },
      {
        accountType: 'owner',
        event: 'fee_grade.ending',
        ad: false,
        items: [
          {
            userId: endingShop.userId,
            dedupeKey: `fee_grade.ending:${endingShop.gradeId}`,
            title: '우수 혜택이 1월 31일에 끝나요',
            body: '그 뒤 확정되는 예약부터 플랫폼 수수료가 할인율에 따라 6~10%예요. 이미 확정된 예약은 그대로예요.',
            url: '/owner/account',
          },
        ],
      },
    ]);
  });

  it('이미 보낸 것은 다시 보내지 않고 세지도 않는다', async () => {
    const [told, fresh, toldEnding] = [partner(), partner(), ending()];
    state.partners = [told, fresh];
    state.endings = [toldEnding];
    state.sentKeys = new Set([
      `fee_grade.partner:${told.gradeId}`,
      `fee_grade.ending:${toldEnding.gradeId}`,
    ]);
    expect(await sendFeeGradeNotices(db, LATER, { launchDate })).toEqual({
      ...NOTHING,
      due: 1,
      sent: 1,
    });
    expect(queuedUsers()).toEqual([fresh.userId]);
  });

  it('받을 사람이 많아도 모두 넣는다. 시간이 다 되면 남은 수를 적고 다음 차례로 넘긴다', async () => {
    const count = NOTIFICATION_SAVE_CHUNK * 2 + 1;
    state.partners = Array.from({ length: count }, partner);
    state.endings = [ending()];
    expect(await sendFeeGradeNotices(db, LATER, { launchDate })).toEqual({
      ...NOTHING,
      due: count + 1,
      sent: count + 1,
    });
    expect(queuedUsers()).toEqual([...state.partners, ...state.endings].map((row) => row.userId));

    state.queued = [];
    const hasTime = vi.fn(() => false).mockReturnValueOnce(true);
    expect(await sendFeeGradeNotices(db, LATER, { launchDate, hasTime })).toEqual({
      due: count + 1,
      sent: NOTIFICATION_SAVE_CHUNK,
      failed: 0,
      left: count + 1 - NOTIFICATION_SAVE_CHUNK,
    });
  });

  it('한 묶음이 실패해도 나머지는 넣고, 실패는 종류와 수와 이름만 남긴다', async () => {
    state.partners = Array.from({ length: NOTIFICATION_SAVE_CHUNK + 1 }, partner);
    state.endings = [ending()];
    state.failFor = state.partners[0].userId;
    expect(await sendFeeGradeNotices(db, LATER, { launchDate })).toEqual({
      due: NOTIFICATION_SAVE_CHUNK + 2,
      sent: 2,
      failed: NOTIFICATION_SAVE_CHUNK,
      left: 0,
    });
    expect(queuedUsers()).toEqual([
      state.partners[NOTIFICATION_SAVE_CHUNK].userId,
      state.endings[0].userId,
    ]);
    expect(console.error).toHaveBeenCalledExactlyOnceWith(
      '[notify] 수수료 등급 알림 실패:',
      'fee_grade.partner',
      NOTIFICATION_SAVE_CHUNK,
      'Error',
    );
  });
});
