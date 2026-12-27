import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { refresh } from 'next/cache';
import { getCustomerLocation } from '@/features/map/location';
import { selectFavoriteSlots } from '@/features/map/slot-list/queries';
import type { ListItem } from '@/features/map/slot-list/types';
import { fail, ok } from '@/lib/result';
import { requireCustomer } from '@/server/auth';

import {
  loadClosedInterests,
  loadInterestIds,
  loadInterestShops,
  reloadFollowSummary,
  reloadInterestShops,
  reloadInterestSlots,
  setFavorite,
  setSlotInterest,
  setWindowInterest,
} from './actions';
import {
  addSlotInterest,
  addWindowInterest,
  removeSlotInterest,
  removeWindowInterest,
  selectInterestIds,
  selectInterestItems,
} from './slot-interest-store';
import { readFollowSummary, readInterestShops, readInterestSlots } from './interest-sources';
import { addFavorite, removeFavorite } from './store';

// 로그인 확인·DB 저장은 흉내 낸다. 여기서는 "본인 고객 계정의 찜만 바꾸고, 입력·실패를 어떻게 돌려주는지"를 본다.
// 실제 저장(store.ts)은 store.db.test.ts에서 본다.
// 저장해도 화면을 새로 그리지 않는지(refresh)도 본다. 부르면 Next.js가 뒤로 가기용으로 남겨 둔 목록을 지워서, 보던 자리를 잃는다(SHOW-48)
vi.mock('next/cache', () => ({ refresh: vi.fn() }));
vi.mock('@/db', () => ({ getDb: vi.fn(() => 'db') }));
vi.mock('@/server/auth', () => ({ requireCustomer: vi.fn() }));
vi.mock('@/lib/request-time', () => ({ getRequestNow: vi.fn(async () => NOW) }));
vi.mock('@/features/map/location', () => ({ getCustomerLocation: vi.fn(async () => null) }));
vi.mock('@/features/map/slot-list/queries', () => ({ selectFavoriteSlots: vi.fn() }));
vi.mock('./interest-sources', () => ({
  readInterestSlots: vi.fn(),
  readInterestShops: vi.fn(),
  readFollowSummary: vi.fn(),
}));
vi.mock('./store', () => ({ addFavorite: vi.fn(), removeFavorite: vi.fn() }));
vi.mock('./slot-interest-store', () => ({
  addSlotInterest: vi.fn(),
  removeSlotInterest: vi.fn(),
  selectInterestIds: vi.fn(),
  selectInterestItems: vi.fn(),
  addWindowInterest: vi.fn(),
  removeWindowInterest: vi.fn(),
}));

const NOW = new Date('2026-12-26T03:00:00.000Z');
/** 저장하는 데 2초 걸렸을 때 저장을 마친 시각 */
const SAVED_AT = '2026-12-26T03:00:02.000Z';
const SHOP_ID = '6f2c1d8e-3b4a-4c5d-9e7f-0a1b2c3d4e5f';
const authMock = vi.mocked(requireCustomer);
const addMock = vi.mocked(addFavorite);
const removeMock = vi.mocked(removeFavorite);
const SLOT_ID = '7a3d2e9f-4c5b-4d6e-8f9a-1b2c3d4e5f60';
const addInterestMock = vi.mocked(addSlotInterest);
const removeInterestMock = vi.mocked(removeSlotInterest);
const interestIdsMock = vi.mocked(selectInterestIds);
const WINDOW_ID = '8b4e3f0a-5d6c-4e7f-9a0b-2c3d4e5f6071';
const addWindowMock = vi.mocked(addWindowInterest);
const removeWindowMock = vi.mocked(removeWindowInterest);
const interestItemsMock = vi.mocked(selectInterestItems);
const favoriteSlotsMock = vi.mocked(selectFavoriteSlots);
const locationMock = vi.mocked(getCustomerLocation);

/** 서로 다른 id count개 */
const uuids = (count: number) =>
  Array.from(
    { length: count },
    (_, index) => `00000000-0000-4000-8000-${String(index).padStart(12, '0')}`,
  );

