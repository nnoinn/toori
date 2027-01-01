// 매물 수정·마감 저장이 판매 전·결제 중 아닌 매물만 바꾸는지 실제 DB로 본다(O10, S-206·S-209, #57).
// TEST_DATABASE_URL이 있을 때만 돈다(PR 자동 검사). docs/tech-guide.md 3-4 "DB 테스트"

import { eq } from 'drizzle-orm';
import { afterAll, expect, it } from 'vitest';

import { menus, slots } from '@/db/schema';

import {
  createTestCustomer,
  createTestReservation,
  createTestShop,
  designerNamed,
  type TestShop,
  testSlot,
  ownerScope,
} from '../../../../../tests/db/fixtures';
import {
  closeTestDb,
  describeDb,
  type TestTx,
  withRollback,
} from '../../../../../tests/db/test-db';
import { EDITED_BY_OTHER } from '../edited-by-other';
import { openedValues } from './slot-edit';
import { closeSlotInDb, updateSlotInDb } from './slot-edit-store';

afterAll(closeTestDb);

// 매물 날짜(2026-11-01, testSlot) 전날 낮. 11/01 전체가 48시간 안이다
const now = new Date('2026-10-31T12:00:00+09:00');
const at = (hm: string) => new Date(`2026-11-01T${hm}:00+09:00`);

async function slotRow(tx: TestTx, slotId: string) {
  const [row] = await tx.select().from(slots).where(eq(slots.id, slotId));
  return row;
}

/** 지금 홀딩 중인 매물(만료 5분 전) */
async function heldSlot(tx: TestTx, shop: TestShop) {
  const customer = await createTestCustomer(tx);
  const [slot] = await tx
    .insert(slots)
    .values(
      testSlot(shop, '10:00', '11:00', {
        holdCustomerId: customer.customerId,
        holdExpiresAt: new Date(now.getTime() + 5 * 60_000),
      }),
    )
    .returning();
  return slot;
}

describeDb('매물 마감 (실제 DB)', () => {
  it('게시중·게시예정 매물을 사유·시각과 함께 마감하고, 그 시간에 새 매물을 올릴 수 있다', async () => {
    await withRollback(async (tx) => {
      const shop = await createTestShop(tx);
      const [published, scheduled] = await tx
        .insert(slots)
        .values([
          testSlot(shop, '10:00', '11:00'),
          testSlot(shop, '14:00', '15:00', {
            status: 'scheduled',
            publishAt: new Date('2026-11-01T00:00:00+09:00'),
          }),
        ])
        .returning();

      expect(
        await closeSlotInDb(tx, ownerScope(shop.shopId), published.id, 'other_channel', now),
      ).toEqual({
        ok: true,
        data: { reason: 'other_channel' },
      });
      expect(await slotRow(tx, published.id)).toMatchObject({
        status: 'closed',
        closedAt: now,
        closeReason: 'other_channel',
      });
      expect(
        (await closeSlotInDb(tx, ownerScope(shop.shopId), scheduled.id, 'mistake', now)).ok,
      ).toBe(true);

      // 마감한 매물은 겹침 제약(slots_no_overlap)에서 빠진다
      await expect(
        tx.insert(slots).values(testSlot(shop, '10:00', '11:00')),
      ).resolves.toBeDefined();
    });
  });

  it('예약됨·결제 중·이미 마감·시작 지남·다른 샵·사유 없음은 마감하지 않는다', async () => {
    await withRollback(async (tx) => {
      const shop = await createTestShop(tx);
      const other = await createTestShop(tx);
      const customer = await createTestCustomer(tx);
      const { slot: reserved } = await createTestReservation(
        tx,
        shop,
        customer.customerId,
        '12:00',
        '13:00',
        'confirmed',
      );
      const held = await heldSlot(tx, shop);
      const [closed, sameTime, otherSlot] = await tx
        .insert(slots)
        .values([
          testSlot(shop, '15:00', '16:00', { status: 'closed', closeReason: 'mistake' }),
          testSlot(shop, '17:00', '18:00', { status: 'closed', closeReason: 'same_time_booked' }),
          testSlot(other, '10:00', '11:00'),
        ])
        .returning();
      const close = (slotId: string, reason: unknown = 'other', when = now) =>
        closeSlotInDb(tx, ownerScope(shop.shopId), slotId, reason, when);

      expect(await close(reserved.id)).toMatchObject({ error: { code: 'SLOT_RESERVED' } });
      expect(await close(held.id)).toMatchObject({ error: { code: 'SLOT_ON_HOLD' } });
      expect(await close(closed.id)).toMatchObject({ error: { code: 'SLOT_CLOSED' } });
      // 같은 시간의 다른 매물이 예약돼 저절로 마감된 매물은 까닭이 다르다(SLOT-28)
      expect(await close(sameTime.id)).toMatchObject({ error: { code: 'SLOT_CLOSED_SAME_TIME' } });
      expect(await close(otherSlot.id)).toMatchObject({ error: { code: 'SLOT_NOT_FOUND' } });
      expect(await close('not-a-uuid')).toMatchObject({ error: { code: 'SLOT_NOT_FOUND' } });
      expect(await close(held.id, 'deleted')).toMatchObject({
        error: { code: 'INVALID_CLOSE_REASON' },
      });
      // 시작 시각(10:00)이 지난 매물은 이미 마감으로 본다
      expect(await close(held.id, 'other', at('10:30'))).toMatchObject({
        error: { code: 'SLOT_CLOSED' },
      });

      expect(await slotRow(tx, reserved.id)).toMatchObject({ status: 'reserved', closedAt: null });
      expect(await slotRow(tx, held.id)).toMatchObject({ status: 'published', closedAt: null });
      expect(await slotRow(tx, otherSlot.id)).toMatchObject({ status: 'published' });
    });
  });

  it('홀딩이 만료됐으면 마감할 수 있다', async () => {
    await withRollback(async (tx) => {
      const shop = await createTestShop(tx);
      const held = await heldSlot(tx, shop);
      const afterHold = new Date(now.getTime() + 5 * 60_000);
      expect(
        (await closeSlotInDb(tx, ownerScope(shop.shopId), held.id, 'other', afterHold)).ok,
      ).toBe(true);
    });
  });
});

