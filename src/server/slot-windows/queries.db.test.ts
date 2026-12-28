// 시간대 매물 고객 목록·상세(listSlotWindows, getSlotWindow)를 실제 DB(TEST_DATABASE_URL이 있을 때만)로 끝까지 확인한다 (#308 ②).
// 원장님이 올린 시간대·서비스(insertSlotWindows)와 그 안의 예약·결제 중 매물을 넣고, 카드·상세의 시작 가능 시각을 본다.
// 보이는 시간대 고르기(게시·마감·승인·신규 고객 전용)는 store.db.test.ts, 카드 요약 계산은 view.test.ts가 자세히 본다.

import { eq } from 'drizzle-orm';
import { afterAll, expect, it } from 'vitest';

import { EMPTY_FILTERS, type HomeFilters } from '@/features/map/filters';
import { parseSearchKeyword } from '@/features/map/search';
import { menus, slots, slotWindowBlocks } from '@/db/schema';
import { WINDOW_READ_CHUNK } from '@/server/policy';

import {
  createManyTestWindows,
  createTestCustomer,
  createTestShop,
  designerNamed,
  testSlot,
} from '../../../tests/db/fixtures';
import { closeTestDb, describeDb, withRollback } from '../../../tests/db/test-db';
import { getSlotWindow, listSlotWindows } from './queries';
import { insertSlotWindows, readAreaWindows } from './store';

type Db = Parameters<typeof listSlotWindows>[0];

/** 'HH:MM'(2026-11-01, 한국 시간, fixtures testSlot과 같은 날) */
const at = (hm: string) => new Date(`2026-11-01T${hm}:00+09:00`);
const iso = (hm: string) => at(hm).toISOString();
const NOW = at('12:00');

