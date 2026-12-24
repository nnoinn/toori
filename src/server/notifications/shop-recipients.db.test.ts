// 샵 알림 받는 사람 고르기 (S-415, 연결 35, MEMBER-16)를 실제 DB(TEST_DATABASE_URL이 있을 때만)로 본다.

import { asc, eq, inArray } from 'drizzle-orm';
import { afterAll, describe, expect, it } from 'vitest';

import { menus, notifications, owners, shopMembers, shops } from '@/db/schema';
import { insertSlotWindows } from '@/server/slot-windows/store';

import {
  createTestDesigner,
  createTestShop,
  createTestUser,
  designerNamed,
} from '../../../tests/db/fixtures';
import { closeTestDb, describeDb, type TestTx, withRollback } from '../../../tests/db/test-db';
import { notifyShop } from './notify-shop';
import { readShopRecipients, readWindowDesignerIds } from './shop-recipients';

const at = (hm: string) => new Date(`2026-11-01T${hm}:00+09:00`);

/** 승인된 샵과 원장님 계정 */
async function openShop(tx: TestTx) {
  const shop = await createTestShop(tx, { status: 'approved' });
  const [{ ownerId }] = await tx
    .select({ ownerId: shops.ownerId })
    .from(shops)
    .where(eq(shops.id, shop.shopId));
  return { ...shop, ownerId };
}

/** 그 샵에 연결된 서브관리자의 로그인 id */
async function addStaff(
  tx: TestTx,
  shop: { shopId: string; ownerId: string },
  staff: { designerId?: string; isManager?: boolean; ended?: boolean; withdrawn?: boolean },
) {
  const userId = await createTestUser(tx);
  const [account] = await tx
    .insert(owners)
    .values({
      userId,
      name: '김민지',
      phone: '000-0000-0000',
      withdrawnAt: staff.withdrawn ? at('09:00') : null,
    })
    .returning({ id: owners.id });
  await tx.insert(shopMembers).values({
    shopId: shop.shopId,
    ownerId: account.id,
    role: 'staff',
    isManager: staff.isManager ?? false,
    designerId: staff.designerId ?? null,
    invitedBy: shop.ownerId,
    joinedAt: at('08:00'),
    ...(staff.ended
      ? { endedAt: at('09:00'), endReason: 'removed' as const, endedBy: shop.ownerId }
      : {}),
  });
  return userId;
}

/** 디자이너 민지, 디자이너이면서 매니저인 서연, 매니저만인 계정이 있는 샵 */
async function setup(tx: TestTx) {
  const shop = await openShop(tx);
  const minji = await createTestDesigner(tx, shop.shopId, '민지');
  const seoyeon = await createTestDesigner(tx, shop.shopId, '서연', { sortOrder: 1 });
  return {
    shop,
    shopId: shop.shopId,
    minji,
    seoyeon,
    owner: shop.createdBy,
    minjiUser: await addStaff(tx, shop, { designerId: minji }),
    seoyeonUser: await addStaff(tx, shop, { designerId: seoyeon, isManager: true }),
    managerUser: await addStaff(tx, shop, { isManager: true }),
  };
}

/** 받는 사람의 로그인 id(정렬). 같은 사람이 두 번 나오면 두 번 그대로 보인다 */
async function usersFor(tx: TestTx, shopId: string, designerIds: string[]) {
  const rows = await readShopRecipients(tx, { shopId, designerIds });
  return rows.map((row) => row.userId).sort();
}