const listItem = (slotId: string, shopId: string): ListItem => ({
  kind: 'slot',
  slotId,
  shopId,
  shopName: '테스트 미용실',
  category: '미용실',
  menuName: '커트',
  designerName: null,
  startAt: '2026-12-26T05:00:00.000Z',
  listPrice: 20000,
  salePrice: 14000,
  discountRate: 30,
  imageUrl: null,
  distanceMeters: null,
  badges: [],
});

beforeEach(() => {
  vi.clearAllMocks();
  vi.useFakeTimers({ toFake: ['Date'], now: NOW });
  /** DB가 저장을 마치면 시계가 2초 가 있다 */
  const saves = async () => void vi.setSystemTime(SAVED_AT);
  const adds = async () => {
    await saves();
    return true;
  };
  authMock.mockResolvedValue(ok({ userId: 'user-1', customerId: 'customer-1' }));
  addMock.mockImplementation(adds);
  removeMock.mockImplementation(saves);
  addInterestMock.mockImplementation(adds);
  removeInterestMock.mockImplementation(saves);
  addWindowMock.mockImplementation(adds);
  removeWindowMock.mockImplementation(saves);
});

afterEach(() => {
  expect(refresh).not.toHaveBeenCalled();
  vi.useRealTimers();
});

describe('setFavorite', () => {
  it('찜하면 내 고객 계정으로 저장하고, 저장을 마친 시각을 돌려준다', async () => {
    expect(await setFavorite({ shopId: SHOP_ID, favorite: true })).toEqual(
      ok({ favorite: true, savedAt: SAVED_AT }),
    );
    expect(addMock).toHaveBeenCalledWith('db', 'customer-1', SHOP_ID);
    expect(removeMock).not.toHaveBeenCalled();
  });

  it('찜을 풀면 내 고객 계정의 찜을 지운다', async () => {
    expect(await setFavorite({ shopId: SHOP_ID, favorite: false })).toEqual(
      ok({ favorite: false, savedAt: SAVED_AT }),
    );
    expect(removeMock).toHaveBeenCalledWith('db', 'customer-1', SHOP_ID);
    expect(addMock).not.toHaveBeenCalled();
  });

  it('고객으로 로그인하지 않았으면 저장하지 않고 그 이유를 그대로 돌려준다', async () => {
    authMock.mockResolvedValueOnce(fail('UNAUTHENTICATED', '로그인해 주세요'));
    const result = await setFavorite({ shopId: SHOP_ID, favorite: true });
    expect(!result.ok && result.error.code).toBe('UNAUTHENTICATED');
    expect(addMock).not.toHaveBeenCalled();
  });

  it('샵 ID가 이상하거나 값이 빠지면 저장하지 않는다', async () => {
    for (const input of [
      { shopId: 'not-a-uuid', favorite: true },
      { shopId: SHOP_ID },
      { shopId: SHOP_ID, favorite: 'yes' },
      null,
    ]) {
      const result = await setFavorite(input);
      expect(!result.ok && result.error.code).toBe('INVALID_INPUT');
    }
    expect(addMock).not.toHaveBeenCalled();
    expect(removeMock).not.toHaveBeenCalled();
  });

  it('찜할 수 없는 샵(없거나 볼 수 없는 샵)이면 알려 준다', async () => {
    addMock.mockResolvedValueOnce(false);
    const result = await setFavorite({ shopId: SHOP_ID, favorite: true });
    expect(!result.ok && result.error.code).toBe('SHOP_NOT_FOUND');
  });

  it('저장이 실패하면 다시 시도하라고 알리고, 로그에는 오류 이름만 남긴다', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    addMock.mockRejectedValueOnce(new TypeError(`fetch failed for ${SHOP_ID}`));
    const result = await setFavorite({ shopId: SHOP_ID, favorite: true });
    expect(!result.ok && result.error.code).toBe('SAVE_FAILED');
    expect(log).toHaveBeenCalledWith('[setFavorite] 저장 실패:', 'TypeError');
    log.mockRestore();
  });
});

