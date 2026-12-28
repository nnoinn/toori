// 홈 목록·지도 조회가 보여줄 매물만, 정렬·커서대로 돌려주는지 실제 DB로 본다(J4, #19 D4·D8, #49·#50·연결 #16).
// TEST_DATABASE_URL이 있을 때만 돈다(PR 자동 검사). docs/tech-guide.md 3-4 "DB 테스트"

import { eq, sql } from 'drizzle-orm';
import { afterAll, expect, it } from 'vitest';

import { favorites, menus, slots, slotWindowMenus, slotWindows } from '@/db/schema';

import {
  createManyTestWindows,
  createTestCustomer,
  createTestReservation,
  createTestShop,
  designerNamed,
  TEST_LOCATION,
  type TestShop,
  testSlot,
} from '../../../../tests/db/fixtures';
import { closeTestDb, describeDb, type TestTx, withRollback } from '../../../../tests/db/test-db';
import { EMPTY_FILTERS, type HomeFilters } from '../filters';
import {
  MAP_CITY_GROUP_MIN_LEVEL,
  MAP_INITIAL_LEVEL,
  MAP_REGION_GROUP_MIN_LEVEL,
} from '../map-config';
import { parseSearchKeyword } from '../search';
import type { MapBounds, MapMarks } from '../types';
import { decodeCursor, SLOT_PAGE_SIZE } from './cursor';
import {
  countListItems,
  type HomeSlotQuery,
  selectFavoriteShops,
  selectFavoriteSlots,
  selectMapMarks,
  selectSimilarItems,
  selectSlotPage,
  SIMILAR_LIMIT,
} from './queries';
import { SLOT_SORTS, type SlotSort } from './sort';
import type { ListItem } from './types';

afterAll(closeTestDb);

/** 테스트 샵(안산시청 근처)을 감싸는 영역 */
const BOUNDS: MapBounds = {
  sw: { lat: TEST_LOCATION.lat - 0.01, lng: TEST_LOCATION.lng - 0.01 },
  ne: { lat: TEST_LOCATION.lat + 0.01, lng: TEST_LOCATION.lng + 0.01 },
};
/** 영역 밖(대전 근처) */
const FAR_LOCATION = { lat: 36.35, lng: 127.38 };
/** 매물(11/1)은 모두 게시 시각(10/30) 뒤, 시작 전 */
const NOW = new Date('2026-10-31T09:00:00+09:00');

function baseQuery(extra: Partial<HomeSlotQuery> = {}): HomeSlotQuery {
  return { bounds: BOUNDS, filters: EMPTY_FILTERS, customerId: null, now: NOW, ...extra };
}

async function page(
  tx: TestTx,
  extra: Partial<HomeSlotQuery> & { sort?: SlotSort; cursor?: string | null; shopId?: string } = {},
) {
  const sort = extra.sort ?? 'near';
  return selectSlotPage(tx, {
    ...baseQuery(extra),
    origin: TEST_LOCATION,
    sort,
    cursor: decodeCursor(extra.cursor ?? null, sort),
    shopId: extra.shopId ?? null,
  });
}

/** 가까이서 볼 때 지도에 찍는 핀 */
async function mapPins(tx: TestTx, extra: Partial<HomeSlotQuery> = {}) {
  const marks = await selectMapMarks(tx, { ...baseQuery(extra), level: MAP_INITIAL_LEVEL });
  if (marks.kind !== 'shops') throw new Error('핀이 아니라 시·군·구마다 센 수가 왔어요');
  return marks.items;
}

async function insertSlot(
  tx: TestTx,
  shop: TestShop,
  start: string,
  end: string,
  extra: Partial<typeof slots.$inferInsert> = {},
) {
  const [row] = await tx
    .insert(slots)
    .values(testSlot(shop, start, end, extra))
    .returning();
  return row;
}

/** 11/1 시간대 하나와 서비스들(올릴 때 값). 시간대 안 서비스는 메뉴마다 하나라 서비스마다 메뉴를 만든다 */
async function insertWindow(
  tx: TestTx,
  shop: TestShop,
  start: string,
  end: string,
  services: { menuName: string; serviceType: string; discountRate?: number; salePrice?: number }[],
) {
  const at = (hm: string) => new Date(`2026-11-01T${hm}:00+09:00`);
  const [window] = await tx
    .insert(slotWindows)
    .values({
      shopId: shop.shopId,
      startAt: at(start),
      endAt: at(end),
      publishAt: new Date('2026-10-30T13:00:00+09:00'),
      status: 'published',
      createdBy: shop.createdBy,
    })
    .returning();
  for (const [index, service] of services.entries()) {
    const [menu] = await tx
      .insert(menus)
      .values({
        shopId: shop.shopId,
        serviceType: service.serviceType,
        name: service.menuName,
        listPrice: 20000,
        durationMinutes: 60,
        sortOrder: 10 + index,
      })
      .returning();
    await tx.insert(slotWindowMenus).values({
      windowId: window.id,
      menuId: menu.id,
      serviceType: service.serviceType,
      menuName: service.menuName,
      listPrice: 20000,
      durationMinutes: 60,
      discountRate: service.discountRate ?? 10,
      salePrice: service.salePrice ?? 18000,
    });
  }
  return window;
}

// 테스트에서는 가짜 시간대가 꺼져 있어(listSlotWindows가 빈 목록) 매물만 나온다
const ids = (items: ListItem[]) =>
  items.map((item) => (item.kind === 'slot' ? item.slotId : item.windowId));

