// 매물 상세 조회가 보여 줄 매물만, 상태에 맞게 돌려주는지 실제 DB로 본다(J7, #49·#50·연결 #16).
// TEST_DATABASE_URL이 있을 때만 돈다(PR 자동 검사). docs/tech-guide.md 3-4 "DB 테스트"

import { eq } from 'drizzle-orm';
import { afterAll, expect, it } from 'vitest';

import { menus, orders, shopImages, slots, slotWindowBlocks, slotWindows } from '@/db/schema';
import { insertSlotWindows } from '@/server/slot-windows/store';

import {
  createTestCustomer,
  createTestReservation,
  createTestShop,
  designerNamed,
  TEST_LOCATION,
  type TestShop,
  testSlot,
} from '../../../../../../tests/db/fixtures';
import {
  closeTestDb,
  describeDb,
  type TestTx,
  withRollback,
} from '../../../../../../tests/db/test-db';
import { selectReopenedWindow, selectSlotAvailability, selectSlotDetail } from './queries';

afterAll(closeTestDb);

/** 매물(11/1)은 모두 게시 시각(10/30) 뒤, 시작 전 */
const NOW = new Date('2026-10-31T09:00:00+09:00');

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

/** 11/1 10:00~18:00 시간대 하나(60분짜리 커트). 시간대 id를 돌려준다 */
async function insertWindow(tx: TestTx, shop: TestShop): Promise<string> {
  const at = (hm: string) => new Date(`2026-11-01T${hm}:00+09:00`);
  const [window] = await insertSlotWindows(tx, {
    shopId: shop.shopId,
    createdBy: shop.createdBy,
    newCustomerOnly: false,
    windows: [{ start: at('10:00'), end: at('18:00'), publishAt: NOW, status: 'published' }],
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
    ],
  });
  return window.id;
}

const detail = (tx: TestTx, slotId: string, customerId: string | null = null, now = NOW) =>
  selectSlotDetail(tx, { slotId, customerId, now });

