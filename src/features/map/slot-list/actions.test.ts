import { beforeEach, describe, expect, it, vi } from 'vitest';

import { getRequestNow } from '@/lib/request-time';
import { getCurrentAccount } from '@/server/auth';

import { EMPTY_FILTERS } from '../filters';
import { resolveListArea } from '../list-area';
import { getCustomerLocation, resolveCustomerLocation } from '../location';
import { shopSurroundings } from '../map-place';
import { findRegion } from '../regions';
import { parseSearchKeyword } from '../search';
import { countFilteredSlots, loadHomeMap, loadHomeSlots, loadRegionSlots } from './actions';
import { countListItems, selectMapMarks, selectSimilarItems, selectSlotPage } from './queries';
import type { ListItem } from './types';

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
  selectMapMarks: vi.fn(),
  selectSimilarItems: vi.fn(),
  selectSlotPage: vi.fn(),
}));

const NOW = new Date('2026-12-22T01:00:00Z');
const DANWON = findRegion('41273')!;
const BOUNDS = { sw: { lat: 37.3, lng: 126.8 }, ne: { lat: 37.33, lng: 126.86 } };

const accountMock = vi.mocked(getCurrentAccount);
const locationMock = vi.mocked(getCustomerLocation);
const areaMock = vi.mocked(resolveListArea);
const countMock = vi.mocked(countListItems);
const pageMock = vi.mocked(selectSlotPage);
const similarMock = vi.mocked(selectSimilarItems);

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
      { bounds: null, search: 'q='.padEnd(20_000, 'a') },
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

describe('loadHomeMap', () => {
  const marksMock = vi.mocked(selectMapMarks);

  it('보이는 영역과 확대 정도를 그대로 넘겨 핀이나 시·군·구마다 센 수를 준다(#1012 손-3)', async () => {
    const marks = {
      kind: 'areas' as const,
      level: 8,
      items: [{ sigunguCode: '41273', slotCount: 7, lat: 37.31, lng: 126.83 }],
    };
    marksMock.mockResolvedValueOnce(marks);
    expect(await loadHomeMap({ bounds: BOUNDS, level: 8, search: 'category=hair' })).toEqual({
      ok: true,
      data: marks,
    });
    expect(marksMock).toHaveBeenCalledExactlyOnceWith('db', {
      bounds: BOUNDS,
      level: 8,
      filters: { ...EMPTY_FILTERS, category: 'hair' },
      customerId: 'me',
      now: NOW,
    });
  });

  it('영역이나 확대 정도의 모양이 틀리면 찾지 않는다', async () => {
    for (const input of [
      { bounds: BOUNDS, search: '' },
      { bounds: BOUNDS, level: '8', search: '' },
      { bounds: { sw: BOUNDS.ne, ne: BOUNDS.sw }, level: 8, search: '' },
    ]) {
      expect(await loadHomeMap(input)).toMatchObject({
        ok: false,
        error: { code: 'INVALID_INPUT' },
      });
    }
    expect(marksMock).not.toHaveBeenCalled();
  });
});

describe('loadHomeSlots 핀으로 고른 샵 (#1012 손-3)', () => {
  const SHOP = { shopId: '01999999-0000-7000-8000-000000000001', lat: 37.301, lng: 126.802 };
  const load = (shop: typeof SHOP | null) =>
    loadHomeSlots({ bounds: BOUNDS, search: '', cursor: null, shop });

  beforeEach(() => {
    pageMock.mockResolvedValue({ items: [], nextCursor: null });
  });

  it('그 샵의 매물만, 보이는 지도가 아니라 그 샵의 자리에서 찾는다', async () => {
    expect(await load(SHOP)).toMatchObject({ ok: true });
    expect(pageMock).toHaveBeenLastCalledWith(
      'db',
      expect.objectContaining({ shopId: SHOP.shopId, bounds: shopSurroundings(SHOP) }),
    );
    await load(null);
    expect(pageMock).toHaveBeenLastCalledWith(
      'db',
      expect.objectContaining({ shopId: null, bounds: BOUNDS }),
    );
  });

  it('거리는 고른 동네나 내 위치부터 잰다. 내 위치를 기억하는 하루가 지나 없으면 보이는 지도의 가운데부터 잰다', async () => {
    const originOf = async (shop: typeof SHOP | null) => {
      await load(shop);
      return pageMock.mock.lastCall![1].origin;
    };
    const middle = { lat: expect.closeTo(37.315, 9), lng: expect.closeTo(126.83, 9) };
    expect(await originOf(null)).toEqual(middle);
    // 고른 샵의 자리부터 재면 멀리 있는 샵도 모두 "10m"로 나온다
    expect(await originOf(SHOP)).toEqual(middle);

    locationMock.mockResolvedValue({ kind: 'region', point: DANWON.center, region: DANWON });
    expect(await originOf(SHOP)).toEqual(DANWON.center);
  });
});

