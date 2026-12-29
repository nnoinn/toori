// 관심 동네·팔로우한 샵 새 매물 알림 보내기 (C-601·C-209, W17 ②, NOTI-28). 고객·매물 읽기와 알림함에 넣기는 가짜로 바꾼다.
// 어떤 고객과 매물을 고르는지, 실제로 저장되는지는 digest-store.db.test.ts가 본다.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { getDb } from '@/db';

import type { DigestPick } from './digest';
import type { DigestCustomer, DigestInterests, DigestShopSlots } from './digest-store';
import type { QueueItem } from './push-queue-store';

type Target = { after: string | null; limit?: number };

const state = vi.hoisted(() => ({
  shopSlots: [] as DigestShopSlots[],
  /** 새 매물이 있는 고객. 고객 id 순서다 */
  customers: [] as DigestCustomer[],
  interests: {} as Record<string, { areaCodes?: string[]; favoriteShopIds?: string[] }>,
  visited: {} as Record<string, string[]>,
  slotReads: [] as Record<string, unknown>[],
  customerReads: [] as Record<string, unknown>[],
  visitedReads: [] as string[][],
  queued: [] as { accountType: string; event: string; ad: boolean; items: QueueItem[] }[],
  /** 넣을 때 앞에서부터 하나씩 꺼내 쓴다. true면 그 묶음이 실패한다 */
  fails: [] as boolean[],
  /** 알림함 기간이 지난 알림 지우기를 부른 기준 시각들 */
  expiredBefore: [] as Date[],
}));

vi.mock('./inbox-store', async (original) => ({
  ...(await original<typeof import('./inbox-store')>()),
  deleteExpiredNotifications: async (_db: unknown, before: Date) => {
    state.expiredBefore.push(before);
    return 3;
  },
}));

const rest = ({ after }: Target) =>
  state.customers.filter((customer) => after === null || customer.customerId > after);

vi.mock('./digest-store', async (original) => ({
  ...(await original<typeof import('./digest-store')>()),
  readDigestShopSlots: async (_db: unknown, input: Record<string, unknown>) => {
    state.slotReads.push(input);
    return state.shopSlots;
  },
  readDigestCustomers: async (_db: unknown, input: Target) => {
    state.customerReads.push(input);
    return rest(input).slice(0, input.limit);
  },
  countDigestCustomers: async (_db: unknown, input: Target) => rest(input).length,
  readDigestInterests: async (_db: unknown, input: { customerIds: string[] }) =>
    new Map<string, DigestInterests>(
      input.customerIds.map((id) => [
        id,
        {
          areaCodes: new Set(state.interests[id]?.areaCodes),
          favoriteShopIds: new Set(state.interests[id]?.favoriteShopIds),
        },
      ]),
    ),
}));
vi.mock('@/server/customers/new-customer', () => ({
  getVisitedShopIdsOf: async (_customerIds: string[], shopIds: string[]) => {
    state.visitedReads.push(shopIds);
    return new Map(Object.entries(state.visited).map(([id, shops]) => [id, new Set(shops)]));
  },
}));
vi.mock('./push-queue-store', () => ({
  queueNotifications: async (_db: unknown, input: (typeof state.queued)[number]) => {
    if (state.fails.shift()) throw new Error('save failed');
    state.queued.push(input);
    return { saved: input.items.length, queued: 0 };
  },
}));

const { digestMessage, isQuietHour, sendSlotDigest } = await import('./digest');

const db = {} as ReturnType<typeof getDb>;
/** 11/12 13:00(한국 시간) */
const NOW = new Date('2026-11-12T04:00:00.000Z');

const SANGNOK = { sigunguCode: '41271', sigungu: '안산시 상록구' };
const DANWON = { sigunguCode: '41273', sigungu: '안산시 단원구' };

function shopSlots(shopId: string, extra: Partial<DigestShopSlots> = {}): DigestShopSlots {
  return { shopId, ...SANGNOK, newCustomerOnly: false, count: 1, maxDiscount: 30, ...extra };
}

function pick(extra: Partial<DigestPick> = {}): DigestPick {
  return { ...shopSlots(crypto.randomUUID()), inArea: true, favorite: false, ...extra };
}

/** 상록구를 관심 동네로 고른 고객 n명. id는 순서대로다 */
function areaCustomers(n: number): DigestCustomer[] {
  const customers = Array.from({ length: n }, (_, i) => {
    const no = String(i).padStart(4, '0');
    return { customerId: `c-${no}`, userId: `u-${no}` };
  });
  for (const { customerId } of customers) state.interests[customerId] = { areaCodes: ['41271'] };
  return customers;
}

const queuedUsers = () => state.queued.flatMap(({ items }) => items.map((item) => item.userId));