describe('setSlotInterest (관심 매물, C-211)', () => {
  it('켜면 내 고객 계정으로 저장하고, 끄면 지우고, 저장을 마친 시각을 돌려준다', async () => {
    expect(await setSlotInterest({ slotId: SLOT_ID, interested: true })).toEqual(
      ok({ interested: true, savedAt: SAVED_AT }),
    );
    expect(addInterestMock).toHaveBeenCalledWith('db', 'customer-1', SLOT_ID);
    expect(await setSlotInterest({ slotId: SLOT_ID, interested: false })).toEqual(
      ok({ interested: false, savedAt: SAVED_AT }),
    );
    expect(removeInterestMock).toHaveBeenCalledWith('db', 'customer-1', SLOT_ID);
  });

  it('고객으로 로그인하지 않았거나 입력이 이상하면 저장하지 않는다', async () => {
    authMock.mockResolvedValueOnce(fail('WRONG_MODE', '고객으로 들어와 주세요'));
    const wrongMode = await setSlotInterest({ slotId: SLOT_ID, interested: true });
    expect(!wrongMode.ok && wrongMode.error.code).toBe('WRONG_MODE');
    for (const input of [{ slotId: 'nope', interested: true }, { slotId: SLOT_ID }, null]) {
      const result = await setSlotInterest(input);
      expect(!result.ok && result.error.code).toBe('INVALID_INPUT');
    }
    expect(addInterestMock).not.toHaveBeenCalled();
    expect(removeInterestMock).not.toHaveBeenCalled();
  });

  it('관심 표시할 수 없는 매물이면 SLOT_NOT_FOUND, 저장이 실패하면 SAVE_FAILED', async () => {
    addInterestMock.mockResolvedValueOnce(false);
    const missing = await setSlotInterest({ slotId: SLOT_ID, interested: true });
    expect(!missing.ok && missing.error.code).toBe('SLOT_NOT_FOUND');

    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    addInterestMock.mockRejectedValueOnce(new TypeError('boom'));
    const failed = await setSlotInterest({ slotId: SLOT_ID, interested: true });
    expect(!failed.ok && failed.error.code).toBe('SAVE_FAILED');
    expect(log).toHaveBeenCalledWith('[setSlotInterest] 저장 실패:', 'TypeError');
    log.mockRestore();
  });
});

describe('loadInterestIds (카드 하트, C-211)', () => {
  it('내 고객 계정의 관심 매물·시간대 id를 돌려준다', async () => {
    interestIdsMock.mockResolvedValueOnce({ slotIds: [SLOT_ID], windowIds: [WINDOW_ID] });
    expect(await loadInterestIds()).toEqual(ok({ slotIds: [SLOT_ID], windowIds: [WINDOW_ID] }));
    expect(interestIdsMock).toHaveBeenCalledWith('db', 'customer-1');
  });

  it('고객으로 로그인하지 않았으면 읽지 않고 빈 목록(하트는 비어 보이고 누르면 로그인으로)', async () => {
    for (const code of ['UNAUTHENTICATED', 'WRONG_MODE', 'NO_CUSTOMER_ACCOUNT']) {
      authMock.mockResolvedValueOnce(fail(code, '로그인해 주세요'));
      expect(await loadInterestIds()).toEqual(ok({ slotIds: [], windowIds: [] }));
    }
    expect(interestIdsMock).not.toHaveBeenCalled();
  });

  it('읽기가 실패하면 LOAD_FAILED, 로그에는 오류 이름만 남긴다', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    interestIdsMock.mockRejectedValueOnce(new TypeError('boom'));
    const result = await loadInterestIds();
    expect(!result.ok && result.error.code).toBe('LOAD_FAILED');
    expect(log).toHaveBeenCalledWith('[loadInterestIds] 조회 실패:', 'TypeError');
    log.mockRestore();
  });
});

