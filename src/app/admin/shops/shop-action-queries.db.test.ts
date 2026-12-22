// 운영자 샵 상세의 '샵 작업 기록' 읽기(S-415, MEMBER-19)를 실제 DB(TEST_DATABASE_URL이 있을 때만)로 확인한다.

import { eq } from 'drizzle-orm';
import { afterAll, expect, it } from 'vitest';

import { formatReservationCode } from '@/components/ui/reservation-code';
import {
  owners,
  shopActions,
  shopInvites,
  shopMembers,
  shops,
  slots,
  slotWindows,
} from '@/db/schema';
import { recordShopActions, type ShopActionEntry } from '@/server/shop-actions';

import {
  createTestCustomer,
  createTestDesigner,
  createTestReservation,
  createTestShop,
  createTestUser,
  testSlot,
} from '../../../../tests/db/fixtures';
import { closeTestDb, describeDb, type TestTx, withRollback } from '../../../../tests/db/test-db';
import { ADMIN_PAGE_SIZE } from '../lookup';
import { selectShopActions } from './shop-action-queries';

const kst = (hm: string) => new Date(`2026-11-01T${hm}:00+09:00`);

async function openShop(tx: TestTx) {
  const shop = await createTestShop(tx, { status: 'approved' });
  const [{ ownerId }] = await tx
    .select({ ownerId: shops.ownerId })
    .from(shops)
    .where(eq(shops.id, shop.shopId));
  return { shop, owner: { shopId: shop.shopId, ownerId, role: 'owner' as const } };
}

describeDb('운영자 샵 상세의 샵 작업 기록 (S-415, 실제 DB)', () => {
  afterAll(closeTestDb);

  it('그 샵의 기록만, 한 사람의 이름과 그때 역할·대상의 지금 이름을 붙여 읽는다', async () => {
    await withRollback(async (tx) => {
      const { shop, owner } = await openShop(tx);
      const other = await openShop(tx);
      const { shopId } = shop;
      const minji = await createTestDesigner(tx, shopId, '민지');
      const [staff] = await tx
        .insert(owners)
        .values({ userId: await createTestUser(tx), name: '김민지', phone: '000-0000-0000' })
        .returning({ id: owners.id });
      const [member] = await tx
        .insert(shopMembers)
        .values({
          shopId,
          ownerId: staff.id,
          role: 'staff',
          isManager: true,
          designerId: minji,
          invitedBy: owner.ownerId,
          joinedAt: kst('08:00'),
        })
        .returning({ id: shopMembers.id });
      const invite = async (designerId: string | null, hash: string) => {
        const [row] = await tx
          .insert(shopInvites)
          .values({
            shopId,
            tokenHash: hash.repeat(64),
            designerId,
            grantManager: designerId === null,
            createdBy: owner.ownerId,
            createdAt: kst('08:00'),
            expiresAt: kst('20:00'),
          })
          .returning({ id: shopInvites.id });
        return row.id;
      };
      const [slot] = await tx
        .insert(slots)
        .values(testSlot(shop, '13:00', '14:00'))
        .returning({ id: slots.id });
      const [window] = await tx
        .insert(slotWindows)
        .values({
          shopId,
          createdBy: shop.createdBy,
          startAt: kst('15:00'),
          endAt: kst('18:00'),
          publishAt: kst('08:00'),
          status: 'published',
        })
        .returning({ id: slotWindows.id });
      const customer = await createTestCustomer(tx);
      const { reservation } = await createTestReservation(
        tx,
        shop,
        customer.customerId,
        '09:00',
        '10:00',
        'confirmed',
      );

      const entries: [ShopActionEntry, string | null][] = [
        [{ action: 'slot.create', targetId: slot.id }, '커트 11/1(일) 13:00'],
        [{ action: 'window.create', targetId: window.id }, '11/1(일) 15:00~18:00'],
        [
          { action: 'reservation.visit', targetId: reservation.id },
          formatReservationCode(reservation.code),
        ],
        [{ action: 'menu.update', targetId: shop.menuId }, '커트'],
        [{ action: 'designer.update', targetId: minji }, '민지'],
        [{ action: 'shop.update', targetId: shopId }, null],
        [{ action: 'member.invite', targetId: await invite(minji, 'a') }, '디자이너 민지'],
        [{ action: 'member.invite_cancel', targetId: await invite(null, 'b') }, '매니저'],
        [{ action: 'member.manager', targetId: member.id, detail: { isManager: true } }, '김민지'],
      ];
      // 한 트랜잭션이라 남은 시각이 모두 같다. 순서는 아래 쪽 테스트가 본다
      await recordShopActions(
        tx,
        { ...owner, ownerId: staff.id, role: 'manager' },
        entries.map(([entry]) => entry),
      );
      await recordShopActions(tx, other.owner, [
        { action: 'shop.update', targetId: other.owner.shopId },
      ]);

      const result = await selectShopActions(tx, shopId, 1);
      expect(result).toMatchObject({ total: entries.length, page: 1, pageCount: 1 });
      expect(new Map(result.rows.map((row) => [row.action, row.targetText]))).toEqual(
        new Map(entries.map(([entry, text]) => [entry.action, text])),
      );
      for (const row of result.rows) {
        expect(row).toMatchObject({ actorName: '김민지', actorRole: 'manager' });
      }
      expect(result.rows.find((row) => row.action === 'member.manager')?.detail).toEqual({
        isManager: true,
      });
      expect((await selectShopActions(tx, other.owner.shopId, 1)).rows).toMatchObject([
        { action: 'shop.update', actorName: '테스트 원장', actorRole: 'owner' },
      ]);
    });
  });

  it('최근 것부터 한 쪽씩 보여 주고, 없는 쪽을 달라고 하면 마지막 쪽이다. 기록이 없으면 0개다', async () => {
    await withRollback(async (tx) => {
      const { shop, owner } = await openShop(tx);
      expect(await selectShopActions(tx, shop.shopId, 1)).toEqual({
        rows: [],
        total: 0,
        page: 1,
        pageCount: 1,
      });
      const total = ADMIN_PAGE_SIZE + 2;
      await tx.insert(shopActions).values(
        Array.from({ length: total }, (_, index) => ({
          shopId: shop.shopId,
          actorOwnerId: owner.ownerId,
          actorRole: 'owner',
          action: 'menu.update',
          targetType: 'menu',
          targetId: shop.menuId,
          detail: { index },
          createdAt: new Date(kst('09:00').getTime() + index * 60_000),
        })),
      );
      const indexes = async (page: number) =>
        (await selectShopActions(tx, shop.shopId, page)).rows.map((row) => row.detail.index);
      const newest = Array.from({ length: total }, (_, index) => total - 1 - index);
      expect(await indexes(1)).toEqual(newest.slice(0, ADMIN_PAGE_SIZE));
      expect(await indexes(2)).toEqual([1, 0]);
      expect(await selectShopActions(tx, shop.shopId, 9)).toMatchObject({
        page: 2,
        pageCount: 2,
        total,
      });
    });
  });
});
