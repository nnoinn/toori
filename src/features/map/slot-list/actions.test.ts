import { beforeEach, describe, expect, it, vi } from 'vitest';

import { getRequestNow } from '@/lib/request-time';
import { getCurrentAccount } from '@/server/auth';

import { EMPTY_FILTERS } from '../filters';
import { resolveListArea } from '../list-area';
import { getCustomerLocation } from '../location';
import { findRegion } from '../regions';
import { parseSearchKeyword } from '../search';
import { countFilteredSlots } from './actions';
import { countListItems } from './queries';

// 필터 창의 [매물 N개 보기] 숫자(C-206, 12/19 회의). DB 조회(countListItems)는 queries.db.test.ts에서 보고,
// 여기서는 "그 화면(지도·목록)과 같은 조건으로 세는지, 틀린 입력을 어떻게 돌려주는지"를 본다
vi.mock('@/db', () => ({ getDb: vi.fn(() => 'db') }));
vi.mock('@/lib/request-time', () => ({ getRequestNow: vi.fn() }));
vi.mock('@/server/auth', () => ({ getCurrentAccount: vi.fn() }));
vi.mock('../list-area', () => ({ resolveListArea: vi.fn() }));
vi.mock('../location', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../location')>()),
  getCustomerLocation: vi.fn(),
}));
vi.mock('./queries', () => ({
  countListItems: vi.fn(),
  selectMapShops: vi.fn(),
  selectSlotPage: vi.fn(),
}));

const NOW = new Date('2026-12-22T01:00:00Z');
const DANWON = findRegion('41273')!;
const BOUNDS = { sw: { lat: 37.3, lng: 126.8 }, ne: { lat: 37.33, lng: 126.86 } };

const accountMock = vi.mocked(getCurrentAccount);
const locationMock = vi.mocked(getCustomerLocation);
const areaMock = vi.mocked(resolveListArea);
const countMock = vi.mocked(countListItems);

/** 계정에서 이 함수가 보는 값만 */
const account = (mode: 'customer' | 'owner', customerId: string) =>
  ({ mode, customerId }) as Awaited<ReturnType<typeof getCurrentAccount>>;

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(getRequestNow).mockResolvedValue(NOW);
  accountMock.mockResolvedValue(account('customer', 'me'));
  locationMock.mockResolvedValue(null);
  areaMock.mockImplementation(async (location) => ({
    sigunguCode: location.kind === 'region' ? location.region.code : '41271',
    label: '',
    origin: location.point,
    fromMyLocation: location.kind !== 'region',
  }));
  countMock.mockResolvedValue(18);
});

describe('countFilteredSlots', () => {
  it('지도는 보이는 영역 안을 지도와 같은 조건으로 센다(지도에는 검색이 없다)', async () => {
    expect(
      await countFilteredSlots({ bounds: BOUNDS, search: 'price=20000-50000&q=커트&sort=newest' }),
    ).toEqual({ ok: true, data: { count: 18 } });
    expect(countMock).toHaveBeenCalledExactlyOnceWith('db', {
      bounds: BOUNDS,
      filters: { ...EMPTY_FILTERS, price: { min: 20000, max: 50000 } },
      customerId: 'me',
      now: NOW,
    });
    expect(areaMock).not.toHaveBeenCalled();
  });

  it('목록은 그 화면의 동네 안에서 검색어까지 같은 조건으로 센다', async () => {
    await countFilteredSlots({
      bounds: null,
      search: 'region=41273&q=커트&category=hair&price=-30000',
    });
    expect(areaMock).toHaveBeenCalledExactlyOnceWith({
      kind: 'region',
      point: DANWON.center,
      region: DANWON,
    });
    expect(countMock).toHaveBeenCalledExactlyOnceWith('db', {
      sigunguCode: '41273',
      filters: { ...EMPTY_FILTERS, category: 'hair', price: { min: null, max: 30000 } },
      keyword: parseSearchKeyword('커트'),
      customerId: 'me',
      now: NOW,
    });
  });

  it('원장님 모드로 둘러보면 고객 계정 없이 센다(목록과 같다)', async () => {
    accountMock.mockResolvedValueOnce(account('owner', 'me'));
    await countFilteredSlots({ bounds: BOUNDS, search: '' });
    expect(countMock).toHaveBeenCalledWith('db', expect.objectContaining({ customerId: null }));
  });

  it('동네를 정하지 못하면 세지 않는다', async () => {
    expect(await countFilteredSlots({ bounds: null, search: '' })).toMatchObject({
      ok: false,
      error: { code: 'NO_LIST_AREA' },
    });
    expect(countMock).not.toHaveBeenCalled();
  });

  it('영역이나 주소창 값의 모양이 틀리면 세지 않는다', async () => {
    for (const input of [
      null,
      { search: '' },
      { bounds: null },
      { bounds: { sw: BOUNDS.ne, ne: BOUNDS.sw }, search: '' },
      { bounds: null, search: 'q='.padEnd(1001, 'a') },
    ]) {
      expect(await countFilteredSlots(input)).toMatchObject({
        ok: false,
        error: { code: 'INVALID_INPUT' },
      });
    }
    expect(countMock).not.toHaveBeenCalled();
  });

  it('세다가 오류가 나면 실패로 알린다(버튼은 숫자 없이 [매물 보기])', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    countMock.mockRejectedValueOnce(new Error('db'));
    expect(await countFilteredSlots({ bounds: BOUNDS, search: '' })).toMatchObject({
      ok: false,
      error: { code: 'LOAD_FAILED' },
    });
    expect(log).toHaveBeenCalledOnce();
    log.mockRestore();
  });
});
