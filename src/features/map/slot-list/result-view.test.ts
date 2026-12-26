import { describe, expect, it, vi } from 'vitest';

import { fail, ok } from '@/lib/result';

import type { MapMarks } from '../types';
import {
  appendPage,
  appendSearchPage,
  loadPages,
  resultView,
  selectedShopGone,
  shopSlotCount,
} from './result-view';
import { type ListItem, listItemKey } from './types';

const A = 'area-a';
const B = 'area-b';

describe('홈 핀·목록을 다시 불러오는 동안 보여줄 것 (#199)', () => {
  it('처음 불러올 때만 회색 카드', () => {
    expect(resultView(A, null, null)).toEqual({
      data: null,
      initialLoading: true,
      refreshing: false,
      error: null,
      current: false,
    });
    // 지도가 준비되기 전(조건 없음)도 처음 불러오는 중이다
    expect(resultView(null, null, null).initialLoading).toBe(true);
  });

  it('받은 결과가 지금 조건의 것이면 그대로 보여준다', () => {
    expect(resultView(A, { key: A, data: [1, 2] }, null)).toEqual({
      data: [1, 2],
      initialLoading: false,
      refreshing: false,
      error: null,
      current: true,
    });
  });

  it('지도를 옮겨 조건이 바뀌면 새 결과가 올 때까지 이전 결과를 두고 작은 표시만', () => {
    const view = resultView(B, { key: A, data: [1, 2] }, null);
    expect(view.data).toEqual([1, 2]);
    expect(view.initialLoading).toBe(false);
    expect(view.refreshing).toBe(true);
    // 이전 결과로는 이어 불러오지 않는다(새 영역과 다른 목록이라서)
    expect(view.current).toBe(false);
  });

  it('새 조건을 불러오지 못하면 이전 결과는 두고 실패를 알린다', () => {
    const view = resultView(B, { key: A, data: [1, 2] }, { key: B, message: '실패' });
    expect(view.data).toEqual([1, 2]);
    expect(view.refreshing).toBe(false);
    expect(view.error).toBe('실패');
  });

  it('처음부터 불러오지 못하면 보여줄 것 없이 실패', () => {
    const view = resultView(A, null, { key: A, message: '실패' });
    expect(view.data).toBeNull();
    expect(view.initialLoading).toBe(false);
    expect(view.error).toBe('실패');
  });

  it('지난 조건의 실패는 지금 조건에 쓰지 않는다', () => {
    const view = resultView(B, { key: A, data: [1] }, { key: A, message: '지난 실패' });
    expect(view.error).toBeNull();
    expect(view.refreshing).toBe(true);
  });
});

/** 핀으로 고른 샵 */
const shop = { shopId: 'a', name: '샵', lat: 37.3, lng: 126.8, slotCount: 3 };

// 핀을 눌러 샵 하나만 보다가 매물에 들어갔다 나왔는데, 그사이 그 샵의 매물이 모두 예약되거나 마감된 때(#1012).
// 핀으로는 알 수 없다. 샵이 많으면 핀 대신 시·군·구마다 센 수가 오고(손-3), 지도가 줄면 그 핀이 보이는 영역 밖으로 나간다
describe('지도에서 고른 샵의 매물이 모두 없어졌는지', () => {
  it('고른 샵의 목록을 다시 받았는데 비었으면 없어진 것이다', () => {
    expect(selectedShopGone(shop, [])).toBe(true);
    expect(selectedShopGone(shop, ['매물'])).toBe(false);
  });

  it('샵을 고르지 않았으면 목록이 비어도 없어진 샵이 없다', () => {
    expect(selectedShopGone(null, [])).toBe(false);
  });
});

// 폰에서는 핀을 누르면 목록이 올라오며 지도가 줄어, 고른 샵의 핀이 보이는 영역 밖으로 나가기도 한다(#1012 손-3)
describe('고른 샵의 제목에 적을 매물 수', () => {
  const pins = (slotCount: number): MapMarks => ({
    kind: 'shops',
    items: [
      { ...shop, shopId: 'b', slotCount: 9 },
      { ...shop, slotCount },
    ],
  });

  it('그 샵의 목록을 끝까지 받았으면 목록에 있는 수다', () => {
    expect(shopSlotCount(shop, pins(5), { items: ['1', '2'], nextCursor: null })).toBe(2);
  });

  it('목록을 받는 중이거나 더 있으면 지금 핀의 수다', () => {
    expect(shopSlotCount(shop, pins(5), null)).toBe(5);
    expect(shopSlotCount(shop, pins(25), { items: ['1', '2'], nextCursor: '다음' })).toBe(25);
  });

  it('핀이 보이는 영역 밖이거나 핀 대신 시·군·구마다 센 수를 받았으면 누를 때의 수다', () => {
    const away: MapMarks = { kind: 'shops', items: [] };
    const areas: MapMarks = {
      kind: 'areas',
      level: 6,
      items: [{ sigunguCode: '41273', slotCount: 700, lat: 37.3, lng: 126.8 }],
    };
    expect([away, areas, null].map((marks) => shopSlotCount(shop, marks, null))).toEqual([3, 3, 3]);
  });
});