describe('주소가 길 때', () => {
  // 주소에서 한글 한 글자는 아홉 글자(%EA%B0%80)이고, 광고로 들어오면 긴 꼬리표가 붙는다
  const words = new URLSearchParams({ region: '41273', q: '가'.repeat(300) }).toString();
  const tag = `region=41273&sort=newest&fbclid=${'a'.repeat(3000)}`;

  it.each([
    ['긴 검색어', words],
    ['광고 꼬리표', tag],
  ])('%s가 붙은 주소로 들어와도 목록·지도·필터 창이 매물을 보여 준다', async (_, search) => {
    pageMock.mockResolvedValue({ items: [], nextCursor: null });
    similarMock.mockResolvedValue([]);
    vi.mocked(selectMapMarks).mockResolvedValue({ kind: 'shops', items: [] });
    const results = await Promise.all([
      loadRegionSlots({ search, cursor: null, location: '41273' }),
      loadHomeMap({ bounds: BOUNDS, level: 6, search }),
      loadHomeSlots({ bounds: BOUNDS, search, cursor: null, shop: null }),
      countFilteredSlots({ bounds: null, search }),
      countFilteredSlots({ bounds: BOUNDS, search }),
    ]);
    expect(results.map((result) => result.ok)).toEqual([true, true, true, true, true]);
  });

  it('검색어는 다듬은 길이까지만 찾는다', async () => {
    await countFilteredSlots({ bounds: null, search: words });
    expect(countMock).toHaveBeenCalledWith(
      'db',
      expect.objectContaining({ keyword: parseSearchKeyword('가'.repeat(300)) }),
    );
  });
});

// 매물 목록 화면은 떠나도 남아 있다가 돌아오면 매물만 다시 부른다. 그사이 동네가 바뀌었으면 제목은 앞 동네인데 매물은 새 동네 것이 된다
describe('loadRegionSlots 화면에 적힌 동네와 서버의 동네 (#1012)', () => {
  const ME = '37.3189,126.8386';
  const load = (location: string, search = '') =>
    loadRegionSlots({ search, cursor: null, location });

  beforeEach(() => {
    pageMock.mockResolvedValue({ items: [], nextCursor: null });
  });

  it.each([
    ['다른 탭에서 동네를 바꿨다', '41273', { region: '41271' }],
    [
      '다른 탭에서 [내 위치로]를 눌렀다(같은 단원구라도 거리가 달라진다)',
      '41273',
      { myLocation: ME },
    ],
    ['내 위치를 기억하는 하루가 지나 예전에 고른 동네만 남았다', ME, { region: '41271' }],
    ['고른 동네도 내 위치도 지워졌다', '41273', {}],
  ])('%s: 매물을 주지 않고 동네가 바뀌었다고 알린다', async (_, shown, cookies) => {
    locationMock.mockResolvedValue(resolveCustomerLocation(cookies));
    expect(await load(shown)).toMatchObject({ ok: false, error: { code: 'LOCATION_CHANGED' } });
    expect(pageMock).not.toHaveBeenCalled();
    expect(countMock).not.toHaveBeenCalled();
  });

  it('위치가 그대로면 매물을 준다. 동네 링크로 보는 중이면 다른 탭에서 동네를 바꿔도 링크의 동네 그대로다', async () => {
    locationMock.mockResolvedValue(resolveCustomerLocation({ region: '41271', myLocation: ME }));
    expect(await load(ME)).toMatchObject({ ok: true });
    expect(await load('41273', 'region=41273')).toMatchObject({ ok: true });
    expect(pageMock).toHaveBeenLastCalledWith(
      'db',
      expect.objectContaining({ sigunguCode: '41273', origin: DANWON.center }),
    );
  });

  it('화면에 적힌 동네를 보내지 않으면 매물을 주지 않는다', async () => {
    for (const location of [undefined, null, 41273, 'a'.repeat(200)]) {
      expect(await loadRegionSlots({ search: '', cursor: null, location })).toMatchObject({
        ok: false,
        error: { code: 'INVALID_INPUT' },
      });
    }
  });
});