describeDb('홈 목록·지도 조회', () => {
  it('매물 목록: 고른 시·군·구 안의 매물만, 매물 수도 같은 조건(#215)', async () => {
    await withRollback(async (tx) => {
      // 테스트 샵은 기본이 안산시 단원구(41273)
      const danwon = await createTestShop(tx, { status: 'approved' });
      const sangnok = await createTestShop(tx, {
        status: 'approved',
        sigunguCode: '41271',
        sigungu: '안산시 상록구',
      });
      const shown = await insertSlot(tx, danwon, '10:00', '11:00');
      await insertSlot(tx, sangnok, '10:00', '11:00');
      await insertSlot(tx, danwon, '12:00', '13:00', { status: 'closed' });

      const query = { sigunguCode: '41273', filters: EMPTY_FILTERS, customerId: null, now: NOW };
      const result = await selectSlotPage(tx, {
        ...query,
        origin: TEST_LOCATION,
        sort: 'near',
        cursor: null,
        shopId: null,
      });
      expect(ids(result.items)).toEqual([shown.id]);
      expect(await countListItems(tx, query)).toBe(1);
    });
  });

  it('시간대 안에서 손님이 만든 매물은 목록·매물 수·지도·팔로우한 샵 매물에서 빠진다(#308, 시간대 카드로만 보인다)', async () => {
    await withRollback(async (tx) => {
      const shop = await createTestShop(tx, { status: 'approved' });
      const me = await createTestCustomer(tx);
      await tx.insert(favorites).values({ customerId: me.customerId, shopId: shop.shopId });
      const [window] = await tx
        .insert(slotWindows)
        .values({
          shopId: shop.shopId,
          startAt: new Date('2026-11-01T13:00:00+09:00'),
          endAt: new Date('2026-11-01T18:00:00+09:00'),
          publishAt: new Date('2026-10-30T13:00:00+09:00'),
          status: 'published',
          createdBy: shop.createdBy,
        })
        .returning();
      const shown = await insertSlot(tx, shop, '10:00', '11:00');
      await insertSlot(tx, shop, '14:00', '15:00', { windowId: window.id });

      expect(ids((await page(tx)).items)).toEqual([shown.id]);
      expect(await countListItems(tx, baseQuery())).toBe(1);
      expect(await mapPins(tx)).toEqual([
        expect.objectContaining({ shopId: shop.shopId, slotCount: 1 }),
      ]);
      const followed = { customerId: me.customerId, now: NOW };
      const liked = await selectFavoriteSlots(tx, {
        ...followed,
        origin: null,
        shopIds: [shop.shopId],
      });
      expect(ids(liked)).toEqual([shown.id]);
      expect(await selectFavoriteShops(tx, followed)).toEqual([
        { shopId: shop.shopId, itemCount: 1 },
      ]);
    });
  });

  it('팔로우한 샵 매물: 내가 팔로우한 샵의 보이는 매물만 빠른 시간순, 기준점이 없으면 거리 없음(#215, C-209)', async () => {
    await withRollback(async (tx) => {
      const liked = await createTestShop(tx, { status: 'approved' });
      // 팔로우한 샵이 멀리 있어도(지도 영역·시·군·구와 상관없이) 나온다
      const likedFar = await createTestShop(tx, {
        status: 'approved',
        location: FAR_LOCATION,
        sigunguCode: '30200',
      });
      const notLiked = await createTestShop(tx, { status: 'approved' });
      const me = await createTestCustomer(tx);
      const other = await createTestCustomer(tx);
      await tx.insert(favorites).values([
        { customerId: me.customerId, shopId: liked.shopId },
        { customerId: me.customerId, shopId: likedFar.shopId },
        { customerId: other.customerId, shopId: notLiked.shopId },
      ]);

      const later = await insertSlot(tx, liked, '14:00', '15:00');
      const sooner = await insertSlot(tx, likedFar, '10:00', '11:00');
      await insertSlot(tx, liked, '12:00', '13:00', { status: 'closed' });
      await insertSlot(tx, notLiked, '09:00', '10:00');

      const followed = { customerId: me.customerId, now: NOW };
      expect(await selectFavoriteShops(tx, followed)).toEqual([
        { shopId: likedFar.shopId, itemCount: 1 },
        { shopId: liked.shopId, itemCount: 1 },
      ]);

      // 팔로우하지 않은 샵 id를 같이 물어도 그 샵 매물은 주지 않는다
      const shopIds = [notLiked.shopId, liked.shopId, likedFar.shopId];
      const items = await selectFavoriteSlots(tx, { ...followed, origin: null, shopIds });
      expect(ids(items)).toEqual([sooner.id, later.id]);
      expect(items.map((item) => item.distanceMeters)).toEqual([null, null]);
      const one = await selectFavoriteSlots(tx, {
        ...followed,
        origin: null,
        shopIds: [liked.shopId],
      });
      expect(ids(one)).toEqual([later.id]);

      const near = await selectFavoriteSlots(tx, { ...followed, origin: TEST_LOCATION, shopIds });
      expect(near[1].distanceMeters).toBeLessThan(1);
      expect(near[0].distanceMeters).toBeGreaterThan(10_000);
    });
  });

  it('팔로우한 샵 매물은 50개를 넘어도 모두 나온다. 시간대는 1개로 세고, 지금 매물이 없는 샵은 순서에 없다(#1012 손-4)', async () => {
    await withRollback(async (tx) => {
      const me = await createTestCustomer(tx);
      const busy = await createTestShop(tx, { status: 'approved' });
      const busyToo = await createTestShop(tx, { status: 'approved' });
      const windowOnly = await createTestShop(tx, { status: 'approved' });
      const empty = await createTestShop(tx, { status: 'approved' });
      await tx.insert(favorites).values(
        [busy, busyToo, windowOnly, empty].map(({ shopId }) => ({
          customerId: me.customerId,
          shopId,
        })),
      );
      // 두 샵에 30분 간격으로 30개씩(한 샵은 08:00부터, 한 샵은 08:30부터)
      const hm = (index: number) =>
        `${String(8 + Math.floor(index / 2)).padStart(2, '0')}:${index % 2 ? '30' : '00'}`;
      for (const [shop, from] of [
        [busy, 0],
        [busyToo, 1],
      ] as const) {
        await tx
          .insert(slots)
          .values(
            Array.from({ length: 30 }, (_, index) =>
              testSlot(shop, hm(index + from), hm(index + from + 1)),
            ),
          );
      }
      const window = await insertWindow(tx, windowOnly, '07:00', '09:00', [
        { menuName: '볼륨 매직', serviceType: 'perm' },
      ]);
      await insertSlot(tx, empty, '07:00', '08:00', { status: 'closed' });

      const followed = { customerId: me.customerId, now: NOW };
      expect(await selectFavoriteShops(tx, followed)).toEqual([
        { shopId: windowOnly.shopId, itemCount: 1 },
        { shopId: busy.shopId, itemCount: 30 },
        { shopId: busyToo.shopId, itemCount: 30 },
      ]);
      const items = await selectFavoriteSlots(tx, {
        ...followed,
        origin: null,
        shopIds: [busy.shopId, busyToo.shopId, windowOnly.shopId],
      });
      expect(items).toHaveLength(61);
      expect(ids(items)[0]).toBe(window.id);
      const starts = items.map((item) => item.startAt);
      expect(starts).toEqual([...starts].sort());
    });
  });

  it('승인 샵의 게시중 매물만, 지도 영역 안에서만', async () => {
    await withRollback(async (tx) => {
      const shop = await createTestShop(tx, { status: 'approved' });
      const pending = await createTestShop(tx, { status: 'pending' });
      const far = await createTestShop(tx, { status: 'approved', location: FAR_LOCATION });

      const shown = await insertSlot(tx, shop, '10:00', '11:00');
      // 게시 시각 전(게시예정), 원장님 마감, 승인 대기 샵, 영역 밖 샵은 빠진다
      await insertSlot(tx, shop, '12:00', '13:00', {
        status: 'scheduled',
        publishAt: new Date('2026-11-01T00:00:00+09:00'),
      });
      await insertSlot(tx, shop, '14:00', '15:00', { status: 'closed' });
      await insertSlot(tx, pending, '10:00', '11:00');
      await insertSlot(tx, far, '10:00', '11:00');

      const result = await page(tx);
      expect(ids(result.items)).toEqual([shown.id]);
      expect(result.nextCursor).toBeNull();

      const shops = await mapPins(tx);
      expect(shops).toEqual([expect.objectContaining({ shopId: shop.shopId, slotCount: 1 })]);
      expect(shops[0].lat).toBeCloseTo(TEST_LOCATION.lat, 5);
      expect(shops[0].lng).toBeCloseTo(TEST_LOCATION.lng, 5);
    });
  });

  it('신규 고객 전용 매물은 그 샵 이력이 있는 고객에게 보이지 않는다', async () => {
    await withRollback(async (tx) => {
      const shop = await createTestShop(tx, { status: 'approved' });
      const visited = await createTestCustomer(tx);
      const fresh = await createTestCustomer(tx);
      await createTestReservation(tx, shop, visited.customerId, '08:00', '09:00', 'completed');

      const onlyNew = await insertSlot(tx, shop, '10:00', '11:00', { newCustomerOnly: true });
      const normal = await insertSlot(tx, shop, '12:00', '13:00');

      expect(ids((await page(tx, { customerId: visited.customerId })).items)).toEqual([normal.id]);
      expect(
        ids((await page(tx, { customerId: fresh.customerId, sort: 'imminent' })).items),
      ).toEqual([onlyNew.id, normal.id]);
      // 로그인 안 함(원장님 모드 포함)은 거르지 않는다(#49 3장)
      expect(ids((await page(tx, { sort: 'imminent' })).items)).toEqual([onlyNew.id, normal.id]);

      const [visitedMap] = await mapPins(tx, { customerId: visited.customerId });
      expect(visitedMap.slotCount).toBe(1);
    });
  });

  // 지도(#1012 손-3). 12/26까지는 매물이 많은 샵 300곳만 세어, 나머지 샵은 핀도 없고 묶음 수에서도 빠졌다
  const slotTotal = ({ items }: MapMarks) =>
    items.reduce((sum, { slotCount }) => sum + slotCount, 0);
  /** 단원구 샵 하나(매물 3개), 상록구 샵 둘(매물 1개, 시간대만 1개) */
  async function insertMapShops(tx: TestTx) {
    const at = (lat: number, lng: number) => ({
      status: 'approved' as const,
      location: { lat: TEST_LOCATION.lat + lat, lng: TEST_LOCATION.lng + lng },
    });
    const sangnok = { sigunguCode: '41271', sigungu: '안산시 상록구' };
    const danwonShop = await createTestShop(tx, at(0, 0));
    const sangnokShop = await createTestShop(tx, { ...at(0.002, 0.004), ...sangnok });
    const windowShop = await createTestShop(tx, { ...at(0.004, 0), ...sangnok });
    await insertSlot(tx, danwonShop, '10:00', '11:00');
    await insertSlot(tx, danwonShop, '12:00', '13:00');
    await insertSlot(tx, danwonShop, '14:00', '15:00');
    await insertSlot(tx, danwonShop, '16:00', '17:00', { status: 'closed' });
    await insertSlot(tx, sangnokShop, '10:00', '11:00');
    await insertWindow(tx, windowShop, '13:00', '18:00', [
      { menuName: '커트', serviceType: 'cut' },
    ]);
    return { danwonShop, sangnokShop, windowShop };
  }

  it('지도: 가까이서는 샵마다 핀을, 멀리서는 시·군·구마다 매물 수를 준다. 어느 쪽이든 더하면 목록의 매물 수와 같다', async () => {
    await withRollback(async (tx) => {
      const { danwonShop, sangnokShop, windowShop } = await insertMapShops(tx);
      const total = await countListItems(tx, baseQuery());
      expect(total).toBe(5);

      const near = await selectMapMarks(tx, { ...baseQuery(), level: MAP_INITIAL_LEVEL });
      expect(near.kind).toBe('shops');
      expect(near.items).toMatchObject([
        { shopId: danwonShop.shopId, slotCount: 3, sigunguCode: '41273' },
        // 매물 수가 같으면 샵 id 순이다
        ...[sangnokShop.shopId, windowShop.shopId]
          .toSorted()
          .map((shopId) => ({ shopId, slotCount: 1, sigunguCode: '41271' })),
      ]);
      expect(slotTotal(near)).toBe(total);

      for (const level of [MAP_REGION_GROUP_MIN_LEVEL, MAP_CITY_GROUP_MIN_LEVEL]) {
        const far = await selectMapMarks(tx, { ...baseQuery(), level });
        expect(far).toMatchObject({ kind: 'areas', level });
        expect(far.items).toHaveLength(2);
        expect(far.items).toEqual(
          expect.arrayContaining([
            {
              sigunguCode: '41273',
              slotCount: 3,
              lat: expect.closeTo(TEST_LOCATION.lat, 5),
              lng: expect.closeTo(TEST_LOCATION.lng, 5),
            },
            // 매물(0.002, 0.004)과 시간대(0.004, 0)의 가운데
            {
              sigunguCode: '41271',
              slotCount: 2,
              lat: expect.closeTo(TEST_LOCATION.lat + 0.003, 5),
              lng: expect.closeTo(TEST_LOCATION.lng + 0.002, 5),
            },
          ]),
        );
        expect(slotTotal(far)).toBe(total);
      }
    });
  });

  it('지도: 핀을 다 찍을 수 없을 만큼 샵이 많으면 잘라내지 않고 가까이서도 시·군·구마다 센 수를 준다(시간대만 있는 샵까지 세어)', async () => {
    await withRollback(async (tx) => {
      await insertMapShops(tx);
      const near = { ...baseQuery(), level: MAP_INITIAL_LEVEL };
      // 샵은 세 곳이다. 세 곳까지 찍을 수 있으면 핀
      expect((await selectMapMarks(tx, near, 3)).kind).toBe('shops');
      // 두 곳까지면 시간대만 있는 샵 때문에, 한 곳까지면 매물 있는 샵만으로도 넘친다
      for (const pinLimit of [2, 1]) {
        const marks = await selectMapMarks(tx, near, pinLimit);
        expect(marks).toMatchObject({ kind: 'areas', level: MAP_INITIAL_LEVEL });
        expect(marks.items).toHaveLength(2);
        expect(slotTotal(marks)).toBe(5);
      }
    });
  });

  it('지도: 전국이 보일 만큼 넓게 봐도 영역 가장자리의 샵이 빠지지 않는다', async () => {
    await withRollback(async (tx) => {
      // 지구가 둥글어서 두 모서리를 잇는 가장 짧은 선은 같은 위도 선보다 북쪽으로 휜다. 그 사이(33.01도)에 있는 샵이다
      const edge = await createTestShop(tx, {
        status: 'approved',
        location: { lat: 33.01, lng: 128 },
      });
      await insertSlot(tx, edge, '10:00', '11:00');
      const korea = baseQuery({ bounds: { sw: { lat: 33, lng: 124 }, ne: { lat: 39, lng: 132 } } });
      expect((await selectMapMarks(tx, { ...korea, level: 13 })).items).toContainEqual(
        expect.objectContaining({ sigunguCode: '41273', slotCount: 1 }),
      );
    });
  });

  it('필터: 업종·서비스 종류·가격·시간대(한국 시간)·최소 할인율', async () => {
    await withRollback(async (tx) => {
      const shop = await createTestShop(tx, { status: 'approved' });
      const nail = await createTestShop(tx, { status: 'approved', category: 'nail_lash' });

      // 오전 9시, 2만 원 30% → 14,000원
      const morning = await insertSlot(tx, shop, '09:00', '10:00');
      // 오후 2시, 4만 원 50% → 20,000원
      const afternoon = await insertSlot(tx, shop, '14:00', '15:00', {
        listPrice: 40000,
        discountRate: 50,
        salePrice: 20000,
      });
      // 저녁 7시, 8만 원 40% → 48,000원
      const evening = await insertSlot(tx, shop, '19:00', '20:00', {
        listPrice: 80000,
        discountRate: 40,
        salePrice: 48000,
      });
      const nailSlot = await insertSlot(tx, nail, '09:00', '10:00', { serviceType: 'gel_nail' });

      const filtered = (filters: Partial<HomeFilters>) =>
        page(tx, { sort: 'imminent', filters: { ...EMPTY_FILTERS, ...filters } }).then((result) =>
          ids(result.items).sort(),
        );

      expect(await filtered({ category: 'nail_lash' })).toEqual([nailSlot.id]);
      expect(await filtered({ category: 'hair', services: ['cut'] })).toEqual(
        [morning.id, afternoon.id, evening.id].sort(),
      );
      expect(await filtered({ minDiscount: 40 })).toEqual([afternoon.id, evening.id].sort());
      // 가격은 적은 값도 포함한다(12/19 회의). 할인가는 오전 14,000 · 오후 20,000 · 저녁 48,000 · 네일 14,000원
      expect(await filtered({ price: { min: 20000, max: 48000 } })).toEqual(
        [afternoon.id, evening.id].sort(),
      );
      expect(await filtered({ price: { min: 20001, max: 47999 } })).toEqual([]);
      expect(await filtered({ price: { min: null, max: 14000 } })).toEqual(
        [morning.id, nailSlot.id].sort(),
      );
      expect(await filtered({ price: { min: 48000, max: null } })).toEqual([evening.id]);
      expect(await filtered({ price: { min: 20000, max: null }, times: ['afternoon'] })).toEqual([
        afternoon.id,
      ]);
      expect(await filtered({ times: ['morning'], category: 'hair' })).toEqual([morning.id]);
    });
  });

  it('검색(C-210): 고른 동네 안에서 샵 이름·메뉴 이름·서비스 종류 이름으로 찾고, 단어는 모두 맞아야 하며 매물 수도 같은 조건', async () => {
    await withRollback(async (tx) => {
      const handae = await createTestShop(tx, { status: 'approved', name: '테스트 한대앞 헤어' });
      const other = await createTestShop(tx, { status: 'approved', name: '테스트 다른 샵' });
      const sangnok = await createTestShop(tx, {
        status: 'approved',
        name: '테스트 한대앞 상록',
        sigunguCode: '41271',
        sigungu: '안산시 상록구',
      });
      const pending = await createTestShop(tx, { status: 'pending', name: '테스트 한대앞 대기' });

      // 메뉴 이름 '커트'(testSlot 기본), 서비스 종류 커트
      const cut = await insertSlot(tx, handae, '10:00', '11:00');
      const magic = await insertSlot(tx, other, '12:00', '13:00', {
        serviceType: 'perm',
        menuName: '볼륨 매직',
      });
      const percent = await insertSlot(tx, other, '14:00', '15:00', { menuName: '50% 특가 커트' });
      // 마감 매물, 다른 동네 샵, 승인 대기 샵은 이름이 맞아도 빠진다
      await insertSlot(tx, handae, '16:00', '17:00', {
        status: 'closed',
        serviceType: 'perm',
        menuName: '볼륨 매직',
      });
      await insertSlot(tx, sangnok, '10:00', '11:00');
      await insertSlot(tx, pending, '10:00', '11:00');

      const search = async (text: string) => {
        const query = {
          sigunguCode: '41273',
          filters: EMPTY_FILTERS,
          keyword: parseSearchKeyword(text),
          customerId: null,
          now: NOW,
        };
        const result = await selectSlotPage(tx, {
          ...query,
          origin: TEST_LOCATION,
          sort: 'imminent',
          cursor: null,
          shopId: null,
        });
        return { ids: ids(result.items), total: await countListItems(tx, query) };
      };

      // 샵 이름
      expect(await search('한대앞')).toEqual({ ids: [cut.id], total: 1 });
      // 메뉴 이름
      expect(await search('매직')).toEqual({ ids: [magic.id], total: 1 });
      // 서비스 종류 이름(메뉴 이름에 '펌'이 없어도)
      expect(await search('펌')).toEqual({ ids: [magic.id], total: 1 });
      // 단어는 모두 맞아야 한다(샵 이름 + 서비스 종류)
      expect((await search('다른 펌')).ids).toEqual([magic.id]);
      expect((await search('한대앞 펌')).ids).toEqual([]);
      // 메뉴 이름과 서비스 종류 '커트'
      expect((await search('커트')).ids).toEqual([cut.id, percent.id]);
      // % _ 는 글자 그대로 찾는다(모든 매물에 맞지 않는다)
      expect((await search('%')).ids).toEqual([percent.id]);
      expect((await search('_')).ids).toEqual([]);
      // 검색어가 없으면 거르지 않는다
      expect((await search('  ')).total).toBe(3);
    });
  });

  it('검색(C-210): 신규 고객 전용은 검색에서도 그 샵 이력이 있는 고객에게 빠지고, 필터와 같이 쓴다', async () => {
    await withRollback(async (tx) => {
      const shop = await createTestShop(tx, { status: 'approved', name: '테스트 한대앞 헤어' });
      const visited = await createTestCustomer(tx);
      await createTestReservation(tx, shop, visited.customerId, '08:00', '09:00', 'completed');
      const onlyNew = await insertSlot(tx, shop, '10:00', '11:00', { newCustomerOnly: true });
      const normal = await insertSlot(tx, shop, '12:00', '13:00', {
        listPrice: 40000,
        discountRate: 50,
        salePrice: 20000,
      });

      const keyword = parseSearchKeyword('한대앞');
      const found = (extra: Partial<HomeSlotQuery>) =>
        page(tx, { sort: 'imminent', keyword, ...extra }).then((result) => ids(result.items));

      expect(await found({ customerId: visited.customerId })).toEqual([normal.id]);
      expect(await found({})).toEqual([onlyNew.id, normal.id]);
      expect(await found({ filters: { ...EMPTY_FILTERS, minDiscount: 50 } })).toEqual([normal.id]);
    });
  });

  it('검색(C-210): 디자이너 이름(S-110)으로도 찾고 다른 곳과 섞어 쓸 수 있으며, 이름이 빈 매물은 디자이너 이름으로는 맞지 않는다', async () => {
    await withRollback(async (tx) => {
      const shop = await createTestShop(tx, { status: 'approved', name: '테스트 한대앞 헤어' });
      // 메뉴 이름 '커트'(testSlot 기본), 서비스 종류 커트
      const jisuCut = await insertSlot(
        tx,
        shop,
        '10:00',
        '11:00',
        await designerNamed(tx, shop.shopId, '지수'),
      );
      const minjiPerm = await insertSlot(tx, shop, '12:00', '13:00', {
        ...(await designerNamed(tx, shop.shopId, '민지')),
        serviceType: 'perm',
        menuName: '볼륨 매직',
      });
      const unnamed = await insertSlot(tx, shop, '14:00', '15:00');

      const search = async (text: string) => {
        const query = {
          sigunguCode: '41273',
          filters: EMPTY_FILTERS,
          keyword: parseSearchKeyword(text),
          customerId: null,
          now: NOW,
        };
        const result = await selectSlotPage(tx, {
          ...query,
          origin: TEST_LOCATION,
          sort: 'imminent',
          cursor: null,
          shopId: null,
        });
        return { ids: ids(result.items), total: await countListItems(tx, query) };
      };

      // 디자이너 이름만으로 찾으면 그 디자이너 매물만(이름이 빈 매물은 맞지 않는다)
      expect(await search('지수')).toEqual({ ids: [jisuCut.id], total: 1 });
      // 디자이너 이름 + 서비스 종류, 디자이너 이름 + 샵 이름
      expect((await search('민지 펌')).ids).toEqual([minjiPerm.id]);
      expect((await search('한대앞 민지')).ids).toEqual([minjiPerm.id]);
      // 단어는 모두 맞아야 한다(지수 매물은 펌이 아니다)
      expect((await search('지수 펌')).ids).toEqual([]);
      // 이름이 빈 매물도 샵 이름으로는 찾는다
      expect((await search('한대앞')).ids).toEqual([jisuCut.id, minjiPerm.id, unnamed.id]);
    });
  });

  it('검색(C-210): 띄어쓰기와 대소문자를 가리지 않는다. 샵·메뉴·디자이너·서비스 종류 이름과 시간대 모두 같은 규칙이다(12/19 회의)', async () => {
    await withRollback(async (tx) => {
      const spaced = await createTestShop(tx, { status: 'approved', name: '테스트 Toori 헤어' });
      const other = await createTestShop(tx, { status: 'approved', name: '테스트 다른 네일' });
      // 빈칸은 보통 빈칸뿐 아니라 붙여 넣기에서 섞이는 줄바꿈 없는 빈칸(U+00A0)·전각 빈칸(U+3000)도 지우고 본다
      const cut = await insertSlot(tx, spaced, '10:00', '11:00', {
        ...(await designerNamed(tx, spaced.shopId, '김 지수')),
        menuName: '여성\u00a0커트\u3000A',
      });
      const lash = await insertSlot(tx, other, '12:00', '13:00', {
        serviceType: 'lash_perm',
        menuName: '컬 올리기',
      });
      const [window] = await tx
        .insert(slotWindows)
        .values({
          shopId: spaced.shopId,
          startAt: new Date('2026-11-01T13:00:00+09:00'),
          endAt: new Date('2026-11-01T18:00:00+09:00'),
          publishAt: new Date('2026-10-30T13:00:00+09:00'),
          status: 'published',
          createdBy: spaced.createdBy,
        })
        .returning();
      await tx.insert(slotWindowMenus).values({
        windowId: window.id,
        menuId: spaced.menuId,
        serviceType: 'cut',
        menuName: '남성 커트',
        listPrice: 20000,
        durationMinutes: 60,
        discountRate: 10,
        salePrice: 18000,
      });

      const search = async (text: string) =>
        ids((await page(tx, { sort: 'imminent', keyword: parseSearchKeyword(text) })).items);

      // 샵 이름 '테스트 Toori 헤어': 붙여 쓰고 대소문자를 바꿔도 매물과 시간대가 같이 나온다
      expect(await search('toori헤어')).toEqual([cut.id, window.id]);
      expect(await search('테스트TOORI')).toEqual([cut.id, window.id]);
      // 메뉴 이름
      expect(await search('여성커트a')).toEqual([cut.id]);
      expect(await search('남성커트')).toEqual([window.id]);
      // 디자이너 이름 '김 지수', 서비스 종류 이름 '속눈썹 펌'
      expect(await search('김지수')).toEqual([cut.id]);
      expect(await search('속눈썹펌')).toEqual([lash.id]);
      // 여러 칸을 이어 붙여 찾지는 않는다(샵 이름 끝 '헤어' + 메뉴 이름 앞 '여성')
      expect(await search('헤어여성')).toEqual([]);
    });
  });

  it('검색(C-210): 시간대 카드도 서비스 이름·종류로 찾고, 카드 요약은 검색어에 맞는 서비스로만 만든다(#628)', async () => {
    await withRollback(async (tx) => {
      const shop = await createTestShop(tx, { status: 'approved', name: '테스트 시간대 헤어' });
      // createTestShop이 만든 커트(순서 0) 다음에 펌 메뉴를 더한다
      const [perm] = await tx
        .insert(menus)
        .values({
          shopId: shop.shopId,
          serviceType: 'perm',
          name: '볼륨 매직',
          listPrice: 80000,
          durationMinutes: 120,
          sortOrder: 1,
        })
        .returning();
      const [window] = await tx
        .insert(slotWindows)
        .values({
          shopId: shop.shopId,
          startAt: new Date('2026-11-01T13:00:00+09:00'),
          endAt: new Date('2026-11-01T18:00:00+09:00'),
          publishAt: new Date('2026-10-30T13:00:00+09:00'),
          status: 'published',
          createdBy: shop.createdBy,
        })
        .returning();
      await tx.insert(slotWindowMenus).values([
        {
          windowId: window.id,
          menuId: shop.menuId,
          serviceType: 'cut',
          menuName: '커트',
          listPrice: 20000,
          durationMinutes: 60,
          discountRate: 10,
          salePrice: 18000,
        },
        {
          windowId: window.id,
          menuId: perm.id,
          serviceType: 'perm',
          menuName: '볼륨 매직',
          listPrice: 80000,
          durationMinutes: 120,
          discountRate: 30,
          salePrice: 56000,
        },
      ]);

      const search = async (text: string) => {
        const query = {
          sigunguCode: '41273',
          filters: EMPTY_FILTERS,
          keyword: parseSearchKeyword(text),
          customerId: null,
          now: NOW,
        };
        const result = await selectSlotPage(tx, {
          ...query,
          origin: TEST_LOCATION,
          sort: 'imminent',
          cursor: null,
          shopId: null,
        });
        return { items: result.items, total: await countListItems(tx, query) };
      };

      // 샵 이름이 맞으면 서비스 모두로 카드를 만든다
      expect(await search('시간대')).toMatchObject({
        items: [{ kind: 'window', windowId: window.id, menuCount: 2, firstMenuName: '커트' }],
        total: 1,
      });
      // 서비스 이름·서비스 종류로 찾으면 맞는 서비스로만 요약한다
      expect(await search('매직')).toMatchObject({
        items: [
          { windowId: window.id, menuCount: 1, firstMenuName: '볼륨 매직', maxDiscountRate: 30 },
        ],
        total: 1,
      });
      expect(await search('펌')).toMatchObject({
        items: [{ windowId: window.id, menuCount: 1, firstMenuName: '볼륨 매직' }],
        total: 1,
      });
      expect(await search('시간대 커트')).toMatchObject({
        items: [{ windowId: window.id, menuCount: 1, firstMenuName: '커트', minSalePrice: 18000 }],
        total: 1,
      });
      // 맞는 서비스가 없으면 빠진다
      expect(await search('다른샵')).toEqual({ items: [], total: 0 });
      expect(await search('커트 매직')).toEqual({ items: [], total: 0 });
    });
  });

  it('검색(C-210, 12/22 nnoinn): 낱말마다 공통 사전으로 넓혀 찾는다. 메뉴 이름은 바꾼 말로도, 종류를 뜻하는 말은 그 종류로 찾고, 샵 이름은 적은 말로만 찾는다', async () => {
    await withRollback(async (tx) => {
      const pama = await createTestShop(tx, { status: 'approved', name: '테스트 파마 하우스' });
      const other = await createTestShop(tx, { status: 'approved', name: '테스트 다른 샵' });
      const manCut = await insertSlot(tx, pama, '10:00', '11:00', { menuName: '남성 커트' });
      const color = await insertSlot(tx, pama, '11:00', '12:00', {
        serviceType: 'color',
        menuName: '전체 염색',
      });
      const magic = await insertSlot(tx, other, '12:00', '13:00', {
        serviceType: 'perm',
        menuName: '볼륨 매직',
      });
      const root = await insertSlot(tx, other, '13:00', '14:00', {
        serviceType: 'color',
        menuName: '뿌리 염색',
      });

      const search = async (text: string) => {
        const query = {
          sigunguCode: '41273',
          filters: EMPTY_FILTERS,
          keyword: parseSearchKeyword(text),
          customerId: null,
          now: NOW,
        };
        const result = await selectSlotPage(tx, {
          ...query,
          origin: TEST_LOCATION,
          sort: 'imminent',
          cursor: null,
          shopId: null,
        });
        return { ids: ids(result.items), total: await countListItems(tx, query) };
      };

      // 메뉴 이름은 바꾼 말로도 찾는다(남자 → 남성, 컷 → 커트). 매물 수도 같은 조건이다
      expect(await search('남자컷')).toEqual({ ids: [manCut.id], total: 1 });
      expect((await search('볼륨매직')).ids).toEqual([magic.id]);
      // 뿌염 = 뿌리 염색
      expect((await search('뿌염')).ids).toEqual([root.id]);
      // 종류를 뜻하는 말이면 그 종류의 매물이 모두 딱 맞는다(컬러 → 염색)
      expect((await search('컬러')).ids).toEqual([color.id, root.id]);
      // 샵 이름은 적은 말로만 찾는다: '파마'는 그 샵의 매물과 펌 매물, 같은 뜻의 '펌'은 펌 매물만
      expect((await search('파마')).ids).toEqual([manCut.id, color.id, magic.id]);
      expect((await search('펌')).ids).toEqual([magic.id]);
    });
  });

  it('비슷한 결과(C-210, 12/22 nnoinn): 그 말이 들어가는 종류의 다른 매물을 고른 정렬·필터로 주고, 딱 맞는 매물과 딱 맞는 결과에 나온 시간대는 빼며 20개까지만 준다', async () => {
    await withRollback(async (tx) => {
      const shop = await createTestShop(tx, { status: 'approved', name: '테스트 비슷 헤어' });
      const sangnok = await createTestShop(tx, {
        status: 'approved',
        sigunguCode: '41271',
        sigungu: '안산시 상록구',
      });
      const root = await insertSlot(tx, shop, '09:00', '10:00', {
        serviceType: 'color',
        menuName: '뿌염',
      });
      const full = await insertSlot(tx, shop, '10:00', '11:00', {
        serviceType: 'color',
        menuName: '전체 염색',
        listPrice: 50000,
        discountRate: 40,
        salePrice: 30000,
      });
      const tone = await insertSlot(tx, shop, '11:00', '12:00', {
        serviceType: 'color',
        menuName: '톤다운',
      });
      // 다른 종류, 다른 동네는 비슷한 결과에도 없다
      await insertSlot(tx, shop, '12:00', '13:00', { menuName: '여성 커트' });
      await insertSlot(tx, sangnok, '10:00', '11:00', {
        serviceType: 'color',
        menuName: '전체 염색',
      });
      // 딱 맞는 서비스(뿌리 염색)가 있는 시간대는 딱 맞는 결과에만, 염색만 있는 시간대는 비슷한 결과에 나온다.
      // 디자이너가 없는 시간대는 같은 샵의 다른 시간대와 시간이 겹칠 수 없어서(0039) 시간을 나눈다
      const both = await insertWindow(tx, shop, '13:00', '15:00', [
        { menuName: '뿌리 염색', serviceType: 'color' },
        { menuName: '하이라이트', serviceType: 'color' },
      ]);
      const ash = await insertWindow(tx, shop, '16:00', '18:00', [
        { menuName: '애쉬 염색', serviceType: 'color', salePrice: 9000 },
      ]);

      const area = {
        sigunguCode: '41273',
        filters: EMPTY_FILTERS,
        keyword: parseSearchKeyword('뿌염')!,
        customerId: null,
        now: NOW,
      };
      const exact = await selectSlotPage(tx, {
        ...area,
        origin: TEST_LOCATION,
        sort: 'imminent',
        cursor: null,
        shopId: null,
      });
      expect(ids(exact.items)).toEqual([root.id, both.id]);

      const similar = (sort: SlotSort, filters: HomeFilters = EMPTY_FILTERS) =>
        selectSimilarItems(tx, {
          ...area,
          filters,
          origin: TEST_LOCATION,
          sort,
          exactEmpty: false,
        }).then(ids);
      // 이름에 뿌염이 없는 염색 매물과 시간대(빠른 시간순)
      expect(await similar('imminent')).toEqual([full.id, tone.id, ash.id]);
      // 고른 정렬 순서다(낮은 가격순: 애쉬 9,000 · 톤다운 14,000 · 전체 염색 30,000원)
      expect(await similar('cheapest')).toEqual([ash.id, tone.id, full.id]);
      // 필터도 같이 쓴다(40% 이상)
      expect(await similar('imminent', { ...EMPTY_FILTERS, minDiscount: 40 })).toEqual([full.id]);
      // 딱 맞는 매물 수에는 세지 않는다
      expect(await countListItems(tx, area)).toBe(2);

      // 20개까지만 준다
      const many = await createTestShop(tx, { status: 'approved', name: '테스트 많은 헤어' });
      for (let index = 0; index < SIMILAR_LIMIT; index += 1) {
        const start = 9 * 60 + index * 30;
        const hm = (minutes: number) =>
          `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
        await insertSlot(tx, many, hm(start), hm(start + 60), {
          serviceType: 'color',
          menuName: `염색 ${index + 1}`,
        });
      }
      expect(await similar('imminent')).toHaveLength(SIMILAR_LIMIT);
    });
  });

  it('비슷한 결과(C-210, 12/22 nnoinn): 딱 맞는 매물도 그 말이 들어가는 종류의 매물도 없으면, 낱말 하나라도 딱 맞는 매물을 맞는 낱말이 많은 순으로(같으면 고른 정렬 순서) 준다', async () => {
    await withRollback(async (tx) => {
      const handae = await createTestShop(tx, { status: 'approved', name: '테스트 한대앞 헤어' });
      const center = await createTestShop(tx, { status: 'approved', name: '테스트 중앙 헤어' });
      const handaeCut = await insertSlot(tx, handae, '10:00', '11:00', { menuName: '여성 커트' });
      const manMagic = await insertSlot(tx, center, '11:00', '12:00', {
        serviceType: 'perm',
        menuName: '남성 매직',
      });
      const magic = await insertSlot(tx, center, '12:00', '13:00', {
        serviceType: 'perm',
        menuName: '볼륨 매직',
      });
      // 펌은 '매직'이 들어가는 종류일 뿐이라 낱말이 맞은 것으로 세지 않는다
      await insertSlot(tx, center, '13:00', '14:00', {
        serviceType: 'perm',
        menuName: '디지털 펌',
      });
      // 시간대는 가장 많이 맞는 서비스로 센다(남성 매직: 매직·남자 2개)
      const window = await insertWindow(tx, center, '14:00', '18:00', [
        { menuName: '남성 매직', serviceType: 'perm' },
        { menuName: '여성 커트', serviceType: 'cut' },
      ]);

      const area = {
        sigunguCode: '41273',
        filters: EMPTY_FILTERS,
        keyword: parseSearchKeyword('한대앞 매직 남자')!,
        customerId: null,
        now: NOW,
      };
      const exact = await selectSlotPage(tx, {
        ...area,
        origin: TEST_LOCATION,
        sort: 'imminent',
        cursor: null,
        shopId: null,
      });
      expect(exact.items).toEqual([]);

      const similar = (exactEmpty: boolean) =>
        selectSimilarItems(tx, {
          ...area,
          origin: TEST_LOCATION,
          sort: 'imminent',
          exactEmpty,
        }).then(ids);
      // 2개 맞은 것(남성 매직 매물·시간대) → 1개 맞은 것(한대앞 샵의 커트, 볼륨 매직). 같은 수 안에서는 빠른 시간순
      expect(await similar(true)).toEqual([manMagic.id, window.id, handaeCut.id, magic.id]);
      // 앞에서 딱 맞는 매물을 보여 줬으면 낱말 하나만 맞는 매물은 찾지 않는다
      expect(await similar(false)).toEqual([]);
    });
  });

  it('비슷한 결과(C-210, 12/22 nnoinn): 신규 고객 전용은 비슷한 결과에서도 그 샵 이력이 있는 고객에게 빠진다(종류로 찾을 때, 낱말 하나라도 맞는 매물을 찾을 때 모두)', async () => {
    await withRollback(async (tx) => {
      const shop = await createTestShop(tx, { status: 'approved', name: '테스트 비슷 헤어' });
      const visited = await createTestCustomer(tx);
      await createTestReservation(tx, shop, visited.customerId, '08:00', '09:00', 'completed');
      const onlyNew = await insertSlot(tx, shop, '10:00', '11:00', {
        serviceType: 'color',
        menuName: '전체 염색',
        newCustomerOnly: true,
      });
      const normal = await insertSlot(tx, shop, '11:00', '12:00', {
        serviceType: 'color',
        menuName: '톤다운',
      });

      const similar = (text: string, customerId: string | null) =>
        selectSimilarItems(tx, {
          sigunguCode: '41273',
          filters: EMPTY_FILTERS,
          keyword: parseSearchKeyword(text)!,
          customerId,
          now: NOW,
          origin: TEST_LOCATION,
          sort: 'imminent',
          exactEmpty: true,
        }).then(ids);
      // 뿌염 → 염색 종류
      expect(await similar('뿌염', visited.customerId)).toEqual([normal.id]);
      expect(await similar('뿌염', null)).toEqual([onlyNew.id, normal.id]);
      // 샵 이름 한 낱말만 맞는다
      expect(await similar('비슷 없는말', visited.customerId)).toEqual([normal.id]);
      expect(await similar('비슷 없는말', null)).toEqual([onlyNew.id, normal.id]);
    });
  });

  it('디자이너 이름(S-110): 목록·팔로우한 샵 매물 카드에 매물에 옮겨 적은 디자이너 이름이 같이 오고, 비어 있으면 null', async () => {
    await withRollback(async (tx) => {
      const shop = await createTestShop(tx, { status: 'approved' });
      const me = await createTestCustomer(tx);
      await tx.insert(favorites).values({ customerId: me.customerId, shopId: shop.shopId });
      const named = await insertSlot(
        tx,
        shop,
        '10:00',
        '11:00',
        await designerNamed(tx, shop.shopId, '지수'),
      );
      const unnamed = await insertSlot(tx, shop, '12:00', '13:00');

      const designers = (items: ListItem[]) =>
        items.map((item) => (item.kind === 'slot' ? [item.slotId, item.designerName] : null));
      const expected = [
        [named.id, '지수'],
        [unnamed.id, null],
      ];
      expect(designers((await page(tx, { sort: 'imminent' })).items)).toEqual(expected);
      expect(
        designers(
          await selectFavoriteSlots(tx, {
            customerId: me.customerId,
            now: NOW,
            origin: null,
            shopIds: [shop.shopId],
          }),
        ),
      ).toEqual(expected);
    });
  });

  it('디자이너 이름(S-110): 시간대 카드에 센 서비스의 디자이너 이름이 오고, 디자이너 이름으로 찾으면 그 디자이너 서비스로만 요약한다', async () => {
    await withRollback(async (tx) => {
      const shop = await createTestShop(tx, { status: 'approved', name: '테스트 시간대 헤어' });
      // createTestShop이 만든 커트(순서 0) 다음에 펌·염색 메뉴를 더한다
      const [perm, color] = await tx
        .insert(menus)
        .values([
          {
            shopId: shop.shopId,
            serviceType: 'perm',
            name: '볼륨 매직',
            listPrice: 80000,
            durationMinutes: 120,
            sortOrder: 1,
          },
          {
            shopId: shop.shopId,
            serviceType: 'color',
            name: '전체 염색',
            listPrice: 60000,
            durationMinutes: 120,
            sortOrder: 2,
          },
        ])
        .returning();
      const [window] = await tx
        .insert(slotWindows)
        .values({
          shopId: shop.shopId,
          startAt: new Date('2026-11-01T13:00:00+09:00'),
          endAt: new Date('2026-11-01T18:00:00+09:00'),
          publishAt: new Date('2026-10-30T13:00:00+09:00'),
          status: 'published',
          createdBy: shop.createdBy,
        })
        .returning();
      // 지수 커트, 민지 볼륨 매직, 이름 없는 전체 염색
      await tx.insert(slotWindowMenus).values([
        {
          windowId: window.id,
          menuId: shop.menuId,
          serviceType: 'cut',
          menuName: '커트',
          listPrice: 20000,
          durationMinutes: 60,
          discountRate: 10,
          salePrice: 18000,
          ...(await designerNamed(tx, shop.shopId, '지수')),
        },
        {
          windowId: window.id,
          menuId: perm.id,
          serviceType: 'perm',
          menuName: '볼륨 매직',
          listPrice: 80000,
          durationMinutes: 120,
          discountRate: 30,
          salePrice: 56000,
          ...(await designerNamed(tx, shop.shopId, '민지')),
        },
        {
          windowId: window.id,
          menuId: color.id,
          serviceType: 'color',
          menuName: '전체 염색',
          listPrice: 60000,
          durationMinutes: 120,
          discountRate: 20,
          salePrice: 48000,
        },
      ]);

      const search = async (text: string) => {
        const query = {
          sigunguCode: '41273',
          filters: EMPTY_FILTERS,
          keyword: parseSearchKeyword(text),
          customerId: null,
          now: NOW,
        };
        const result = await selectSlotPage(tx, {
          ...query,
          origin: TEST_LOCATION,
          sort: 'imminent',
          cursor: null,
          shopId: null,
        });
        return { items: result.items, total: await countListItems(tx, query) };
      };

      // 검색어가 없으면 세 서비스 모두 세고, 이름 없는 염색은 디자이너에서 뺀다
      expect(await search('')).toMatchObject({
        items: [
          { kind: 'window', windowId: window.id, menuCount: 3, designerNames: ['지수', '민지'] },
        ],
        total: 1,
      });
      // 디자이너 이름으로 찾으면 그 디자이너의 서비스로만 요약한다
      expect(await search('민지')).toMatchObject({
        items: [
          {
            windowId: window.id,
            menuCount: 1,
            firstMenuName: '볼륨 매직',
            designerNames: ['민지'],
            maxDiscountRate: 30,
          },
        ],
        total: 1,
      });
      // 단어는 모두 맞아야 한다(지수는 펌을 하지 않는다)
      expect(await search('지수 펌')).toEqual({ items: [], total: 0 });
    });
  });

  it('같은 시간 매물(S-110): 같은 묶음의 다른 매물을 다른 손님이 결제 중이면 결제 중 배지, 결제 중인 손님 본인과 다른 디자이너 매물은 아니다', async () => {
    await withRollback(async (tx) => {
      const shop = await createTestShop(tx, { status: 'approved' });
      const holder = await createTestCustomer(tx);
      const viewer = await createTestCustomer(tx);
      // 지수 10:00~11:00을 holder가 결제 중. 같은 지수 10:30, 다른 디자이너 민지 9:30, 이름 없는 9:00은 시간이 겹친다
      const held = await insertSlot(tx, shop, '10:00', '11:00', {
        ...(await designerNamed(tx, shop.shopId, '지수')),
        holdCustomerId: holder.customerId,
        holdExpiresAt: new Date(NOW.getTime() + 5 * 60_000),
      });
      const sameDesigner = await insertSlot(
        tx,
        shop,
        '10:30',
        '11:30',
        await designerNamed(tx, shop.shopId, '지수'),
      );
      const otherDesigner = await insertSlot(
        tx,
        shop,
        '09:30',
        '10:30',
        await designerNamed(tx, shop.shopId, '민지'),
      );
      const unnamed = await insertSlot(tx, shop, '09:00', '10:30');

      const badgesFor = async (customerId: string) => {
        const items = (await page(tx, { sort: 'imminent', customerId })).items;
        return Object.fromEntries(
          items.flatMap((item) => (item.kind === 'slot' ? [[item.slotId, item.badges]] : [])),
        );
      };
      expect(await badgesFor(viewer.customerId)).toEqual({
        [held.id]: ['onHold'],
        [sameDesigner.id]: ['onHold'],
        [otherDesigner.id]: [],
        [unnamed.id]: ['onHold'],
      });
      // 결제 중인 손님 본인에게는 자기 홀딩 때문에 결제 중으로 보이지 않는다
      expect(await badgesFor(holder.customerId)).toEqual({
        [held.id]: [],
        [sameDesigner.id]: [],
        [otherDesigner.id]: [],
        [unnamed.id]: [],
      });
    });
  });

  it('정렬: 할인율순은 높은 순, 빠른 시간순은 빠른 순, 거리순은 가까운 순', async () => {
    await withRollback(async (tx) => {
      const near = await createTestShop(tx, { status: 'approved' });
      const farther = await createTestShop(tx, {
        status: 'approved',
        location: { lat: TEST_LOCATION.lat + 0.005, lng: TEST_LOCATION.lng },
      });
      const a = await insertSlot(tx, farther, '09:00', '10:00', {
        discountRate: 50,
        salePrice: 10000,
      });
      const b = await insertSlot(tx, near, '11:00', '12:00', {
        discountRate: 10,
        salePrice: 18000,
      });

      expect(ids((await page(tx, { sort: 'discount' })).items)).toEqual([a.id, b.id]);
      expect(ids((await page(tx, { sort: 'imminent' })).items)).toEqual([a.id, b.id]);
      const byDistance = (await page(tx, { sort: 'near' })).items;
      expect(ids(byDistance)).toEqual([b.id, a.id]);
      expect(byDistance[0].distanceMeters).toBeLessThan(1);
      expect(byDistance[1].distanceMeters).toBeGreaterThan(500);
    });
  });

  it('정렬(12/19 회의): 최신순은 최근에 게시된 순, 낮은 가격순은 할인가가 싼 순, 값이 같으면 시작이 빠른 순. 시간대는 게시 시각과 가장 싼 서비스로 섞인다', async () => {
    await withRollback(async (tx) => {
      const shop = await createTestShop(tx, { status: 'approved' });
      const published = (hm: string) => new Date(`2026-10-30T${hm}:00+09:00`);
      // 9시에 게시, 10,000원
      const half = await insertSlot(tx, shop, '09:00', '10:00', {
        publishAt: published('09:00'),
        discountRate: 50,
        salePrice: 10000,
      });
      // 12시에 한 번에 올린 두 매물(게시 시각과 할인가 14,000원이 같다). 늦게 시작하는 것을 먼저 넣는다
      const at15 = await insertSlot(tx, shop, '15:00', '16:00', { publishAt: published('12:00') });
      const at11 = await insertSlot(tx, shop, '11:00', '12:00', { publishAt: published('12:00') });
      // 시간대: 11시에 게시, 가장 싼 서비스 12,000원(다른 서비스 30,000원)
      const [perm] = await tx
        .insert(menus)
        .values({
          shopId: shop.shopId,
          serviceType: 'perm',
          name: '볼륨 매직',
          listPrice: 60000,
          durationMinutes: 60,
          sortOrder: 1,
        })
        .returning();
      const [window] = await tx
        .insert(slotWindows)
        .values({
          shopId: shop.shopId,
          startAt: new Date('2026-11-01T17:00:00+09:00'),
          endAt: new Date('2026-11-01T20:00:00+09:00'),
          publishAt: published('11:00'),
          status: 'published',
          createdBy: shop.createdBy,
        })
        .returning();
      const windowMenu = { windowId: window.id, durationMinutes: 60 };
      await tx.insert(slotWindowMenus).values([
        {
          ...windowMenu,
          menuId: perm.id,
          serviceType: 'perm',
          menuName: '볼륨 매직',
          listPrice: 60000,
          discountRate: 50,
          salePrice: 30000,
        },
        {
          ...windowMenu,
          menuId: shop.menuId,
          serviceType: 'cut',
          menuName: '커트',
          listPrice: 20000,
          discountRate: 40,
          salePrice: 12000,
        },
      ]);

      expect(ids((await page(tx, { sort: 'newest' })).items)).toEqual([
        at11.id,
        at15.id,
        window.id,
        half.id,
      ]);
      expect(ids((await page(tx, { sort: 'cheapest' })).items)).toEqual([
        half.id,
        window.id,
        at11.id,
        at15.id,
      ]);
    });
  });

  it('빠른 시간순: 시간을 고르면 시간대는 고른 시간 안의 첫 시작으로 줄을 선다. 오전부터 열렸어도 맨 앞에 오지 않는다(WINDOW-15, #1023 서-21)', async () => {
    await withRollback(async (tx) => {
      const shop = await createTestShop(tx, { status: 'approved' });
      const other = await createTestShop(tx, { status: 'approved' });
      const window = await insertWindow(tx, shop, '09:00', '18:00', [
        { menuName: '커트', serviceType: 'cut' },
      ]);
      // 12~14시가 예약돼서 오후의 첫 시작은 14시다
      await insertSlot(tx, shop, '12:00', '14:00', { windowId: window.id, status: 'reserved' });
      const at13 = await insertSlot(tx, other, '13:00', '14:00');
      const at15 = await insertSlot(tx, other, '15:00', '16:00');
      const sorted = async (times: HomeFilters['times']) =>
        ids((await page(tx, { sort: 'imminent', filters: { ...EMPTY_FILTERS, times } })).items);
      expect(await sorted([])).toEqual([window.id, at13.id, at15.id]);
      expect(await sorted(['afternoon'])).toEqual([at13.id, window.id, at15.id]);
    });
  });

  it('최신순: 게시 시각이 천분의 1초보다 잘게 다른 매물도 다음 쪽에서 빠지거나 겹치지 않는다', async () => {
    await withRollback(async (tx) => {
      const shop = await createTestShop(tx, { status: 'approved' });
      const all: string[] = [];
      for (let i = 0; i < SLOT_PAGE_SIZE + 5; i += 1) {
        const hm = (minutes: number) =>
          `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
        const slot = await insertSlot(tx, shop, hm(i * 30), hm(i * 30 + 30));
        all.push(slot.id);
      }
      // SQL로 직접 넣은 시각(now() 등)은 백만분의 1초까지 남는다. 커서(ISO)는 천분의 1초까지다
      await tx.execute(
        sql`update ${slots} set publish_at = '2026-10-30T10:00:00.123456+09:00' where ${slots.shopId} = ${shop.shopId}`,
      );

      const first = await page(tx, { sort: 'newest' });
      const second = await page(tx, { sort: 'newest', cursor: first.nextCursor });
      expect([...ids(first.items), ...ids(second.items)]).toEqual(all);
    });
  });

  it('거리순: 거리가 같은 두 샵도 섞이지 않고 샵끼리, 같은 샵 안은 시작이 빠른 순(11/18 정찬형)', async () => {
    await withRollback(async (tx) => {
      // 같은 자리(같은 거리)의 두 샵. 샵 id 순서로 모인다
      const one = await createTestShop(tx, { status: 'approved' });
      const two = await createTestShop(tx, { status: 'approved' });
      const [first, second] = one.shopId < two.shopId ? [one, two] : [two, one];
      const a = await insertSlot(tx, second, '09:00', '10:00');
      const b = await insertSlot(tx, first, '15:00', '16:00');
      const c = await insertSlot(tx, first, '11:00', '12:00');
      const d = await insertSlot(tx, second, '13:00', '14:00');

      const result = await page(tx, { sort: 'near' });
      expect(ids(result.items)).toEqual([c.id, b.id, a.id, d.id]);
    });
  });

  it('20개씩 커서로 이어 불러오면 빠지거나 겹치는 매물이 없다(정렬 다섯 개 모두, 정렬 값이 같은 매물끼리도)', async () => {
    await withRollback(async (tx) => {
      const shop = await createTestShop(tx, { status: 'approved' });
      const all: string[] = [];
      // 같은 샵 30분 매물 25개: 00:00 ~ 12:30
      for (let i = 0; i < SLOT_PAGE_SIZE + 5; i += 1) {
        const hm = (minutes: number) =>
          `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
        all.push((await insertSlot(tx, shop, hm(i * 30), hm(i * 30 + 30))).id);
      }
      // 시작 전이어야 하므로 지금은 10/31
      for (const { key: sort } of SLOT_SORTS) {
        const first = await page(tx, { sort });
        expect(first.items).toHaveLength(SLOT_PAGE_SIZE);
        expect(first.nextCursor).not.toBeNull();
        const second = await page(tx, { sort, cursor: first.nextCursor });
        expect(second.items).toHaveLength(5);
        expect(second.nextCursor).toBeNull();
        const seen = [...ids(first.items), ...ids(second.items)];
        expect(new Set(seen).size).toBe(all.length);
        expect([...seen].sort()).toEqual([...all].sort());
      }
      // 빠른 시간순은 시작 시각 순서 그대로. 한 샵이 한 번에 올린 매물이라 거리·게시 시각·할인가가 모두 같아서
      // 거리순(11/18)·최신순·낮은 가격순(12/19)도 시작 시각 순서 그대로, 다음 장도 이어서
      for (const sort of ['imminent', 'near', 'newest', 'cheapest'] as const) {
        const first = await page(tx, { sort });
        const second = await page(tx, { sort, cursor: first.nextCursor });
        expect([...ids(first.items), ...ids(second.items)]).toEqual(all);
      }
    });
  });

  it('다음 쪽을 부르기 전에 새 매물이 올라오거나 앞의 매물이 빠져도, 남은 매물은 한 번씩만 나온다(정렬 다섯 개 모두, 3-1 점검 27번)', async () => {
    for (const { key: sort } of SLOT_SORTS) {
      await withRollback(async (tx) => {
        const shop = await createTestShop(tx, { status: 'approved' });
        const all: string[] = [];
        // 같은 샵 30분 매물 25개: 00:30 ~ 13:00
        for (let i = 1; i <= SLOT_PAGE_SIZE + 5; i += 1) {
          const hm = (minutes: number) =>
            `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
          all.push((await insertSlot(tx, shop, hm(i * 30), hm(i * 30 + 30))).id);
        }
        const first = await page(tx, { sort });
        const seen = ids(first.items);

        // 첫 쪽의 맨 앞과 맨 끝(커서가 가리키는 매물)이 마감되고, 어느 정렬이든 맨 앞에 올 새 매물이 올라온다
        for (const id of [seen[0], seen[SLOT_PAGE_SIZE - 1]]) {
          await tx.update(slots).set({ status: 'closed' }).where(eq(slots.id, id));
        }
        const ahead = await insertSlot(tx, shop, '00:00', '00:30', {
          discountRate: 50,
          salePrice: 10000,
          publishAt: new Date('2026-10-30T20:00:00+09:00'),
        });

        const second = await page(tx, { sort, cursor: first.nextCursor });
        expect(second.nextCursor).toBeNull();
        expect([...seen, ...ids(second.items)].sort()).toEqual([...all].sort());
        // 새로 열면 새 매물이 맨 앞에 있고 마감된 매물은 없다
        const fresh = ids((await page(tx, { sort })).items);
        expect(fresh[0]).toBe(ahead.id);
        expect(fresh).not.toContain(seen[0]);
      });
    }
  });

  it('시간대가 200개를 넘어도 목록·매물 수·지도·검색·샵 프로필에서 하나도 빠지지 않는다(WINDOW-14, #1023 서-19)', async () => {
    await withRollback(async (tx) => {
      const busy = await createTestShop(tx, { status: 'approved', sigunguCode: '11680' });
      const quiet = await createTestShop(tx, {
        status: 'approved',
        sigunguCode: '11680',
        name: '조용한 테스트 샵',
      });
      const busyIds = await createManyTestWindows(tx, busy, 230, {
        from: new Date('2026-11-01T09:00:00+09:00'),
      });
      const [last] = await createManyTestWindows(tx, quiet, 1, {
        from: new Date('2026-11-12T09:00:00+09:00'),
      });
      const visible = {
        sigunguCode: '11680',
        filters: EMPTY_FILTERS,
        customerId: null,
        now: NOW,
      };
      const list = (extra: { shopId?: string; cursor?: string | null }) =>
        selectSlotPage(tx, {
          ...visible,
          origin: TEST_LOCATION,
          sort: 'imminent',
          cursor: decodeCursor(extra.cursor ?? null, 'imminent'),
          shopId: extra.shopId ?? null,
        });

      expect(await countListItems(tx, visible)).toBe(231);
      const seen: string[] = [];
      let cursor: string | null = null;
      do {
        const result = await list({ cursor });
        seen.push(...ids(result.items));
        cursor = result.nextCursor;
      } while (cursor);
      expect(seen).toEqual([...busyIds, last]);

      // 샵 프로필과 매물 상세의 '이 샵의 다른 매물': 같은 구의 다른 샵 시간대가 먼저 200개를 채워도 그 샵 것이 보인다
      expect(ids((await list({ shopId: quiet.shopId })).items)).toEqual([last]);
      expect(
        await countListItems(tx, { ...visible, keyword: parseSearchKeyword('조용한 테스트') }),
      ).toBe(1);
      const pins = (await mapPins(tx)).filter((pin) =>
        [busy.shopId, quiet.shopId].includes(pin.shopId),
      );
      expect(pins.map((pin) => [pin.shopId, pin.slotCount])).toEqual([
        [busy.shopId, 230],
        [quiet.shopId, 1],
      ]);
    });
  });

  it('고른 샵 매물만, 배지는 서버 시각으로(내 홀딩은 결제 중 배지 없음)', async () => {
    await withRollback(async (tx) => {
      const shop = await createTestShop(tx, { status: 'approved' });
      const other = await createTestShop(tx, { status: 'approved' });
      const me = await createTestCustomer(tx);
      const someone = await createTestCustomer(tx);
      const now = new Date('2026-11-01T06:00:00+09:00');
      const holdExpiresAt = new Date('2026-11-01T06:05:00+09:00');

      // 시작 3시간 전: 환불 불가. 다른 고객이 홀딩 중
      const soon = await insertSlot(tx, shop, '09:00', '10:00', {
        holdCustomerId: someone.customerId,
        holdExpiresAt,
      });
      // 시작 12시간 전, 내가 홀딩 중, 신규 고객 전용
      const later = await insertSlot(tx, shop, '18:00', '19:00', {
        holdCustomerId: me.customerId,
        holdExpiresAt,
        newCustomerOnly: true,
      });
      await insertSlot(tx, other, '09:00', '10:00');

      const result = await page(tx, {
        sort: 'imminent',
        shopId: shop.shopId,
        customerId: me.customerId,
        now,
      });
      expect(ids(result.items)).toEqual([soon.id, later.id]);
      expect(result.items[0]).toMatchObject({ badges: ['nonRefundable', 'onHold'] });
      // 신규 고객 전용 배지는 고객 화면에 보여 주지 않는다(#459). 매물은 신규 고객인 나에게 보인다
      expect(result.items[1]).toMatchObject({ badges: [] });
    });
  });
});
