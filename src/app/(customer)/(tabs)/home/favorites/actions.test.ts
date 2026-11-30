import { beforeEach, describe, expect, it, vi } from 'vitest';

import { refresh } from 'next/cache';
import { fail, ok } from '@/lib/result';
import { requireCustomer } from '@/server/auth';

import { loadInterestIds, setFavorite, setSlotInterest, setWindowInterest } from './actions';
import {
  addSlotInterest,
  addWindowInterest,
  removeSlotInterest,
  removeWindowInterest,
  selectInterestIds,
} from './slot-interest-store';
import { addFavorite, removeFavorite } from './store';

// 로그인 확인·DB 저장·화면 새로 그리기는 흉내 낸다. 여기서는 "본인 고객 계정의 찜만 바꾸고, 입력·실패를 어떻게 돌려주는지"를 본다.
// 실제 저장(store.ts)은 store.db.test.ts에서 본다
vi.mock('next/cache', () => ({ refresh: vi.fn() }));
vi.mock('@/db', () => ({ getDb: vi.fn(() => 'db') }));
vi.mock('@/server/auth', () => ({ requireCustomer: vi.fn() }));
vi.mock('./store', () => ({ addFavorite: vi.fn(), removeFavorite: vi.fn() }));
vi.mock('./slot-interest-store', () => ({
  addSlotInterest: vi.fn(),
  removeSlotInterest: vi.fn(),
  selectInterestIds: vi.fn(),
  addWindowInterest: vi.fn(),
  removeWindowInterest: vi.fn(),
}));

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

beforeEach(() => {
  vi.clearAllMocks();
  authMock.mockResolvedValue(ok({ userId: 'user-1', customerId: 'customer-1' }));
  addMock.mockResolvedValue(true);
  removeMock.mockResolvedValue(undefined);
  addInterestMock.mockResolvedValue(true);
  removeInterestMock.mockResolvedValue(undefined);
});

describe('setFavorite', () => {
  it('찜하면 내 고객 계정으로 저장하고 화면을 다시 그린다', async () => {
    expect(await setFavorite({ shopId: SHOP_ID, favorite: true })).toEqual(ok({ favorite: true }));
    expect(addMock).toHaveBeenCalledWith('db', 'customer-1', SHOP_ID);
    expect(removeMock).not.toHaveBeenCalled();
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it('찜을 풀면 내 고객 계정의 찜을 지운다', async () => {
    expect(await setFavorite({ shopId: SHOP_ID, favorite: false })).toEqual(
      ok({ favorite: false }),
    );
    expect(removeMock).toHaveBeenCalledWith('db', 'customer-1', SHOP_ID);
    expect(addMock).not.toHaveBeenCalled();
  });

  it('고객으로 로그인하지 않았으면 저장하지 않고 그 이유를 그대로 돌려준다', async () => {
    authMock.mockResolvedValueOnce(fail('UNAUTHENTICATED', '로그인해 주세요'));
    const result = await setFavorite({ shopId: SHOP_ID, favorite: true });
    expect(!result.ok && result.error.code).toBe('UNAUTHENTICATED');
    expect(addMock).not.toHaveBeenCalled();
    expect(refresh).not.toHaveBeenCalled();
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
    expect(refresh).not.toHaveBeenCalled();
  });

  it('저장이 실패하면 다시 시도하라고 알리고, 로그에는 오류 이름만 남긴다', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    addMock.mockRejectedValueOnce(new TypeError(`fetch failed for ${SHOP_ID}`));
    const result = await setFavorite({ shopId: SHOP_ID, favorite: true });
    expect(!result.ok && result.error.code).toBe('SAVE_FAILED');
    expect(log).toHaveBeenCalledWith('[setFavorite] 저장 실패:', 'TypeError');
    expect(refresh).not.toHaveBeenCalled();
    log.mockRestore();
  });
});

describe('setSlotInterest (관심 매물, C-211)', () => {
  it('켜면 내 고객 계정으로 저장하고, 끄면 지우고, 화면을 다시 그린다', async () => {
    expect(await setSlotInterest({ slotId: SLOT_ID, interested: true })).toEqual(
      ok({ interested: true }),
    );
    expect(addInterestMock).toHaveBeenCalledWith('db', 'customer-1', SLOT_ID);
    expect(await setSlotInterest({ slotId: SLOT_ID, interested: false })).toEqual(
      ok({ interested: false }),
    );
    expect(removeInterestMock).toHaveBeenCalledWith('db', 'customer-1', SLOT_ID);
    expect(refresh).toHaveBeenCalledTimes(2);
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
    expect(refresh).not.toHaveBeenCalled();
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
  beforeEach(() => {
    addWindowMock.mockResolvedValue(true);
    removeWindowMock.mockResolvedValue(undefined);
  });

  it('켜면 내 고객 계정으로 저장하고, 끄면 지우고, 화면을 다시 그린다', async () => {
    expect(await setWindowInterest({ windowId: WINDOW_ID, interested: true })).toEqual(
      ok({ interested: true }),
    );
    expect(addWindowMock).toHaveBeenCalledWith('db', 'customer-1', WINDOW_ID);
    expect(await setWindowInterest({ windowId: WINDOW_ID, interested: false })).toEqual(
      ok({ interested: false }),
    );
    expect(removeWindowMock).toHaveBeenCalledWith('db', 'customer-1', WINDOW_ID);
    expect(refresh).toHaveBeenCalledTimes(2);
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
    expect(refresh).not.toHaveBeenCalled();
    log.mockRestore();
  });
});