describeDb('매물 수정 (실제 DB)', () => {
  it('자기 자신과 겹치는 시각으로 옮기고, 메뉴 값을 다시 복사해 할인가를 다시 계산한다', async () => {
    await withRollback(async (tx) => {
      const shop = await createTestShop(tx);
      const [slot] = await tx
        .insert(slots)
        .values(testSlot(shop, '10:00', '11:00'))
        .returning();
      // docs/settlement-examples.md와 같은 정가: 33,500원 30% → 23,450원(100원 올림 없음).
      // 올린 뒤 메뉴에 디자이너 이름·추가 요금 옵션을 적었으면 고칠 때 다시 복사한다(S-110, S-111 ①)
      await tx
        .update(menus)
        .set({
          listPrice: 33500,
          ...(await designerNamed(tx, shop.shopId, '지수')),
          extraOptions: [{ id: crypto.randomUUID(), name: '클리닉 추가', amount: 20000 }],
        })
        .where(eq(menus.id, shop.menuId));

      const result = await updateSlotInDb(
        tx,
        ownerScope(shop.shopId),
        slot.id,
        {
          menuId: shop.menuId,
          startAt: at('10:30').toISOString(),
          discountRate: 30,
          newCustomerOnly: true,
          opened: openedValues(slot),
        },
        now,
      );
      expect(result).toEqual({
        ok: true,
        data: {
          slotId: slot.id,
          salePrice: 23450,
          publishAt: null,
          changed: ['menu', 'startAt', 'newCustomerOnly'],
        },
      });
      expect(await slotRow(tx, slot.id)).toMatchObject({
        startAt: at('10:30'),
        endAt: at('11:30'),
        listPrice: 33500,
        designerName: '지수',
        extraOptions: [expect.objectContaining({ name: '클리닉 추가', amount: 20000 })],
        discountRate: 30,
        salePrice: 23450,
        newCustomerOnly: true,
        // 이미 게시중인 매물은 게시 시각을 그대로 둔다(관심 지역 새 매물 알림에 다시 나가지 않게)
        publishAt: slot.publishAt,
        status: 'published',
      });
    });
  });

  it('게시예정 매물을 48시간 안으로 고치면 지금 게시중으로 바뀐다', async () => {
    await withRollback(async (tx) => {
      const shop = await createTestShop(tx);
      const [slot] = await tx
        .insert(slots)
        .values(
          testSlot(shop, '14:00', '15:00', {
            status: 'scheduled',
            publishAt: new Date('2026-11-01T00:00:00+09:00'),
          }),
        )
        .returning();

      const result = await updateSlotInDb(
        tx,
        ownerScope(shop.shopId),
        slot.id,
        {
          menuId: shop.menuId,
          startAt: at('14:00').toISOString(),
          discountRate: 20,
          newCustomerOnly: false,
          opened: openedValues(slot),
        },
        now,
      );
      expect(result.ok).toBe(true);
      expect(await slotRow(tx, slot.id)).toMatchObject({
        publishAt: now,
        status: 'published',
        discountRate: 20,
      });
    });
  });

  it('게시예정 매물은 14일 안의 먼 시각으로 옮기면 게시 시각을 새 시작 48시간 전으로 다시 정한다(S-205)', async () => {
    await withRollback(async (tx) => {
      const shop = await createTestShop(tx);
      const [slot] = await tx
        .insert(slots)
        .values(
          testSlot(shop, '14:00', '15:00', {
            status: 'scheduled',
            publishAt: new Date('2026-11-01T00:00:00+09:00'),
          }),
        )
        .returning();

      const startAt = '2026-11-05T05:00:00.000Z'; // 11/05(목) 14:00
      const result = await updateSlotInDb(
        tx,
        ownerScope(shop.shopId),
        slot.id,
        {
          menuId: shop.menuId,
          startAt,
          discountRate: 20,
          newCustomerOnly: false,
          opened: openedValues(slot),
        },
        now,
      );
      const publishAt = new Date('2026-11-03T14:00:00+09:00');
      expect(result).toMatchObject({ ok: true, data: { publishAt: publishAt.toISOString() } });
      expect(await slotRow(tx, slot.id)).toMatchObject({
        startAt: new Date(startAt),
        publishAt,
        status: 'scheduled',
      });
    });
  });

  it('게시중 매물은 48시간 밖으로 옮기지 못한다(다시 게시예정으로 숨지 않게, 11/9)', async () => {
    await withRollback(async (tx) => {
      const shop = await createTestShop(tx);
      const [slot] = await tx
        .insert(slots)
        .values(testSlot(shop, '10:00', '11:00'))
        .returning();
      const result = await updateSlotInDb(
        tx,
        ownerScope(shop.shopId),
        slot.id,
        {
          menuId: shop.menuId,
          startAt: '2026-11-05T05:00:00.000Z',
          discountRate: 20,
          newCustomerOnly: false,
          opened: openedValues(slot),
        },
        now,
      );
      expect(result).toMatchObject({ ok: false, error: { code: 'TOO_FAR_PUBLISHED' } });
      expect(await slotRow(tx, slot.id)).toMatchObject({
        startAt: at('10:00'),
        status: 'published',
      });
    });
  });

  it('다른 매물과 겹치거나 등록 검증(14일·할인율)에 걸리면 고치지 않는다', async () => {
    await withRollback(async (tx) => {
      const shop = await createTestShop(tx);
      const [slot] = await tx
        .insert(slots)
        .values([testSlot(shop, '10:00', '11:00'), testSlot(shop, '12:00', '13:00')])
        .returning();
      const update = (startAt: string, discountRate: unknown = 20) =>
        updateSlotInDb(
          tx,
          ownerScope(shop.shopId),
          slot.id,
          {
            menuId: shop.menuId,
            startAt,
            discountRate,
            newCustomerOnly: false,
            opened: openedValues(slot),
          },
          now,
        );

      expect(await update(at('11:30').toISOString())).toMatchObject({
        error: { code: 'SLOT_OVERLAP' },
      });
      // 게시중 매물이라 48시간(11/02 12:00)을 넘기면 막는다
      expect(await update('2026-11-02T04:00:00.000Z')).toMatchObject({
        error: { code: 'TOO_FAR_PUBLISHED' },
      });
      expect(await update(at('10:00').toISOString(), 15)).toMatchObject({
        error: { code: 'INVALID_DISCOUNT_RATE' },
      });
      expect(await slotRow(tx, slot.id)).toMatchObject({ startAt: at('10:00'), discountRate: 30 });
    });
  });

  it('화면을 연 사이 다른 사람이 고쳤으면 저장하지 않고 먼저 고친 값을 남긴다. 손님이 홀딩했다가 놓은 것만으로는 막히지 않는다 (SLOT-19)', async () => {
    await withRollback(async (tx) => {
      const shop = await createTestShop(tx);
      const customer = await createTestCustomer(tx);
      const [slot] = await tx
        .insert(slots)
        .values(testSlot(shop, '10:00', '11:00'))
        .returning();
      const opened = openedValues(slot);
      const update = (change: Partial<typeof opened>, from = opened) =>
        updateSlotInDb(
          tx,
          ownerScope(shop.shopId),
          slot.id,
          { ...from, ...change, opened: from },
          now,
        );

      // 손님이 홀딩했다가 놓으면 고친 시각만 바뀐다
      await tx
        .update(slots)
        .set({ holdCustomerId: customer.customerId, holdExpiresAt: at('09:00') })
        .where(eq(slots.id, slot.id));
      await tx
        .update(slots)
        .set({ holdCustomerId: null, holdExpiresAt: null })
        .where(eq(slots.id, slot.id));

      // 먼저 저장한 사람은 시각을 12:00으로 옮긴다
      const moved = { startAt: at('12:00').toISOString() };
      expect(await update(moved)).toMatchObject({ ok: true, data: { changed: ['startAt'] } });
      const saved = await slotRow(tx, slot.id);

      // 같은 때 화면을 연 다른 사람이 할인율만 바꿔 저장한다
      expect(await update({ discountRate: 50 })).toEqual({ ok: false, error: EDITED_BY_OTHER });
      // 10:00에 다른 매물이 생겨서 겹쳐도, 겹친다가 아니라 다른 사람이 바꿨다고 알려 준다
      const [other] = await tx
        .insert(slots)
        .values(testSlot(shop, '10:00', '11:00'))
        .returning();
      expect(await update({ discountRate: 50 })).toEqual({ ok: false, error: EDITED_BY_OTHER });
      expect(await slotRow(tx, slot.id)).toEqual(saved);
      expect(await slotRow(tx, other.id)).toEqual(other);

      // 답을 받지 못해 같은 값으로 다시 누른 사람은 막히지 않고, 새로 보고 고치면 저장된다
      expect(await update(moved)).toMatchObject({ ok: true, data: { changed: [] } });
      expect(await update({ discountRate: 50 }, openedValues(saved))).toMatchObject({
        ok: true,
        data: { changed: ['discountRate'] },
      });
      expect(await slotRow(tx, slot.id)).toMatchObject({ startAt: at('12:00'), discountRate: 50 });
    });
  });

  it('결제 중·예약됨·다른 샵 매물은 고치지 않는다', async () => {
    await withRollback(async (tx) => {
      const shop = await createTestShop(tx);
      const other = await createTestShop(tx);
      const customer = await createTestCustomer(tx);
      const held = await heldSlot(tx, shop);
      const { slot: reserved } = await createTestReservation(
        tx,
        shop,
        customer.customerId,
        '12:00',
        '13:00',
        'confirmed',
      );
      const [otherSlot] = await tx
        .insert(slots)
        .values(testSlot(other, '14:00', '15:00'))
        .returning();
      const update = (slotId: string, start: string) =>
        updateSlotInDb(
          tx,
          ownerScope(shop.shopId),
          slotId,
          {
            menuId: shop.menuId,
            startAt: at(start).toISOString(),
            discountRate: 50,
            newCustomerOnly: false,
          },
          now,
        );

      expect(await update(held.id, '10:00')).toMatchObject({ error: { code: 'SLOT_ON_HOLD' } });
      expect(await update(reserved.id, '12:00')).toMatchObject({
        error: { code: 'SLOT_RESERVED' },
      });
      expect(await update(otherSlot.id, '14:00')).toMatchObject({
        error: { code: 'SLOT_NOT_FOUND' },
      });
      expect(await slotRow(tx, held.id)).toMatchObject({ discountRate: 30 });
      expect(await slotRow(tx, reserved.id)).toMatchObject({ discountRate: 30 });
      expect(await slotRow(tx, otherSlot.id)).toMatchObject({ discountRate: 30 });
    });
  });
});