describe('setWindowInterest (시간대 매물 관심, C-211)', () => {
  it('켜면 내 고객 계정으로 저장하고, 끄면 지우고, 저장을 마친 시각을 돌려준다', async () => {
    expect(await setWindowInterest({ windowId: WINDOW_ID, interested: true })).toEqual(
      ok({ interested: true, savedAt: SAVED_AT }),
    );
    expect(addWindowMock).toHaveBeenCalledWith('db', 'customer-1', WINDOW_ID);
    expect(await setWindowInterest({ windowId: WINDOW_ID, interested: false })).toEqual(
      ok({ interested: false, savedAt: SAVED_AT }),
    );
    expect(removeWindowMock).toHaveBeenCalledWith('db', 'customer-1', WINDOW_ID);
  });

  it('고객으로 로그인하지 않았거나 입력이 이상하면 저장하지 않는다', async () => {
    authMock.mockResolvedValueOnce(fail('UNAUTHENTICATED', '로그인해 주세요'));
    const signedOut = await setWindowInterest({ windowId: WINDOW_ID, interested: true });
    expect(!signedOut.ok && signedOut.error.code).toBe('UNAUTHENTICATED');
    for (const input of [
      { windowId: 'nope', interested: true },
      { slotId: SLOT_ID, interested: true },
      null,
    ]) {
      const result = await setWindowInterest(input);
      expect(!result.ok && result.error.code).toBe('INVALID_INPUT');
    }
    expect(addWindowMock).not.toHaveBeenCalled();
    expect(removeWindowMock).not.toHaveBeenCalled();
  });

  it('관심 표시할 수 없는 시간대면 WINDOW_NOT_FOUND, 저장이 실패하면 SAVE_FAILED', async () => {
    addWindowMock.mockResolvedValueOnce(false);
    const missing = await setWindowInterest({ windowId: WINDOW_ID, interested: true });
    expect(!missing.ok && missing.error.code).toBe('WINDOW_NOT_FOUND');

    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    removeWindowMock.mockRejectedValueOnce(new TypeError('boom'));
    const failed = await setWindowInterest({ windowId: WINDOW_ID, interested: false });
    expect(!failed.ok && failed.error.code).toBe('SAVE_FAILED');
    expect(log).toHaveBeenCalledWith('[setWindowInterest] 저장 실패:', 'TypeError');
    log.mockRestore();
  });
});

describe('loadClosedInterests (마감된 관심 매물 [더 보기], #1012 손-4)', () => {
  const ids = { slotIds: [SLOT_ID], windowIds: [WINDOW_ID] };

  it('내 고객 계정의 관심 가운데 물은 매물·시간대를 돌려준다', async () => {
    const items = [listItem(SLOT_ID, SHOP_ID)];
    interestItemsMock.mockResolvedValueOnce(items);
    expect(await loadClosedInterests(ids)).toEqual(ok(items));
    expect(interestItemsMock).toHaveBeenCalledWith(
      'db',
      { customerId: 'customer-1', now: NOW },
      ids,
    );
  });

  it('한 번에 20개까지 물을 수 있다. 더 묻거나 id가 이상하면 읽지 않는다', async () => {
    interestItemsMock.mockResolvedValue([]);
    const twenty = { slotIds: uuids(15), windowIds: uuids(5) };
    expect(await loadClosedInterests(twenty)).toEqual(ok([]));
    interestItemsMock.mockClear();
    for (const input of [
      { slotIds: uuids(15), windowIds: uuids(6) },
      { slotIds: ['nope'], windowIds: [] },
      { slotIds: [SLOT_ID] },
      null,
    ]) {
      const result = await loadClosedInterests(input);
      expect(!result.ok && result.error.code).toBe('INVALID_INPUT');
    }
    expect(interestItemsMock).not.toHaveBeenCalled();
  });

  it('고객으로 로그인하지 않았으면 읽지 않는다', async () => {
    authMock.mockResolvedValueOnce(fail('UNAUTHENTICATED', '로그인해 주세요'));
    const result = await loadClosedInterests(ids);
    expect(!result.ok && result.error.code).toBe('UNAUTHENTICATED');
    expect(interestItemsMock).not.toHaveBeenCalled();
  });

  it('읽기가 실패하면 LOAD_FAILED, 로그에는 오류 이름만 남긴다', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    interestItemsMock.mockRejectedValueOnce(new TypeError(`fetch failed for ${SLOT_ID}`));
    const result = await loadClosedInterests(ids);
    expect(!result.ok && result.error.code).toBe('LOAD_FAILED');
    expect(log).toHaveBeenCalledWith('[loadClosedInterests] 조회 실패:', 'TypeError');
    log.mockRestore();
  });
});