describeDb('매물 상세 조회', () => {
  it('게시중 매물의 매물·샵 정보와 이미지(대표 먼저)', async () => {
    await withRollback(async (tx) => {
      const shop = await createTestShop(tx, { status: 'approved', description: '샵 소개' });
      const slot = await insertSlot(tx, shop, '10:00', '11:00', { menuDescription: '메뉴 설명' });
      await tx.insert(shopImages).values([
        { shopId: shop.shopId, kind: 'style', storagePath: 'shop/style-2.jpg', sortOrder: 2 },
        { shopId: shop.shopId, kind: 'main', storagePath: 'shop/main.jpg', sortOrder: 0 },
        { shopId: shop.shopId, kind: 'style', storagePath: 'shop/style-1.jpg', sortOrder: 1 },
      ]);

      const result = await detail(tx, slot.id);
      expect(result).toMatchObject({
        slotId: slot.id,
        availability: 'available',
        badges: [],
        listPrice: 20000,
        salePrice: 14000,
        discountRate: 30,
        menu: { name: '커트', description: '메뉴 설명', durationMinutes: 60 },
        shop: { shopId: shop.shopId, name: '테스트 미용실', description: '샵 소개' },
      });
      expect(result?.shop.lat).toBeCloseTo(TEST_LOCATION.lat, 5);
      expect(result?.shop.lng).toBeCloseTo(TEST_LOCATION.lng, 5);
      // Supabase 주소가 없는 테스트 환경이면 이미지 주소도 없다
      if (process.env.NEXT_PUBLIC_SUPABASE_URL) {
        expect(result?.imageUrls.map((url) => url.split('/').at(-1))).toEqual([
          'main.jpg',
          'style-1.jpg',
          'style-2.jpg',
        ]);
      } else {
        expect(result?.imageUrls).toEqual([]);
      }
    });
  });

  it('사진은 그 매물 메뉴의 시술 사진만, 그 메뉴에 사진이 없으면 샵 사진 전체(C-309 ②)', async () => {
    await withRollback(async (tx) => {
      const shop = await createTestShop(tx, { status: 'approved' });
      const [perm] = await tx
        .insert(menus)
        .values({
          shopId: shop.shopId,
          serviceType: 'perm',
          name: '펌',
          listPrice: 80000,
          durationMinutes: 120,
          sortOrder: 1,
        })
        .returning();
      // 커트 매물(테스트 샵의 첫 메뉴)과 펌 매물
      const cut = await insertSlot(tx, shop, '10:00', '11:00');
      const permSlot = await insertSlot(tx, shop, '12:00', '14:00', {
        menuId: perm.id,
        serviceType: 'perm',
        menuName: '펌',
      });
      await tx.insert(shopImages).values([
        { shopId: shop.shopId, kind: 'main', storagePath: 'shop/main.jpg', sortOrder: 0 },
        {
          shopId: shop.shopId,
          kind: 'style',
          storagePath: 'shop/cut-2.jpg',
          sortOrder: 2,
          menuId: shop.menuId,
        },
        {
          shopId: shop.shopId,
          kind: 'style',
          storagePath: 'shop/cut-1.jpg',
          sortOrder: 1,
          menuId: shop.menuId,
        },
      ]);

      const names = async (slotId: string) =>
        (await detail(tx, slotId))?.imageUrls.map((url) => url.split('/').at(-1));
      // Supabase 주소가 없는 테스트 환경이면 이미지 주소도 없다
      if (process.env.NEXT_PUBLIC_SUPABASE_URL) {
        expect(await names(cut.id)).toEqual(['cut-1.jpg', 'cut-2.jpg']);
        // 펌에는 묶인 사진이 없어서 샵 사진 전체(대표 먼저)
        expect(await names(permSlot.id)).toEqual(['main.jpg', 'cut-1.jpg', 'cut-2.jpg']);
      } else {
        expect(await names(cut.id)).toEqual([]);
      }
    });
  });

  it('디자이너 이름(S-110): 매물에 옮겨 적은 이름 그대로(메뉴를 나중에 고쳐도), 비어 있으면 null', async () => {
    await withRollback(async (tx) => {
      const shop = await createTestShop(tx, { status: 'approved' });
      const named = await insertSlot(
        tx,
        shop,
        '10:00',
        '11:00',
        await designerNamed(tx, shop.shopId, '지수'),
      );
      const unnamed = await insertSlot(tx, shop, '12:00', '13:00');
      // 매물을 올린 뒤 원장님이 메뉴의 디자이너 이름을 바꿔도 이미 올린 매물은 그대로다
      await tx
        .update(menus)
        .set(await designerNamed(tx, shop.shopId, '민지'))
        .where(eq(menus.id, shop.menuId));

      expect((await detail(tx, named.id))?.menu.designerName).toBe('지수');
      expect((await detail(tx, unnamed.id))?.menu.designerName).toBeNull();
    });
  });

  it('추가 요금 옵션(S-111 ①): 매물에 복사한 옵션을 적은 순서 그대로(메뉴를 나중에 고쳐도), 없으면 빈 목록', async () => {
    await withRollback(async (tx) => {
      const shop = await createTestShop(tx, { status: 'approved' });
      const options = [
        {
          id: '7a1f1d0e-0000-4000-8000-000000000001',
          name: '어깨 아래 기장',
          amount: 5000,
          group: '기장',
        },
        {
          id: '7a1f1d0e-0000-4000-8000-000000000002',
          name: '가슴 아래 기장',
          amount: 10000,
          group: '기장',
        },
        { id: '7a1f1d0e-0000-4000-8000-000000000003', name: '손상모 케어', amount: 10000 },
      ];
      const withOptions = await insertSlot(tx, shop, '10:00', '11:00', { extraOptions: options });
      const without = await insertSlot(tx, shop, '12:00', '13:00');
      // 매물을 올린 뒤 원장님이 메뉴의 옵션을 바꿔도 이미 올린 매물은 그대로다
      await tx
        .update(menus)
        .set({
          extraOptions: [
            { id: '7a1f1d0e-0000-4000-8000-000000000009', name: '바뀐 옵션', amount: 1000 },
          ],
        })
        .where(eq(menus.id, shop.menuId));

      expect((await detail(tx, withOptions.id))?.menu.extraOptions).toEqual(options);
      expect((await detail(tx, without.id))?.menu.extraOptions).toEqual([]);
    });
  });

  it('같은 시간 매물(S-110): 같은 묶음의 다른 매물을 다른 손님이 결제 중이면 onHold, 결제 중인 손님 본인에게는 available', async () => {
    await withRollback(async (tx) => {
      const shop = await createTestShop(tx, { status: 'approved' });
      const holder = await createTestCustomer(tx);
      const viewer = await createTestCustomer(tx);
      await insertSlot(tx, shop, '10:00', '11:00', {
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

      expect((await detail(tx, sameDesigner.id, viewer.customerId))?.availability).toBe('onHold');
      expect((await detail(tx, sameDesigner.id, viewer.customerId))?.badges).toEqual(['onHold']);
      expect((await detail(tx, sameDesigner.id, holder.customerId))?.availability).toBe(
        'available',
      );
      expect((await detail(tx, otherDesigner.id, viewer.customerId))?.availability).toBe(
        'available',
      );
    });
  });

  it('승인되지 않은 샵, 게시 전 매물, 없는 매물은 null(404)', async () => {
    await withRollback(async (tx) => {
      const pending = await createTestShop(tx, { status: 'pending' });
      const shop = await createTestShop(tx, { status: 'approved' });
      const pendingSlot = await insertSlot(tx, pending, '10:00', '11:00');
      const scheduled = await insertSlot(tx, shop, '12:00', '13:00', {
        status: 'scheduled',
        publishAt: new Date('2026-11-01T00:00:00+09:00'),
      });

      expect(await detail(tx, pendingSlot.id)).toBeNull();
      expect(await detail(tx, scheduled.id)).toBeNull();
      expect(await detail(tx, crypto.randomUUID())).toBeNull();
    });
  });

  it('신규 고객 전용은 그 샵 이력이 있는 고객에게만 null, 보이는 고객에게도 배지는 없다(#459)', async () => {
    await withRollback(async (tx) => {
      const shop = await createTestShop(tx, { status: 'approved' });
      const visited = await createTestCustomer(tx);
      const fresh = await createTestCustomer(tx);
      await createTestReservation(tx, shop, visited.customerId, '08:00', '09:00', 'completed');
      const slot = await insertSlot(tx, shop, '10:00', '11:00', { newCustomerOnly: true });

      expect(await detail(tx, slot.id, visited.customerId)).toBeNull();
      // 신규 고객에게는 보이지만 고객 화면에는 신규 고객 전용 배지를 보여 주지 않는다(11/16 nnoinn, #459)
      expect((await detail(tx, slot.id, fresh.customerId))?.badges).toEqual([]);
      expect(await detail(tx, slot.id, null)).not.toBeNull();
    });
  });

  it('예약할 수 있는지: 남이 홀딩 → onHold, 내가 홀딩 → mine, 마감·시작 지남 → closed', async () => {
    await withRollback(async (tx) => {
      const shop = await createTestShop(tx, { status: 'approved' });
      const me = await createTestCustomer(tx);
      const someone = await createTestCustomer(tx);
      const holdExpiresAt = new Date(NOW.getTime() + 5 * 60_000);

      const held = await insertSlot(tx, shop, '10:00', '11:00', {
        holdCustomerId: someone.customerId,
        holdExpiresAt,
      });
      const mine = await insertSlot(tx, shop, '12:00', '13:00', {
        holdCustomerId: me.customerId,
        holdExpiresAt,
      });
      const closed = await insertSlot(tx, shop, '14:00', '15:00', { status: 'closed' });

      const heldDetail = await detail(tx, held.id, me.customerId);
      expect(heldDetail?.availability).toBe('onHold');
      expect(heldDetail?.badges).toEqual(['onHold']);
      expect((await detail(tx, mine.id, me.customerId))?.availability).toBe('mine');
      expect((await detail(tx, mine.id, null))?.availability).toBe('onHold');

      const closedDetail = await detail(tx, closed.id);
      expect(closedDetail?.availability).toBe('closed');
      expect(closedDetail?.badges).toEqual([]);
      // 팔리지 않고 시작 시각이 지나면 마감으로 보여 준다
      const afterStart = new Date('2026-11-01T10:30:00+09:00');
      expect((await detail(tx, held.id, null, afterStart))?.availability).toBe('closed');
    });
  });

  it('팔리지 않은 매물은 시작까지 딱 20분 남은 순간부터 시작 전까지 tooSoon(HOLD-15), 원장님이 마감한 매물은 closed 그대로', async () => {
    await withRollback(async (tx) => {
      const shop = await createTestShop(tx, { status: 'approved' });
      const slot = await insertSlot(tx, shop, '10:00', '11:00');
      const closed = await insertSlot(tx, shop, '12:00', '13:00', { status: 'closed' });
      const at = async (slotId: string, now: string) =>
        (await detail(tx, slotId, null, new Date(`2026-11-01T${now}+09:00`)))?.availability;

      expect(await at(slot.id, '09:39:59.999')).toBe('available');
      expect(await at(slot.id, '09:40:00')).toBe('tooSoon');
      expect(await at(slot.id, '09:59:59')).toBe('tooSoon');
      expect(await at(slot.id, '10:00:00')).toBe('closed');
      expect(await at(closed.id, '11:50:00')).toBe('closed');
    });
  });

  it('결제 중 확인(SHOW-41): 예약할 수 있는지만 읽어도 상세와 같은 답이고, 결제 중이던 매물이 풀리면 available, 예약되면 closed로 바뀐다', async () => {
    await withRollback(async (tx) => {
      const shop = await createTestShop(tx, { status: 'approved' });
      const pending = await createTestShop(tx, { status: 'pending' });
      const me = await createTestCustomer(tx);
      const someone = await createTestCustomer(tx);
      const regular = await createTestCustomer(tx);
      await createTestReservation(tx, shop, regular.customerId, '08:00', '09:00', 'completed');
      const holdBy = (customerId: string) => ({
        holdCustomerId: customerId,
        holdExpiresAt: new Date(NOW.getTime() + 5 * 60_000),
      });
      const jisu = await designerNamed(tx, shop.shopId, '지수');
      const minji = await designerNamed(tx, shop.shopId, '민지');
      const held = await insertSlot(tx, shop, '10:00', '11:00', {
        ...jisu,
        ...holdBy(someone.customerId),
      });
      const ids = [
        held.id,
        // 같은 디자이너라 앞 매물이 결제 중인 동안 막힌다(S-110)
        (await insertSlot(tx, shop, '10:30', '11:30', jisu)).id,
        (await insertSlot(tx, shop, '09:30', '10:30', minji)).id,
        (await insertSlot(tx, shop, '12:00', '13:00', { ...minji, ...holdBy(me.customerId) })).id,
        (await insertSlot(tx, shop, '14:00', '15:00', { ...jisu, status: 'reserved' })).id,
        (await insertSlot(tx, shop, '16:00', '17:00', { ...jisu, newCustomerOnly: true })).id,
        (
          await insertSlot(tx, shop, '18:00', '19:00', {
            ...jisu,
            status: 'scheduled',
            publishAt: new Date('2026-11-01T00:00:00+09:00'),
          })
        ).id,
        (await insertSlot(tx, pending, '10:00', '11:00')).id,
        crypto.randomUUID(),
      ];
      const read = (customerId: string | null) =>
        Promise.all(
          ids.map((slotId) => selectSlotAvailability(tx, { slotId, customerId, now: NOW })),
        );
      const expected = [
        'onHold',
        'onHold',
        'available',
        'mine',
        'closed',
        'available',
        null,
        null,
        null,
      ];
      expect(await read(me.customerId)).toEqual(expected);
      // 상세를 그릴 때와 같은 답이다(로그인 안 함, 그 샵에 이력이 있는 손님도)
      for (const customerId of [me.customerId, null, regular.customerId]) {
        const details = await Promise.all(ids.map((slotId) => detail(tx, slotId, customerId)));
        expect(await read(customerId)).toEqual(details.map((slot) => slot?.availability ?? null));
      }

      const now = async () =>
        selectSlotAvailability(tx, { slotId: held.id, customerId: me.customerId, now: NOW });
      await tx
        .update(slots)
        .set({ holdCustomerId: null, holdExpiresAt: null })
        .where(eq(slots.id, held.id));
      expect(await now()).toBe('available');
      await tx.update(slots).set({ status: 'reserved' }).where(eq(slots.id, held.id));
      expect(await now()).toBe('closed');
    });
  });

  it('시간대에서 고른 칸(SHOW-42): 결제 없이 끝났고 그 시각을 아직 고를 수 있을 때만 그 시간대로 돌아간다', async () => {
    await withRollback(async (tx) => {
      const shop = await createTestShop(tx, { status: 'approved' });
      const me = await createTestCustomer(tx);
      const later = new Date(NOW.getTime() + 5 * 60_000);
      const windowId = await insertWindow(tx, shop);
      const cell = async (start: string, end: string, extra: Partial<typeof slots.$inferInsert>) =>
        (await insertSlot(tx, shop, start, end, { windowId, ...extra })).id;
      const released = { status: 'closed', closeReason: 'hold_released' } as const;
      const ended = {
        holdCustomerId: me.customerId,
        holdExpiresAt: new Date(NOW.getTime() - 1000),
      };
      const back = (slotId: string, now = NOW) =>
        selectReopenedWindow(tx, { slotId, customerId: me.customerId, now });

      // [취소]해서 마감된 칸, 10분이 끝났는데 아직 닫히지 않은 칸
      const cancelled = await cell('10:00', '11:00', released);
      const expired = await cell('11:00', '12:00', ended);
      expect(await back(cancelled)).toBe(windowId);
      expect(await back(expired)).toBe(windowId);

      // 결제 중인 칸, 결제했는데 확인이 늦는 칸(결제 대기 주문), 예약된 칸은 이 화면 그대로다
      const holding = { holdCustomerId: me.customerId, holdExpiresAt: later };
      expect(await back(await cell('12:00', '13:00', holding))).toBeNull();
      const waiting = await cell('13:00', '14:00', ended);
      await tx.insert(orders).values({
        paymentId: `test_${crypto.randomUUID()}`,
        slotId: waiting,
        customerId: me.customerId,
        salePrice: 14_000,
        amount: 14_000,
        refundPolicyVersion: 'test',
        refundPolicyAgreedAt: NOW,
        status: 'pending',
      });
      expect(await back(waiting)).toBeNull();
      expect(await back(await cell('14:00', '15:00', { status: 'reserved' }))).toBeNull();

      // 그만둔 시각을 그사이 다른 손님이 예약했으면 '예약할 수 없는 매물이에요'. 같은 시간대에서 예약하면 서버가 끝난 칸을
      // 먼저 닫고, 같은 시각의 한 시술 매물을 예약하면 끝난 칸이 아직 게시중일 수 있다(WINDOW-04, 길어야 10분)
      const soldAgain = await cell('15:00', '16:00', released);
      await cell('15:00', '16:00', { status: 'reserved' });
      expect(await back(soldAgain)).toBeNull();
      const endedAndSold = await cell('16:00', '17:00', ended);
      await insertSlot(tx, shop, '16:00', '17:00', { status: 'reserved' });
      expect(await back(endedAndSold)).toBeNull();
      // 원장님이 그 시간만 막았을 때(부분 마감, S-210)도 같다. 위에서 돌아갈 수 있던 칸이다
      await tx.insert(slotWindowBlocks).values({
        windowId,
        startAt: new Date('2026-11-01T11:00:00+09:00'),
        endAt: new Date('2026-11-01T12:00:00+09:00'),
        createdBy: shop.createdBy,
      });
      expect(await back(expired)).toBeNull();

      // 한 시술 매물, 없는 매물
      expect(await back((await insertSlot(tx, shop, '17:00', '18:00')).id)).toBeNull();
      expect(await back(crypto.randomUUID())).toBeNull();

      // 시작까지 20분이 안 남았거나 원장님이 시간대를 마감했으면 돌아갈 곳이 없다
      expect(await back(cancelled, new Date('2026-11-01T09:40:00+09:00'))).toBeNull();
      await tx
        .update(slotWindows)
        .set({ status: 'closed', closeReason: 'other_channel', closedAt: NOW })
        .where(eq(slotWindows.id, windowId));
      expect(await back(cancelled)).toBeNull();
    });
  });

  it('결제 없이 끝난 시간대 칸(SHOW-42): 서버가 아직 닫지 않았어도 예약할 수 있는 매물로 보이지 않는다', async () => {
    await withRollback(async (tx) => {
      const shop = await createTestShop(tx, { status: 'approved' });
      const me = await createTestCustomer(tx);
      const someone = await createTestCustomer(tx);
      const windowId = await insertWindow(tx, shop);
      // 아래 매물은 모두 시작까지 6시간이 안 남아서, 아직 예약할 수 있거나 결제 중이면 '환불 불가' 배지가 붙는다
      const now = new Date('2026-11-01T07:00:00+09:00');
      const hold = (customerId: string, minutesLeft: number) => ({
        holdCustomerId: customerId,
        holdExpiresAt: new Date(now.getTime() + minutesLeft * 60_000),
      });
      const read = async (slotId: string) => {
        const query = { slotId, customerId: me.customerId, now };
        const slot = await selectSlotDetail(tx, query);
        // 풀렸는지 묻는 확인(checkSlotHold)도 상세와 같은 답이다
        expect(await selectSlotAvailability(tx, query)).toBe(slot?.availability);
        return [slot?.availability, slot?.badges];
      };

      const ended = { windowId, ...hold(me.customerId, -1) };
      const mine = { windowId, ...hold(me.customerId, 5) };
      const others = { windowId, ...hold(someone.customerId, 5) };
      const endedCell = await insertSlot(tx, shop, '10:00', '11:00', ended);
      const myCell = await insertSlot(tx, shop, '11:00', '12:00', mine);
      const othersCell = await insertSlot(tx, shop, '12:00', '13:00', others);
      expect(await read(endedCell.id)).toEqual(['closed', []]);
      expect(await read(myCell.id)).toEqual(['mine', ['nonRefundable']]);
      expect(await read(othersCell.id)).toEqual(['onHold', ['nonRefundable', 'onHold']]);

      // 한 시술 매물은 홀딩이 끝나면 지금처럼 다시 예약할 수 있다
      const single = await insertSlot(tx, shop, '09:00', '10:00', hold(someone.customerId, -1));
      expect(await read(single.id)).toEqual(['available', ['nonRefundable']]);
    });
  });
});
