import { beforeEach, describe, expect, it, vi } from 'vitest';

import { encodeCursor } from '@/features/map/slot-list/cursor';
import { getRequestNow } from '@/lib/request-time';
import { getCurrentAccount } from '@/server/auth';

import { loadShopSlots } from './actions';
import { selectPublicShopProfile, selectShopSlots } from './queries';

// 샵 프로필 [더 보기]가 부르는 서버 함수(C-309, #1012 손-2). 조회는 queries.db.test.ts에서 보고,
// 여기서는 "화면이 넘긴 값을 그대로 믿지 않는지, 고객 계정을 서버가 정하는지"를 본다
vi.mock('@/db', () => ({ getDb: vi.fn(() => 'db') }));
vi.mock('@/lib/request-time', () => ({ getRequestNow: vi.fn() }));
vi.mock('@/server/auth', () => ({ getCurrentAccount: vi.fn() }));
vi.mock('./queries', () => ({
  SHOP_SLOT_SORT: 'imminent',
  selectPublicShopProfile: vi.fn(),
  selectShopSlots: vi.fn(),
}));

const NOW = new Date('2026-12-26T01:00:00Z');
const SHOP = '00000000-0000-4000-8000-000000000001';
const JISU = '00000000-0000-4000-8000-000000000002';
const CURSOR = {
  sort: 'imminent',
  value: '2026-12-26T05:00:00.000Z',
  id: '00000000-0000-4000-8000-000000000003',
} as const;
const INPUT = { shopId: SHOP, designerId: null, cursor: encodeCursor(CURSOR) };
const PROFILE = { designers: [{ designerId: JISU, name: '지수' }] };
const EMPTY = { ok: true, data: { items: [], nextCursor: null, serverNow: NOW.toISOString() } };

const accountMock = vi.mocked(getCurrentAccount);
const profileMock = vi.mocked(selectPublicShopProfile);
const slotsMock = vi.mocked(selectShopSlots);

/** 계정에서 이 함수가 보는 값만 */
const account = (mode: 'customer' | 'owner') =>
  ({ mode, customerId: 'me' }) as Awaited<ReturnType<typeof getCurrentAccount>>;

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(getRequestNow).mockResolvedValue(NOW);
  accountMock.mockResolvedValue(account('customer'));
  profileMock.mockResolvedValue(PROFILE as never);
  slotsMock.mockResolvedValue({ items: [], nextCursor: 'next' });
});

describe('loadShopSlots', () => {
  it('앞 쪽의 커서 뒤부터, 고른 디자이너와 로그인한 고객으로 조회한다', async () => {
    expect(await loadShopSlots({ ...INPUT, designerId: JISU })).toEqual({
      ok: true,
      data: { items: [], nextCursor: 'next', serverNow: NOW.toISOString() },
    });
    expect(slotsMock).toHaveBeenCalledExactlyOnceWith('db', {
      profile: PROFILE,
      customerId: 'me',
      now: NOW,
      designerId: JISU,
      cursor: CURSOR,
    });
  });

  it('로그인하지 않았거나 원장님 모드로 둘러보면 고객 없이 조회한다', async () => {
    accountMock.mockResolvedValue(null);
    await loadShopSlots(INPUT);
    accountMock.mockResolvedValue(account('owner'));
    await loadShopSlots(INPUT);
    expect(slotsMock.mock.calls.map(([, query]) => query.customerId)).toEqual([null, null]);
  });

  it('그사이 보이지 않게 된 샵이나 숨긴 디자이너, 다른 샵의 디자이너면 더 볼 매물이 없다', async () => {
    const other = '00000000-0000-4000-8000-000000000009';
    expect(await loadShopSlots({ ...INPUT, designerId: other })).toEqual(EMPTY);
    profileMock.mockResolvedValue(null);
    expect(await loadShopSlots(INPUT)).toEqual(EMPTY);
    expect(slotsMock).not.toHaveBeenCalled();
  });

  it('모양이 틀린 값과 읽을 수 없는 커서는 받지 않는다(첫 쪽이 다시 오지 않게)', async () => {
    const wrong = [
      null,
      { ...INPUT, shopId: '1' },
      { ...INPUT, designerId: '1' },
      { ...INPUT, cursor: '' },
      { ...INPUT, cursor: '글자' },
      { ...INPUT, cursor: 'a'.repeat(513) },
      // 다른 정렬(할인율순)의 커서
      { ...INPUT, cursor: encodeCursor({ sort: 'discount', value: 30, id: CURSOR.id }) },
    ];
    for (const input of wrong) {
      expect(await loadShopSlots(input)).toMatchObject({
        ok: false,
        error: { code: 'INVALID_INPUT' },
      });
    }
    expect(profileMock).not.toHaveBeenCalled();
  });

  it('조회가 실패하면 안내할 수 있게 실패로 답한다', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    slotsMock.mockRejectedValue(new Error('DB 끊김'));
    expect(await loadShopSlots(INPUT)).toMatchObject({ ok: false, error: { code: 'LOAD_FAILED' } });
    expect(log).toHaveBeenCalledOnce();
    log.mockRestore();
  });
});