describeDb('샵 알림 받는 사람 (S-415, 실제 DB)', () => {
  afterAll(closeTestDb);

  describe('readShopRecipients', () => {
    it('매물 알림은 그 디자이너·원장님·매니저에게 한 번씩이고, 디자이너이면서 매니저여도 한 번이다', async () => {
      await withRollback(async (tx) => {
        const base = await setup(tx);
        const { shopId, owner, minji, seoyeon, minjiUser, seoyeonUser, managerUser } = base;
        expect(await usersFor(tx, shopId, [minji])).toEqual(
          [owner, minjiUser, seoyeonUser, managerUser].sort(),
        );
        // 다른 디자이너(민지)에게는 가지 않는다
        expect(await usersFor(tx, shopId, [seoyeon])).toEqual(
          [owner, seoyeonUser, managerUser].sort(),
        );
        // 시간대처럼 디자이너가 여럿이어도 한 번씩
        expect(await usersFor(tx, shopId, [minji, seoyeon])).toEqual(
          [owner, minjiUser, seoyeonUser, managerUser].sort(),
        );
      });
    });

    it('정하지 않음 매물과 샵 전체 알림은 원장님·매니저에게만 간다. 원장님인지 같이 준다', async () => {
      await withRollback(async (tx) => {
        const { shopId, owner, seoyeonUser, managerUser } = await setup(tx);
        const rows = await readShopRecipients(tx, { shopId, designerIds: [] });
        expect(new Map(rows.map((row) => [row.userId, row.isOwner]))).toEqual(
          new Map([
            [owner, true],
            [seoyeonUser, false],
            [managerUser, false],
          ]),
        );
        expect(rows).toHaveLength(3);
      });
    });

    it('연결이 끝났거나 탈퇴한 계정, 다른 샵 계정에는 가지 않는다', async () => {
      await withRollback(async (tx) => {
        const shop = await openShop(tx);
        const jiwoo = await createTestDesigner(tx, shop.shopId, '지우');
        const hana = await createTestDesigner(tx, shop.shopId, '하나', { sortOrder: 1 });
        await addStaff(tx, shop, { designerId: jiwoo, isManager: true, ended: true });
        await addStaff(tx, shop, { designerId: hana, isManager: true, withdrawn: true });
        const other = await setup(tx);

        expect(await usersFor(tx, shop.shopId, [jiwoo, hana, other.minji])).toEqual([
          shop.createdBy,
        ]);
        // 없는 샵이면 아무도 없다
        expect(await usersFor(tx, crypto.randomUUID(), [jiwoo])).toEqual([]);
      });
    });
  });

  it('시간대의 디자이너는 든 서비스의 디자이너를 한 번씩이고, 정하지 않은 서비스는 뺀다', async () => {
    await withRollback(async (tx) => {
      const { shop, shopId, minji, seoyeon } = await setup(tx);
      const added = await tx
        .insert(menus)
        .values(
          ['펌', '염색', '클리닉'].map((name, index) => ({
            shopId,
            serviceType: 'perm' as const,
            name,
            listPrice: 20_000,
            durationMinutes: 60,
            sortOrder: index + 1,
          })),
        )
        .returning({ id: menus.id });
      const menuIds = [shop.menuId, ...added.map((row) => row.id)];
      const names = ['민지', '민지', '서연', null];
      const drafts = [];
      for (const [index, menuId] of menuIds.entries()) {
        drafts.push({
          menuId,
          serviceType: 'cut' as const,
          menuName: `서비스 ${index}`,
          menuDescription: null,
          ...(await designerNamed(tx, shopId, names[index])),
          listPrice: 20_000,
          durationMinutes: 60,
          discountRate: 30 as const,
          salePrice: 14_000,
        });
      }
      const [saved] = await insertSlotWindows(tx, {
        shopId,
        createdBy: shop.createdBy,
        newCustomerOnly: false,
        windows: [
          { start: at('13:00'), end: at('18:00'), publishAt: at('08:00'), status: 'published' },
        ],
        menus: drafts,
      });
      expect((await readWindowDesignerIds(tx, saved.id)).sort()).toEqual([minji, seoyeon].sort());
      expect(await readWindowDesignerIds(tx, crypto.randomUUID())).toEqual([]);
    });
  });

  it('같은 알림을 다시 보내도 받는 사람마다 한 줄이고, 정산 말은 원장님 알림에만 있다', async () => {
    await withRollback(async (tx) => {
      const { shopId, minji, owner, minjiUser, seoyeonUser, managerUser } = await setup(tx);
      const message = {
        event: 'reservation.voided',
        dedupeKey: `reservation.voided:owner:${crypto.randomUUID()}`,
        title: '요청하신 예약 무효를 처리했어요',
        body: '정산에서 빠져요',
        staff: { title: '예약이 무효 처리됐어요', body: '예약번호' },
        url: '/owner',
      };
      await notifyShop(tx as never, { shopId, designerIds: [minji] }, message);
      await notifyShop(tx as never, { shopId, designerIds: [minji] }, message);

      const users = [owner, minjiUser, seoyeonUser, managerUser];
      const rows = await tx
        .select({
          userId: notifications.userId,
          accountType: notifications.accountType,
          payload: notifications.payload,
        })
        .from(notifications)
        .where(inArray(notifications.userId, users))
        .orderBy(asc(notifications.userId));
      expect(rows.map((row) => row.userId).sort()).toEqual([...users].sort());
      for (const row of rows) {
        expect(row.accountType).toBe('owner');
        expect(row.payload).toEqual(
          row.userId === owner
            ? { title: message.title, body: message.body, url: '/owner' }
            : { ...message.staff, url: '/owner' },
        );
      }
    });
  });
});