beforeEach(() => {
  state.shopSlots = [shopSlots('s-1')];
  state.customers = [];
  state.interests = {};
  state.visited = {};
  state.slotReads = [];
  state.customerReads = [];
  state.visitedReads = [];
  state.queued = [];
  state.fails = [];
  state.expiredBefore = [];
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('isQuietHour', () => {
  it.each([
    ['20:59', false],
    ['21:00', true],
    ['00:30', true],
    ['07:59', true],
    ['08:00', false],
    ['13:00', false],
  ])('한국 시간 %s → %s', (hm, quiet) => {
    expect(isQuietHour(new Date(`2026-11-12T${hm}:00+09:00`))).toBe(quiet);
  });
});

describe('digestMessage', () => {
  it('매물이 없으면 null', () => {
    expect(digestMessage([])).toBeNull();
  });

  it('관심 동네 하나: (광고)와 보내는 곳, 최대 할인율과 끄는 방법, 그 동네 목록 주소', () => {
    expect(digestMessage([pick(), pick({ maxDiscount: 40 })])).toEqual({
      title: '(광고) 투리 · 상록구에 새 매물 2개가 올라왔어요',
      body: '최대 40% 할인. 알림 끄기: 내 정보 > 알림 설정',
      url: '/home/list?region=41271',
    });
  });

  it('관심 동네가 여럿이면 매물이 많은 동네를 앞에 쓰고 그 동네 목록으로 간다', () => {
    const message = digestMessage([pick(), pick({ ...DANWON, count: 2 })]);
    expect(message?.title).toBe('(광고) 투리 · 단원구 외 1곳에 새 매물 3개가 올라왔어요');
    expect(message?.url).toBe('/home/list?region=41273');
  });

  it('팔로우한 샵 매물만 있으면 팔로우한 샵, 관심 동네와 같이 있으면 둘 다 쓰고 관심 화면 [샵 보기] 탭으로 간다', () => {
    const onlyFavorite = pick({ ...DANWON, inArea: false, favorite: true });
    expect(digestMessage([onlyFavorite])).toMatchObject({
      title: '(광고) 투리 · 팔로우한 샵에 새 매물 1개가 올라왔어요',
      url: '/home/favorites?tab=shops',
    });
    expect(digestMessage([onlyFavorite, pick()])).toMatchObject({
      title: '(광고) 투리 · 팔로우한 샵과 상록구에 새 매물 2개가 올라왔어요',
      url: '/home/favorites?tab=shops',
    });
  });

  it('동네 목록에 없는 코드면 샵의 시·군·구 이름을 쓴다', () => {
    expect(digestMessage([pick({ sigunguCode: '99999', sigungu: '어딘가시' })])?.title).toBe(
      '(광고) 투리 · 어딘가시에 새 매물 1개가 올라왔어요',
    );
  });
});

describe('sendSlotDigest', () => {
  it('밤 시간에는 아무것도 읽지 않고 넣지 않는다', async () => {
    state.customers = areaCustomers(1);
    expect(await sendSlotDigest(db, new Date('2026-11-12T22:00:00+09:00'))).toEqual({
      customers: 0,
      sent: 0,
      failed: 0,
      left: 0,
      skipped: 'quiet_hours',
      expired: 3,
    });
    expect(state.slotReads).toEqual([]);
    expect(state.customerReads).toEqual([]);
  });

  it('새로 올라온 매물이 없으면 고객을 읽지 않는다', async () => {
    state.shopSlots = [];
    state.customers = areaCustomers(1);
    expect(await sendSlotDigest(db, NOW)).toMatchObject({ customers: 0, sent: 0, expired: 3 });
    expect(state.customerReads).toEqual([]);
  });

  it('끝나면 알림함 기간(최근 90일)이 지난 알림을 지운다(#371)', async () => {
    state.customers = areaCustomers(1);
    expect(await sendSlotDigest(db, NOW)).toMatchObject({ sent: 1, expired: 3 });
    // 11/12 13:00에서 90일 전(8/14 13:00)
    expect(state.expiredBefore).toEqual([new Date('2026-08-14T04:00:00.000Z')]);
  });

  it('24시간 안에 게시된 매물을 모은다. 보냈어야 할 시각이 앞이면(점검으로 쉼, 이어서 하기) 그 24시간 전부터 모은다', async () => {
    await sendSlotDigest(db, NOW);
    // 어제 오후 1시 차례를 쉬었다
    await sendSlotDigest(db, NOW, { dueAt: new Date('2026-11-11T04:00:00.000Z') });
    expect(state.slotReads).toEqual([
      { since: new Date('2026-11-11T04:00:00.000Z'), now: NOW },
      { since: new Date('2026-11-10T04:00:00.000Z'), now: NOW },
    ]);
  });

  it('고객마다 관심 동네와 팔로우한 샵의 새 매물을 모아 광고성 알림 하나로, 하루 한 번 키로 넣는다', async () => {
    state.shopSlots = [
      shopSlots('s-1', { count: 2 }),
      shopSlots('s-2', { ...DANWON, count: 3, maxDiscount: 50 }),
      shopSlots('s-3', { ...DANWON, count: 7 }),
    ];
    state.customers = areaCustomers(2);
    state.interests = {
      'c-0000': { areaCodes: ['41271'] },
      // 상록구의 s-1은 관심 동네이면서 팔로우한 샵이다. 매물은 한 번만 센다
      'c-0001': { areaCodes: ['41271'], favoriteShopIds: ['s-1', 's-2'] },
    };
    expect(await sendSlotDigest(db, NOW)).toEqual({
      customers: 2,
      sent: 2,
      failed: 0,
      left: 0,
      skipped: null,
      expired: 3,
    });
    expect(state.customerReads[0]).toEqual({
      dateKey: '2026-11-12',
      sigunguCodes: ['41271', '41273'],
      shopIds: ['s-1', 's-2', 's-3'],
      after: null,
      limit: 500,
    });
    expect(state.queued).toEqual([
      {
        accountType: 'customer',
        event: 'slot.digest',
        ad: true,
        items: [
          {
            userId: 'u-0000',
            dedupeKey: 'slot.digest:customer:c-0000:2026-11-12',
            title: '(광고) 투리 · 상록구에 새 매물 2개가 올라왔어요',
            body: '최대 30% 할인. 알림 끄기: 내 정보 > 알림 설정',
            url: '/home/list?region=41271',
          },
          {
            userId: 'u-0001',
            dedupeKey: 'slot.digest:customer:c-0001:2026-11-12',
            title: '(광고) 투리 · 팔로우한 샵과 상록구에 새 매물 5개가 올라왔어요',
            body: '최대 50% 할인. 알림 끄기: 내 정보 > 알림 설정',
            url: '/home/favorites?tab=shops',
          },
        ],
      },
    ]);
  });

  it('이력이 있는 고객에게는 그 샵의 신규 고객 전용 매물만 빼고 센다. 남는 매물이 없으면 알리지 않는다(C-306)', async () => {
    state.shopSlots = [
      shopSlots('s-1', { newCustomerOnly: true, count: 4, maxDiscount: 50 }),
      shopSlots('s-1'),
      shopSlots('s-2', { ...DANWON, newCustomerOnly: true }),
      shopSlots('s-3'),
    ];
    state.customers = areaCustomers(3);
    state.interests['c-0001'] = { areaCodes: ['41273'] };
    state.visited = { 'c-0000': ['s-1'], 'c-0001': ['s-2'] };
    expect(await sendSlotDigest(db, NOW)).toMatchObject({ customers: 3, sent: 2 });
    expect(state.queued[0].items).toMatchObject([
      {
        userId: 'u-0000',
        title: '(광고) 투리 · 상록구에 새 매물 2개가 올라왔어요',
        body: '최대 30% 할인. 알림 끄기: 내 정보 > 알림 설정',
      },
      {
        userId: 'u-0002',
        title: '(광고) 투리 · 상록구에 새 매물 6개가 올라왔어요',
        body: '최대 50% 할인. 알림 끄기: 내 정보 > 알림 설정',
      },
    ]);
    // 이력은 신규 고객 전용 매물이 있는 샵만 본다
    expect(new Set(state.visitedReads.flat())).toEqual(new Set(['s-1', 's-2']));
  });

  it('받을 고객이 1,000명을 넘어도 모두에게 한 번씩 넣는다', async () => {
    state.customers = areaCustomers(1_201);
    expect(await sendSlotDigest(db, NOW)).toMatchObject({ customers: 1_201, sent: 1_201, left: 0 });
    expect(queuedUsers()).toEqual(state.customers.map((customer) => customer.userId));
  });

  it('시간이 다 되면 넣던 묶음까지만 넣고 멈추고, 남은 고객 수를 적는다', async () => {
    state.customers = areaCustomers(1_201);
    const hasTime = vi
      .fn(() => true)
      .mockReturnValueOnce(true)
      .mockReturnValueOnce(false);
    expect(await sendSlotDigest(db, NOW, { hasTime })).toMatchObject({
      customers: 500,
      sent: 500,
      left: 701,
      expired: 3,
    });
    expect(queuedUsers()).toHaveLength(500);
  });

  it('한 묶음이 실패하면 고객부터 다시 읽어 한 번 더 넣는다', async () => {
    state.customers = areaCustomers(501);
    state.fails = [true];
    expect(await sendSlotDigest(db, NOW)).toMatchObject({ customers: 501, sent: 501, failed: 0 });
    expect(state.customerReads.map(({ after }) => after)).toEqual([null, null, 'c-0499', 'c-0500']);
    expect(console.error).toHaveBeenCalledExactlyOnceWith(
      '[notify] 새 매물 알림 실패:',
      500,
      'Error',
    );
  });

  it('다시 해도 실패하면 그 묶음을 실패로 세고 다음 묶음은 넣는다. 다음 묶음도 한 번 더 할 수 있다', async () => {
    state.customers = areaCustomers(501);
    state.fails = [true, true, true];
    expect(await sendSlotDigest(db, NOW)).toMatchObject({ customers: 501, sent: 1, failed: 500 });
    expect(queuedUsers()).toEqual(['u-0500']);
  });
});