describe('loadInterestShops (팔로우한 샵 [더 보기], #1012 손-4)', () => {
  const [shopA, shopB] = uuids(2);
  const [one, two, three] = uuids(3);

  it('내가 팔로우한 샵 가운데 물은 샵의 매물을 샵마다 묶어 돌려주고, 고른 위치가 있으면 거리도 잰다', async () => {
    const items = [listItem(one, shopB), listItem(two, shopA), listItem(three, shopB)];
    favoriteSlotsMock.mockResolvedValueOnce(items);
    const point = { lat: 37.3, lng: 126.8 };
    locationMock.mockResolvedValueOnce({ kind: 'myLocation', point, region: null });

    const result = await loadInterestShops({ shopIds: [shopA, shopB] });
    expect(result.ok && result.data.map(({ shop, items }) => [shop.shopId, items.length])).toEqual([
      [shopB, 2],
      [shopA, 1],
    ]);
    expect(favoriteSlotsMock).toHaveBeenCalledWith('db', {
      customerId: 'customer-1',
      now: NOW,
      origin: point,
      shopIds: [shopA, shopB],
    });
  });

  it('위치를 고르지 않았으면 거리 없이 읽는다', async () => {
    favoriteSlotsMock.mockResolvedValueOnce([]);
    expect(await loadInterestShops({ shopIds: [shopA] })).toEqual(ok([]));
    expect(favoriteSlotsMock).toHaveBeenCalledWith('db', expect.objectContaining({ origin: null }));
  });

  it('한 번에 20곳까지 물을 수 있다. 더 묻거나 id가 이상하면 읽지 않는다', async () => {
    favoriteSlotsMock.mockResolvedValue([]);
    expect(await loadInterestShops({ shopIds: uuids(20) })).toEqual(ok([]));
    favoriteSlotsMock.mockClear();
    for (const input of [{ shopIds: uuids(21) }, { shopIds: ['nope'] }, {}, null]) {
      const result = await loadInterestShops(input);
      expect(!result.ok && result.error.code).toBe('INVALID_INPUT');
    }
    expect(favoriteSlotsMock).not.toHaveBeenCalled();
  });

  it('고객으로 로그인하지 않았으면 읽지 않고, 읽기가 실패하면 LOAD_FAILED', async () => {
    authMock.mockResolvedValueOnce(fail('WRONG_MODE', '고객으로 들어와 주세요'));
    const wrongMode = await loadInterestShops({ shopIds: [shopA] });
    expect(!wrongMode.ok && wrongMode.error.code).toBe('WRONG_MODE');
    expect(favoriteSlotsMock).not.toHaveBeenCalled();

    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    favoriteSlotsMock.mockRejectedValueOnce(new TypeError('boom'));
    const failed = await loadInterestShops({ shopIds: [shopA] });
    expect(!failed.ok && failed.error.code).toBe('LOAD_FAILED');
    expect(log).toHaveBeenCalledWith('[loadInterestShops] 조회 실패:', 'TypeError');
    log.mockRestore();
  });
});

// 하트나 팔로우를 바꾼 뒤 관심 화면과 홈의 상자가 자기 부분만 다시 읽는 함수(SHOW-48). 입력을 받지 않는다
describe.each([
  ['reloadInterestSlots', reloadInterestSlots, vi.mocked(readInterestSlots)],
  ['reloadInterestShops', reloadInterestShops, vi.mocked(readInterestShops)],
  ['reloadFollowSummary', reloadFollowSummary, vi.mocked(readFollowSummary)],
])('%s', (name, reload, read) => {
  it('내 고객 계정의 것을 지금 시각으로 다시 읽는다', async () => {
    const source = { serverNow: SAVED_AT };
    read.mockResolvedValueOnce(source as never);
    expect(await reload()).toEqual(ok(source));
    expect(read).toHaveBeenCalledWith('customer-1', NOW);
  });

  it('고객으로 로그인하지 않았으면 읽지 않고, 읽기가 실패하면 LOAD_FAILED', async () => {
    authMock.mockResolvedValueOnce(fail('UNAUTHENTICATED', '로그인해 주세요'));
    const signedOut = await reload();
    expect(!signedOut.ok && signedOut.error.code).toBe('UNAUTHENTICATED');
    expect(read).not.toHaveBeenCalled();

    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    read.mockRejectedValueOnce(new TypeError('boom'));
    const failed = await reload();
    expect(!failed.ok && failed.error.code).toBe('LOAD_FAILED');
    expect(log).toHaveBeenCalledWith(`[${name}] 조회 실패:`, 'TypeError');
    log.mockRestore();
  });
});