describe('loadRegionSlots 비슷한 결과 (C-210, 12/22 nnoinn)', () => {
  // 화면에 그리지 않으므로 목록 줄 모양은 이 테스트에 필요 없다
  const item = { kind: 'slot', slotId: 'a' } as ListItem;
  const similarItem = { kind: 'slot', slotId: 'b' } as ListItem;

  beforeEach(() => {
    similarMock.mockResolvedValue([similarItem]);
  });

  it('검색 중이면 딱 맞는 결과의 마지막 쪽에만 비슷한 결과를 같이 준다', async () => {
    // 첫 쪽이 마지막 쪽이고 딱 맞는 매물이 없다 → 낱말 하나라도 맞는 매물까지 찾게 한다
    pageMock.mockResolvedValueOnce({ items: [], nextCursor: null });
    const first = await loadRegionSlots({
      search: 'region=41273&q=뿌염&sort=cheapest',
      cursor: null,
      location: '41273',
    });
    expect(first).toMatchObject({ ok: true, data: { items: [], similar: [similarItem] } });
    expect(similarMock).toHaveBeenCalledExactlyOnceWith('db', {
      sigunguCode: '41273',
      filters: EMPTY_FILTERS,
      keyword: parseSearchKeyword('뿌염'),
      customerId: 'me',
      now: NOW,
      origin: DANWON.center,
      sort: 'cheapest',
      exactEmpty: true,
    });

    // 다음 쪽이 남아 있으면 아직 찾지 않는다
    similarMock.mockClear();
    pageMock.mockResolvedValueOnce({ items: [item], nextCursor: 'next' });
    const more = await loadRegionSlots({
      search: 'region=41273&q=뿌염',
      cursor: null,
      location: '41273',
    });
    expect(more).toMatchObject({ ok: true, data: { similar: [] } });
    expect(similarMock).not.toHaveBeenCalled();

    // 이어 불러온 마지막 쪽이면 앞쪽에 딱 맞는 매물이 있었으므로 그 말이 들어가는 종류만 찾게 한다
    pageMock.mockResolvedValueOnce({ items: [], nextCursor: null });
    await loadRegionSlots({ search: 'region=41273&q=뿌염', cursor: 'next', location: '41273' });
    expect(similarMock).toHaveBeenCalledWith('db', expect.objectContaining({ exactEmpty: false }));
  });

  it('비슷한 결과를 찾다 오류가 나도 딱 맞는 결과는 그대로 준다', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    pageMock.mockResolvedValueOnce({ items: [item], nextCursor: null });
    similarMock.mockRejectedValueOnce(new Error('db'));
    expect(
      await loadRegionSlots({ search: 'region=41273&q=뿌염', cursor: null, location: '41273' }),
    ).toMatchObject({
      ok: true,
      data: { items: [item], similar: [] },
    });
    expect(log).toHaveBeenCalledOnce();
    log.mockRestore();
  });

  it('검색어가 없으면 비슷한 결과를 찾지 않는다', async () => {
    pageMock.mockResolvedValueOnce({ items: [], nextCursor: null });
    expect(
      await loadRegionSlots({ search: 'region=41273', cursor: null, location: '41273' }),
    ).toMatchObject({
      ok: true,
      data: { similar: [] },
    });
    expect(similarMock).not.toHaveBeenCalled();
  });
});