describe('이어 불러온 쪽 붙이기', () => {
  // 'w'로 시작하면 시간대 카드(#308), 아니면 매물 카드
  const item = (id: string): ListItem =>
    id.startsWith('w')
      ? {
          kind: 'window',
          windowId: id,
          shopId: 'shop',
          shopName: '샵',
          category: '미용실',
          firstMenuName: '커트',
          menuCount: 2,
          designerNames: [],
          startAt: 't',
          endAt: 't',
          maxDiscountRate: 30,
          minSalePrice: 7000,
          imageUrl: null,
          distanceMeters: null,
        }
      : {
          kind: 'slot',
          slotId: id,
          shopId: 'shop',
          shopName: '샵',
          category: '미용실',
          menuName: '커트',
          designerName: null,
          startAt: 't',
          listPrice: 10000,
          salePrice: 7000,
          discountRate: 30,
          imageUrl: null,
          distanceMeters: null,
          badges: [],
        };
  const list = (key: string, ids: string[]) => ({
    key,
    data: { items: ids.map(item), nextCursor: 'c1' as string | null, serverNow: 't1' },
  });
  const page = (ids: string[], nextCursor: string | null = 'c2') => ({
    items: ids.map(item),
    nextCursor,
    serverNow: 't2',
  });

  it('지금 목록 뒤에 붙이고 다음 커서·서버 시각을 새 값으로 바꾼다', () => {
    expect(appendPage(list(A, ['s1', 's2']), A, page(['s3'], null))).toEqual({
      key: A,
      data: { items: [item('s1'), item('s2'), item('s3')], nextCursor: null, serverNow: 't2' },
    });
  });

  it('목록에 같이 있는 다른 값(전체 매물 수)은 그대로 둔다', () => {
    const prev = { key: A, data: { ...list(A, ['s1']).data, total: 21 } };
    const next = appendPage(prev, A, page(['s2']));
    expect(next?.data.total).toBe(21);
  });

  it('그사이 조건이 바뀌었으면(다른 영역·필터) 붙이지 않는다', () => {
    const prev = list(B, ['s1']);
    expect(appendPage(prev, A, page(['s2']))).toBe(prev);
    expect(appendPage(null, A, page(['s2']))).toBeNull();
    // 지도가 준비되기 전(조건 없음)에 부른 것도 붙이지 않는다
    expect(appendPage(prev, null, page(['s2']))).toBe(prev);
  });

  it('이미 목록에 있는 매물은 다시 붙이지 않는다(앞 쪽을 받은 뒤 할인율·시간이 바뀐 매물)', () => {
    const next = appendPage(list(A, ['s1', 's2']), A, page(['s2', 's3', 's1']));
    expect(next?.data.items.map(listItemKey)).toEqual(['slot:s1', 'slot:s2', 'slot:s3']);
    expect(next?.data.nextCursor).toBe('c2');
  });

  it('이미 목록에 있는 시간대도 다시 붙이지 않는다(시간이 지나 가장 빠른 시작이 바뀐 시간대)', () => {
    const next = appendPage(list(A, ['s1', 'w1']), A, page(['w1', 'w2', 's2']));
    expect(next?.data.items.map(listItemKey)).toEqual([
      'slot:s1',
      'window:w1',
      'window:w2',
      'slot:s2',
    ]);
  });

  describe('목록을 다시 받기: 다른 화면에 갔다가 돌아왔을 때 (3-1 점검 23번)', () => {
    /** 매물 70개를 20개씩 주는 서버. calls는 부른 커서 순서 */
    const server = (total = 70) => {
      const calls: (string | null)[] = [];
      const load = vi.fn(async (cursor: string | null) => {
        calls.push(cursor);
        const from = Number(cursor ?? 0);
        const ids = Array.from({ length: Math.min(20, total - from) }, (_, i) => `s${from + i}`);
        return ok(page(ids, from + 20 < total ? String(from + 20) : null));
      });
      return { calls, load };
    };

    it('처음에는 첫 쪽만 받는다', async () => {
      const { calls, load } = server();
      const result = await loadPages(load, appendPage, () => 0);
      expect(result.ok && result.data.items).toHaveLength(20);
      expect(calls).toEqual([null]);
    });

    it('60개까지 보고 있었으면 60개를 모두 받은 뒤 한 번에 준다(20개로 줄었다가 늘지 않게)', async () => {
      const { calls, load } = server();
      const result = await loadPages(load, appendPage, () => 60);
      expect(result.ok && result.data.items.map(listItemKey)).toEqual(
        Array.from({ length: 60 }, (_, i) => `slot:s${i}`),
      );
      expect(result.ok && result.data.nextCursor).toBe('60');
      expect(calls).toEqual([null, '20', '40']);
    });

    it('받는 동안 목록 끝에서 더 불러왔으면 그만큼 더 받는다', async () => {
      const { load } = server();
      let loaded = 20;
      const result = await loadPages(
        (cursor) => {
          if (cursor === null) loaded = 40;
          return load(cursor);
        },
        appendPage,
        () => loaded,
      );
      expect(result.ok && result.data.items).toHaveLength(40);
    });

    it('그사이 매물이 줄었으면 있는 만큼만 받는다', async () => {
      const { load } = server(45);
      const result = await loadPages(load, appendPage, () => 60);
      expect(result.ok && result.data.items).toHaveLength(45);
      expect(result.ok && result.data.nextCursor).toBeNull();
    });

    it('한 쪽이라도 받지 못하면 실패다. 화면은 보던 목록을 그대로 둔다', async () => {
      const { load } = server();
      load.mockResolvedValueOnce(ok(page(['s0'], '20')));
      load.mockResolvedValueOnce(fail('LOAD_FAILED', '못 받음'));
      expect(await loadPages(load, appendPage, () => 60)).toEqual(fail('LOAD_FAILED', '못 받음'));
    });

    it('다음 쪽에 새 매물이 하나도 없으면 멈춘다(같은 쪽만 되풀이해서 받지 않게)', async () => {
      const load = vi.fn(async () => ok(page(['s0', 's1'], 'same')));
      const result = await loadPages(load, appendPage, () => 60);
      expect(result.ok && result.data.items).toHaveLength(2);
      expect(load).toHaveBeenCalledTimes(2);
    });
  });

  describe('검색 목록의 비슷한 결과 (C-210)', () => {
    const searchList = (key: string, ids: string[]) => {
      const { data } = list(key, ids);
      return { key, data: { ...data, total: 21, similar: [] as ListItem[] } };
    };
    const lastPage = (ids: string[], similarIds: string[]) => ({
      ...page(ids, null),
      similar: similarIds.map(item),
    });

    it('쪽을 붙이면서 비슷한 결과를 이 쪽에서 받은 것으로, 받은 순서대로 바꾼다', () => {
      const next = appendSearchPage(searchList(A, ['s1']), A, lastPage(['s2'], ['w9', 's9']));
      expect(next?.data.items.map(listItemKey)).toEqual(['slot:s1', 'slot:s2']);
      expect(next?.data.similar.map(listItemKey)).toEqual(['window:w9', 'slot:s9']);
      expect(next?.data).toMatchObject({ total: 21, nextCursor: null, serverNow: 't2' });
    });

    it('위에 이미 나온 시간대·매물은 비슷한 결과에 다시 나오지 않는다(쪽을 나눠 받는 동안 딱 맞는 서비스를 고를 수 없게 된 시간대)', () => {
      const next = appendSearchPage(
        searchList(A, ['w1', 's1']),
        A,
        lastPage(['s2'], ['w1', 'w9', 's1', 's2', 's9']),
      );
      expect(next?.data.items.map(listItemKey)).toEqual(['window:w1', 'slot:s1', 'slot:s2']);
      expect(next?.data.similar.map(listItemKey)).toEqual(['window:w9', 'slot:s9']);
    });

    it('그사이 조건이 바뀌었으면 비슷한 결과도 그대로 둔다', () => {
      const prev = searchList(B, ['s1']);
      expect(appendSearchPage(prev, A, lastPage(['s2'], ['s9']))).toBe(prev);
      expect(appendSearchPage(null, A, lastPage(['s2'], ['s9']))).toBeNull();
    });
  });
});