describeDb('시간대 매물 고객 목록·상세 (실제 DB)', () => {
  afterAll(closeTestDb);

  it('예약됨·결제 중 매물을 뺀 시작 가능 시각으로 카드와 상세를 만들고, 꽉 차면 목록·상세에서 내린다', async () => {
    await withRollback(async (tx) => {
      const db = tx as unknown as Db;
      const shop = await createTestShop(tx, { status: 'approved', name: '시간대 테스트 미용실' });
      const { customerId } = await createTestCustomer(tx);
      const [perm] = await tx
        .insert(menus)
        .values({
          shopId: shop.shopId,
          serviceType: 'perm',
          name: '펌',
          listPrice: 80_000,
          durationMinutes: 120,
          sortOrder: 1,
        })
        .returning();
      // 판매가 = 정가 × (1 − 할인율)(CLAUDE.md, S-203): 20,000원 30% → 14,000원, 80,000원 20% → 64,000원
      const [window] = await insertSlotWindows(tx, {
        shopId: shop.shopId,
        createdBy: shop.createdBy,
        newCustomerOnly: false,
        windows: [
          { start: at('13:00'), end: at('18:00'), publishAt: at('08:00'), status: 'published' },
        ],
        menus: [
          {
            menuId: shop.menuId,
            serviceType: 'cut',
            menuName: '커트',
            menuDescription: null,
            listPrice: 20_000,
            durationMinutes: 60,
            discountRate: 30,
            salePrice: 14_000,
          },
          {
            menuId: perm.id,
            serviceType: 'perm',
            menuName: '펌',
            menuDescription: null,
            listPrice: 80_000,
            durationMinutes: 120,
            discountRate: 20,
            salePrice: 64_000,
          },
        ],
      });
      // 13:00~15:00 예약됨, 15:00~16:00 결제 중(홀딩 남음), 16:00~17:00 결제 없이 홀딩이 끝남(비어 있음)
      const [, , released] = await tx
        .insert(slots)
        .values([
          testSlot(shop, '13:00', '15:00', { windowId: window.id, status: 'reserved' }),
          testSlot(shop, '15:00', '16:00', {
            windowId: window.id,
            holdCustomerId: customerId,
            holdExpiresAt: at('12:05'),
          }),
          testSlot(shop, '16:00', '17:00', {
            windowId: window.id,
            holdCustomerId: customerId,
            holdExpiresAt: at('11:55'),
          }),
        ])
        .returning({ id: slots.id });
      const query = { sigunguCode: '41273', filters: EMPTY_FILTERS, customerId: null, now: NOW };

      const card = (await listSlotWindows(db, query)).find((row) => row.windowId === window.id);
      expect(card).toEqual({
        windowId: window.id,
        shopId: shop.shopId,
        shopName: '시간대 테스트 미용실',
        category: 'hair',
        lat: expect.any(Number),
        lng: expect.any(Number),
        imageUrl: null,
        startAt: iso('13:00'),
        endAt: iso('18:00'),
        menuCount: 2,
        firstMenuName: '커트',
        designerNames: [],
        maxDiscountRate: 30,
        minSalePrice: 14_000,
        newCustomerOnly: false,
        earliestStartAt: iso('16:00'),
      });
      expect(
        (
          await listSlotWindows(db, {
            ...query,
            filters: { ...EMPTY_FILTERS, services: ['color'] },
          })
        ).map((row) => row.windowId),
      ).not.toContain(window.id);

      // 검색어(C-210, #628): 서비스 이름이 맞으면 그 서비스로만 카드를 만들고, 샵 이름이 맞으면 서비스 모두, 아무것도 안 맞으면 뺀다
      const search = async (text: string) =>
        (await listSlotWindows(db, { ...query, keyword: parseSearchKeyword(text) })).find(
          (row) => row.windowId === window.id,
        );
      expect(await search('펌')).toMatchObject({
        menuCount: 1,
        firstMenuName: '펌',
        maxDiscountRate: 20,
        minSalePrice: 64_000,
      });
      expect(await search('시간대 테스트')).toMatchObject({ menuCount: 2, firstMenuName: '커트' });
      expect(await search('미용실 펌')).toMatchObject({ menuCount: 1, firstMenuName: '펌' });
      expect(await search('네일')).toBeUndefined();

      const detail = await getSlotWindow(db, { windowId: window.id, customerId: null, now: NOW });
      expect(detail).toMatchObject({
        windowId: window.id,
        shop: { shopId: shop.shopId, name: '시간대 테스트 미용실' },
        imageUrls: [],
        startAt: iso('13:00'),
        endAt: iso('18:00'),
        newCustomerOnly: false,
        serverNow: NOW.toISOString(),
      });
      expect(
        detail!.menus.map((menu) => [menu.name, menu.salePrice, menu.starts.map((s) => s.startAt)]),
      ).toEqual([
        ['커트', 14_000, [iso('16:00'), iso('16:30'), iso('17:00')]],
        // 펌 2시간은 16:00에 시작해야 18:00 안에 끝난다
        ['펌', 64_000, [iso('16:00')]],
      ]);
      expect(detail!.menus[0].starts[0]).toEqual({ startAt: iso('16:00'), endAt: iso('17:00') });

      // 남은 16:00~18:00도 예약되면 들어가는 서비스가 없다(꽉 참). 홀딩이 끝난 칸은 먼저 마감한다(③에서 하는 일)
      await tx
        .update(slots)
        .set({ status: 'closed', closeReason: 'hold_released', closedAt: NOW })
        .where(eq(slots.id, released.id));
      await tx
        .insert(slots)
        .values(testSlot(shop, '16:00', '18:00', { windowId: window.id, status: 'reserved' }));
      expect((await listSlotWindows(db, query)).map((row) => row.windowId)).not.toContain(
        window.id,
      );
      expect(
        await getSlotWindow(db, { windowId: window.id, customerId: null, now: NOW }),
      ).toBeNull();
    });
  });

  it('원장님이 부분 마감(S-210)으로 막은 시간은 그 디자이너와 이름이 빈 서비스의 시작 시각에서 빠지고, 다 막히면 목록·상세에서 내린다', async () => {
    await withRollback(async (tx) => {
      const db = tx as unknown as Db;
      const shop = await createTestShop(tx, {
        status: 'approved',
        name: '부분 마감 테스트 미용실',
      });
      const [minji] = await tx
        .insert(menus)
        .values({
          shopId: shop.shopId,
          serviceType: 'cut',
          name: '민지 커트',
          listPrice: 20_000,
          durationMinutes: 60,
          sortOrder: 2,
          ...(await designerNamed(tx, shop.shopId, '민지')),
        })
        .returning({ id: menus.id });
      const cut = async (menuId: string, menuName: string, designerName: string) => ({
        menuId,
        serviceType: 'cut' as const,
        menuName,
        menuDescription: null,
        listPrice: 20_000,
        durationMinutes: 60,
        discountRate: 30,
        salePrice: 14_000,
        ...(await designerNamed(tx, shop.shopId, designerName)),
      });
      const [window] = await insertSlotWindows(tx, {
        shopId: shop.shopId,
        createdBy: shop.createdBy,
        newCustomerOnly: false,
        windows: [
          { start: at('13:00'), end: at('18:00'), publishAt: at('08:00'), status: 'published' },
        ],
        menus: [
          await cut(shop.menuId, '지수 커트', '지수'),
          await cut(minji.id, '민지 커트', '민지'),
        ],
      });
      const block = async (designerName: string | null, start: string, end: string) => ({
        windowId: window.id,
        ...(await designerNamed(tx, shop.shopId, designerName)),
        startAt: at(start),
        endAt: at(end),
        createdBy: shop.createdBy,
      });
      // 지수 13~17시를 막으면 지수는 17시만 남고, 민지는 그대로다
      await tx.insert(slotWindowBlocks).values(await block('지수', '13:00', '17:00'));
      const detail = await getSlotWindow(db, { windowId: window.id, customerId: null, now: NOW });
      expect(detail!.menus.map((menu) => [menu.name, menu.starts.map((s) => s.startAt)])).toEqual([
        ['지수 커트', [iso('17:00')]],
        [
          '민지 커트',
          [
            iso('13:00'),
            iso('13:30'),
            iso('14:00'),
            iso('14:30'),
            iso('15:00'),
            iso('15:30'),
            iso('16:00'),
            iso('16:30'),
            iso('17:00'),
          ],
        ],
      ]);
      const query = { sigunguCode: '41273', filters: EMPTY_FILTERS, customerId: null, now: NOW };
      expect(
        (await listSlotWindows(db, query)).find((row) => row.windowId === window.id),
      ).toMatchObject({ menuCount: 2, earliestStartAt: iso('13:00') });

      // 이름이 빈 줄로 나머지 시간을 다 막으면 들어가는 서비스가 없다(꽉 참)
      await tx.insert(slotWindowBlocks).values(await block(null, '13:00', '18:00'));
      expect((await listSlotWindows(db, query)).map((row) => row.windowId)).not.toContain(
        window.id,
      );
      expect(
        await getSlotWindow(db, { windowId: window.id, customerId: null, now: NOW }),
      ).toBeNull();
    });
  });

  it('시간대가 한 번에 읽는 수를 넘어도 하나도 빠지거나 겹치지 않고, 늦게 시작하는 시간대도 필터와 검색어로 찾아진다(WINDOW-14)', async () => {
    await withRollback(async (tx) => {
      const db = tx as unknown as Db;
      // 다른 시간대가 섞이지 않게 테스트에서 쓰지 않는 시·군·구에 둔다
      const place = { status: 'approved', sigunguCode: '11680' } as const;
      const first = await createTestShop(tx, place);
      const twinA = await createTestShop(tx, place);
      const twinB = await createTestShop(tx, place);
      const late = await createTestShop(tx, { ...place, name: '늦은 테스트 샵' });
      const days = (count: number) => new Date(at('14:00').getTime() + count * 24 * 60 * 60 * 1000);

      // 맨 앞 하나 때문에, 두 샵이 같은 시각에 시작하는 한 쌍이 읽는 경계(200번째와 201번째)에서 나뉜다
      const lead = await createManyTestWindows(tx, first, 1, { from: at('13:00') });
      const idsA = await createManyTestWindows(tx, twinA, WINDOW_READ_CHUNK, { from: at('14:00') });
      const idsB = await createManyTestWindows(tx, twinB, WINDOW_READ_CHUNK, { from: at('14:00') });
      const pairs = idsA.flatMap((id, index) => [id, idsB[index]].sort());
      const [cheap] = await createManyTestWindows(tx, late, 1, {
        from: days(10),
        service: { listPrice: 10_000, salePrice: 9_000 },
      });
      const [perm] = await createManyTestWindows(tx, late, 1, {
        from: days(11),
        service: {
          serviceType: 'perm',
          menuName: '펌',
          listPrice: 80_000,
          discountRate: 50,
          salePrice: 40_000,
        },
      });
      // 시간이 모두 막힌 시간대는 늦게 읽어도 빠진다
      const [full] = await createManyTestWindows(tx, late, 1, { from: days(12) });
      await tx.insert(slotWindowBlocks).values({
        windowId: full,
        startAt: days(12),
        endAt: new Date(days(12).getTime() + 60 * 60 * 1000),
        createdBy: late.createdBy,
      });

      const list = async (extra: Partial<Parameters<typeof listSlotWindows>[1]> = {}) =>
        (
          await listSlotWindows(db, {
            sigunguCode: '11680',
            filters: EMPTY_FILTERS,
            customerId: null,
            now: NOW,
            ...extra,
          })
        ).map((card) => card.windowId);
      expect(await list()).toEqual([...lead, ...pairs, cheap, perm]);

      // 샵 하나만: 딱 한 번에 읽는 수만큼 있을 때도, 다른 샵의 시간대가 먼저 200개 넘게 있을 때도
      expect(await list({ shopId: twinA.shopId })).toEqual(idsA);
      expect(await list({ shopId: late.shopId })).toEqual([cheap, perm]);

      const filtered = (filters: Partial<HomeFilters>) =>
        list({ filters: { ...EMPTY_FILTERS, ...filters } });
      expect(await filtered({ services: ['perm'] })).toEqual([perm]);
      expect(await filtered({ minDiscount: 50 })).toEqual([perm]);
      expect(await filtered({ price: { min: 40_000, max: null } })).toEqual([perm]);
      expect(await filtered({ price: { min: null, max: 9_000 } })).toEqual([cheap]);
      expect(await list({ keyword: parseSearchKeyword('늦은') })).toEqual([cheap, perm]);
      expect(await list({ keyword: parseSearchKeyword('펌') })).toEqual([perm]);
    });
  });

  it('서비스 종류·가격·할인율은 DB에서 거른다: 한 서비스가 고른 것에 모두 맞는 시간대만, 적은 가격도 포함한다(WINDOW-14)', async () => {
    await withRollback(async (tx) => {
      const db = tx as unknown as Db;
      const shop = await createTestShop(tx, { status: 'approved', sigunguCode: '11680' });
      const other = await createTestShop(tx, { status: 'approved', sigunguCode: '11680' });
      const [perm] = await tx
        .insert(menus)
        .values({
          shopId: shop.shopId,
          serviceType: 'perm',
          name: '펌',
          listPrice: 80_000,
          durationMinutes: 60,
          sortOrder: 1,
        })
        .returning();
      const service = (menuId: string, serviceType: 'cut' | 'perm', listPrice: number) => ({
        menuId,
        serviceType,
        menuName: serviceType === 'cut' ? '커트' : '펌',
        menuDescription: null,
        listPrice,
        durationMinutes: 60,
      });
      // 커트 20,000원 10% → 18,000원, 펌 80,000원 50% → 40,000원
      const [window] = await insertSlotWindows(tx, {
        shopId: shop.shopId,
        createdBy: shop.createdBy,
        newCustomerOnly: false,
        windows: [
          { start: at('13:00'), end: at('15:00'), publishAt: at('08:00'), status: 'published' },
        ],
        menus: [
          { ...service(shop.menuId, 'cut', 20_000), discountRate: 10, salePrice: 18_000 },
          { ...service(perm.id, 'perm', 80_000), discountRate: 50, salePrice: 40_000 },
        ],
      });
      // 다른 샵의 시간대: 염색 30,000원 30% → 21,000원, 13:30~14:30
      const [color] = await createManyTestWindows(tx, other, 1, {
        from: at('13:30'),
        service: { serviceType: 'color', listPrice: 30_000, discountRate: 30, salePrice: 21_000 },
      });
      const read = async (
        services?: Parameters<typeof readAreaWindows>[1]['services'],
        shopId?: string,
      ) =>
        (
          await readAreaWindows(db, {
            area: { sigunguCode: '11680' },
            category: null,
            shopId,
            services,
            customerId: null,
            now: NOW,
            limit: 1000,
          })
        ).map((row) => row.windowId);
      const any = { services: [], price: { min: null, max: null }, minDiscount: null };
      expect(await read()).toEqual([window.id, color]);
      expect(await read(any)).toEqual([window.id, color]);
      expect(await read({ ...any, services: ['cut', 'color'] })).toEqual([window.id, color]);
      expect(await read({ ...any, services: ['color'] })).toEqual([color]);
      expect(await read({ ...any, minDiscount: 50 })).toEqual([window.id]);
      expect(await read({ ...any, minDiscount: 30 })).toEqual([window.id, color]);
      expect(await read({ ...any, price: { min: 40_000, max: null } })).toEqual([window.id]);
      expect(await read({ ...any, price: { min: 40_001, max: null } })).toEqual([]);
      expect(await read({ ...any, price: { min: null, max: 18_000 } })).toEqual([window.id]);
      expect(await read({ ...any, price: { min: null, max: 17_999 } })).toEqual([]);
      expect(await read({ ...any, price: { min: 18_001, max: 39_999 } })).toEqual([color]);
      // 커트는 50%가 아니고 펌은 18,000원이 아니다. 두 서비스에 나눠 맞는 것은 맞는 것이 아니다
      expect(await read({ ...any, services: ['cut'], minDiscount: 50 })).toEqual([]);
      expect(await read({ ...any, services: ['perm'], price: { min: null, max: 18_000 } })).toEqual(
        [],
      );
      expect(await read(any, shop.shopId)).toEqual([window.id]);
      expect(await read(any, other.shopId)).toEqual([color]);

      // 카드는 지금 시작할 수 있는 가장 빠른 시각 순: 13~14시가 막히면 14시부터라 13시 30분 시간대보다 뒤다
      await tx.insert(slotWindowBlocks).values({
        windowId: window.id,
        startAt: at('13:00'),
        endAt: at('14:00'),
        createdBy: shop.createdBy,
      });
      const cards = await listSlotWindows(db, {
        sigunguCode: '11680',
        filters: EMPTY_FILTERS,
        customerId: null,
        now: NOW,
      });
      expect(cards.map((card) => [card.windowId, card.earliestStartAt])).toEqual([
        [color, iso('13:30')],
        [window.id, iso('14:00')],
      ]);
    });
  });

  it('id 모양이 아니거나 없는 시간대는 상세가 null', async () => {
    await withRollback(async (tx) => {
      const db = tx as unknown as Db;
      for (const windowId of ['not-a-uuid', crypto.randomUUID()]) {
        expect(await getSlotWindow(db, { windowId, customerId: null, now: NOW })).toBeNull();
      }
    });
  });
});
