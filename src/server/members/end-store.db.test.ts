// 매니저 켜고 끄기와 연결 끝내기 저장 (실제 DB, S-415 연결 34 #898 ③). MEMBER-09~12·14의 DB 쪽을 본다.
// 동시에 누르기는 end-concurrency.db.test.ts, 실제 권한 확인과 알림까지 이은 흐름은 end-flow.db.test.ts가 본다.

import { asc, eq, inArray } from 'drizzle-orm';
import { afterAll, expect, it } from 'vitest';

import {
  adminActions,
  designers,
  menus,
  notifications,
  owners,
  shopMembers,
  shops,
  slots,
} from '@/db/schema';
import { loadAccount } from '@/server/auth/current-account';
import { hideDesignerInDb, previewHideInDb } from '@/server/designers/hide-store';

import {
  createTestCustomer,
  createTestDesigner,
  createTestReservation,
  createTestShop,
  createTestUser,
  testSlot,
} from '../../../tests/db/fixtures';
import { closeTestDb, describeDb, type TestTx, withRollback } from '../../../tests/db/test-db';
import { acceptInviteInDb } from './accept-store';
import {
  disconnectMemberInDb,
  endDesignerMemberInDb,
  endWithdrawnMemberInDb,
  leaveShopInDb,
  previewRemoveInDb,
  removeMemberInDb,
  selectLeftDesigners,
  setMemberManagerInDb,
} from './end-store';
import { insertShopInvite } from './invite-store';
import { newInviteToken } from './invite-token';

const JOINED = new Date('2026-10-25T03:00:00Z');
const NOW = new Date('2026-11-01T12:00:00+09:00');

/** 승인된 샵, 원장님, 디자이너 민지·서연 */
async function setup(tx: TestTx) {
  const shop = await createTestShop(tx, { status: 'approved' });
  const [{ ownerId }] = await tx
    .select({ ownerId: shops.ownerId })
    .from(shops)
    .where(eq(shops.id, shop.shopId));
  const minji = await createTestDesigner(tx, shop.shopId, '민지', { photoPath: 'p/minji.jpg' });
  const seoyeon = await createTestDesigner(tx, shop.shopId, '서연', { sortOrder: 1 });
  return { shop, shopId: shop.shopId, ownerId, ownerUserId: shop.createdBy, minji, seoyeon };
}
type Base = Awaited<ReturnType<typeof setup>>;

/** 그 샵에 연결된 서브관리자. 계정을 넘기면 그 계정으로 연결한다 */
async function addStaff(
  tx: TestTx,
  base: Base,
  staff: { designerId: string | null; isManager?: boolean; joinedAt?: Date },
) {
  const userId = await createTestUser(tx);
  const [owner] = await tx
    .insert(owners)
    .values({ userId, name: '박서연', phone: '000-0000-0000' })
    .returning({ id: owners.id });
  const [member] = await tx
    .insert(shopMembers)
    .values({
      shopId: base.shopId,
      ownerId: owner.id,
      role: 'staff',
      isManager: staff.isManager ?? false,
      designerId: staff.designerId,
      invitedBy: base.ownerId,
      joinedAt: staff.joinedAt ?? JOINED,
    })
    .returning({ id: shopMembers.id });
  return { userId, ownerId: owner.id, memberId: member.id };
}

async function memberOf(tx: TestTx, memberId: string) {
  const [row] = await tx.select().from(shopMembers).where(eq(shopMembers.id, memberId));
  return row;
}

/** 원장님 줄의 연결 id */
async function ownerMemberId(tx: TestTx, ownerId: string) {
  const [row] = await tx
    .select({ id: shopMembers.id })
    .from(shopMembers)
    .where(eq(shopMembers.ownerId, ownerId));
  return row.id;
}

/** 그 샵의 연결·디자이너·메뉴·매물. 막혔을 때 하나도 바뀌지 않았는지 본다 */
async function snapshot(tx: TestTx, shopIds: string[]) {
  return {
    members: await tx
      .select()
      .from(shopMembers)
      .where(inArray(shopMembers.shopId, shopIds))
      .orderBy(asc(shopMembers.id)),
    designers: await tx
      .select()
      .from(designers)
      .where(inArray(designers.shopId, shopIds))
      .orderBy(asc(designers.id)),
    menus: await tx
      .select()
      .from(menus)
      .where(inArray(menus.shopId, shopIds))
      .orderBy(asc(menus.id)),
    slots: await tx
      .select()
      .from(slots)
      .where(inArray(slots.shopId, shopIds))
      .orderBy(asc(slots.id)),
  };
}

let seq = 0;
async function addNotification(
  tx: TestTx,
  userId: string,
  title: string,
  createdAt: Date,
  accountType: 'owner' | 'customer' = 'owner',
) {
  seq += 1;
  await tx.insert(notifications).values({
    userId,
    accountType,
    event: 'test.member_end',
    channel: 'web_push',
    dedupeKey: `test:member_end:${userId}:${seq}`,
    payload: { title, body: '내용', url: '/owner' },
    status: 'no_device',
    createdAt,
  });
}

const titlesOf = async (tx: TestTx, userId: string) =>
  (
    await tx
      .select({ payload: notifications.payload })
      .from(notifications)
      .where(eq(notifications.userId, userId))
      .orderBy(asc(notifications.createdAt))
  ).map((row) => (row.payload as { title: string }).title);

/** 그 운영자의 처리 기록 */
const actionsOf = (tx: TestTx, adminId: string) =>
  tx
    .select({
      action: adminActions.action,
      targetType: adminActions.targetType,
      targetId: adminActions.targetId,
      memo: adminActions.memo,
    })
    .from(adminActions)
    .where(eq(adminActions.adminId, adminId));

const codeOf = (result: { ok: boolean; error?: { code: string } }) =>
  result.ok ? 'ok' : result.error!.code;

describeDb('매니저 켜고 끄기·연결 끝내기 저장 (실제 DB)', () => {
  afterAll(closeTestDb);

  const remove = (
    tx: TestTx,
    base: Base,
    memberId: string,
    choice: Pick<Parameters<typeof removeMemberInDb>[1], 'hideDesigner' | 'listings'>,
    now = NOW,
  ) =>
    removeMemberInDb(tx, {
      shopId: base.shopId,
      memberId,
      ...choice,
      removedBy: { userId: base.ownerUserId, ownerId: base.ownerId },
      now,
    });
  const KEEP_DESIGNER = { hideDesigner: false, listings: undefined };

  it('매니저를 켜고 끄면 다음에 읽는 역할이 바뀐다. 같은 값이면 바뀐 것이 없고, 디자이너 없는 매니저는 끌 수 없다', async () => {
    await withRollback(async (tx) => {
      const base = await setup(tx);
      const { shopId } = base;
      const designer = await addStaff(tx, base, { designerId: base.minji });
      const managerOnly = await addStaff(tx, base, { designerId: null, isManager: true });
      const set = (memberId: string, isManager: boolean) =>
        setMemberManagerInDb(tx, { shopId, memberId, isManager });
      const roleOf = async (userId: string) => (await loadAccount(tx, userId, 'owner'))?.shopRole;

      expect(await set(designer.memberId, true)).toEqual({ ok: true, data: { changed: true } });
      expect(await roleOf(designer.userId)).toBe('manager');
      expect(await set(designer.memberId, true)).toEqual({ ok: true, data: { changed: false } });
      expect(await set(designer.memberId, false)).toEqual({ ok: true, data: { changed: true } });
      expect(await roleOf(designer.userId)).toBe('designer');

      expect(codeOf(await set(managerOnly.memberId, false))).toBe('MANAGER_ONLY_MEMBER');
      expect(await roleOf(managerOnly.userId)).toBe('manager');
    });
  });

  it('다른 샵 연결, 끝난 연결, 원장님 줄, 없는 id는 MEMBER_NOT_FOUND이고 아무것도 바뀌지 않는다', async () => {
    await withRollback(async (tx) => {
      const base = await setup(tx);
      const other = await setup(tx);
      const outsider = await addStaff(tx, other, { designerId: other.minji });
      const gone = await addStaff(tx, base, { designerId: base.minji });
      expect(codeOf(await remove(tx, base, gone.memberId, KEEP_DESIGNER))).toBe('ok');
      const before = await snapshot(tx, [base.shopId, other.shopId]);

      for (const memberId of [
        outsider.memberId,
        gone.memberId,
        await ownerMemberId(tx, base.ownerId),
        crypto.randomUUID(),
      ]) {
        const input = { shopId: base.shopId, memberId };
        expect([
          codeOf(await setMemberManagerInDb(tx, { ...input, isManager: true })),
          codeOf(await previewRemoveInDb(tx, { ...input, now: NOW })),
          codeOf(await remove(tx, base, memberId, { hideDesigner: true, listings: 'close' })),
        ]).toEqual(['MEMBER_NOT_FOUND', 'MEMBER_NOT_FOUND', 'MEMBER_NOT_FOUND']);
      }
      expect(await snapshot(tx, [base.shopId, other.shopId])).toEqual(before);
    });
  });

  it('내보내면 연결이 기록을 남기고 끝나고, 그 연결 동안 받은 원장님 쪽 알림만 지워진다. 디자이너는 그대로 둘 수 있다', async () => {
    await withRollback(async (tx) => {
      const base = await setup(tx);
      const staff = await addStaff(tx, base, { designerId: base.minji });
      const friend = await addStaff(tx, base, { designerId: base.seoyeon });
      const before = new Date(JOINED.getTime() - 1000);
      await addNotification(tx, staff.userId, '예전 샵 알림', before);
      await addNotification(tx, staff.userId, '들어온 순간 알림', JOINED);
      await addNotification(tx, staff.userId, '새 예약', new Date('2026-10-30T03:00:00Z'));
      await addNotification(tx, staff.userId, '고객 쪽 알림', NOW, 'customer');
      await addNotification(tx, friend.userId, '새 예약', new Date('2026-10-30T03:00:00Z'));
      await addNotification(tx, base.ownerUserId, '새 예약', new Date('2026-10-30T03:00:00Z'));

      expect(await remove(tx, base, staff.memberId, KEEP_DESIGNER)).toEqual({
        ok: true,
        data: { photoPath: null, hiddenDesignerId: null },
      });
      expect(await memberOf(tx, staff.memberId)).toMatchObject({
        designerId: base.minji,
        joinedAt: JOINED,
        endedAt: NOW,
        endReason: 'removed',
        endedBy: base.ownerId,
      });
      // 다음 요청부터 샵 없는 원장님 쪽 계정이다
      expect(await loadAccount(tx, staff.userId, 'owner')).toMatchObject({
        ownerId: staff.ownerId,
        shopId: null,
        shopRole: null,
        designer: null,
      });
      expect(await titlesOf(tx, staff.userId)).toEqual(['예전 샵 알림', '고객 쪽 알림']);
      expect(await titlesOf(tx, friend.userId)).toEqual(['새 예약']);
      expect(await titlesOf(tx, base.ownerUserId)).toEqual(['새 예약']);
      expect((await memberOf(tx, friend.memberId)).endedAt).toBeNull();

      const [minji] = await tx.select().from(designers).where(eq(designers.id, base.minji));
      expect(minji).toMatchObject({ hiddenAt: null, photoPath: 'p/minji.jpg' });
      // 원장님이 디자이너를 그대로 두기로 정했으므로 '○○님이 나갔어요' 안내는 나오지 않는다
      expect(await selectLeftDesigners(tx, base.shopId)).toEqual([]);
    });
  });

  it('내보내면서 디자이너도 숨기면 판매 전 매물은 고른 대로, 예약된 매물은 그대로다. 고르지 않으면 아무것도 바뀌지 않는다', async () => {
    await withRollback(async (tx) => {
      const base = await setup(tx);
      const { shopId } = base;
      const staff = await addStaff(tx, base, { designerId: base.minji });
      const { customerId } = await createTestCustomer(tx);
      const minji = { designerId: base.minji, designerName: '민지' };
      const [unsold] = await tx
        .insert(slots)
        .values(testSlot(base.shop, '15:00', '16:00', minji))
        .returning({ id: slots.id });
      const booked = await createTestReservation(
        tx,
        { ...base.shop, ...minji },
        customerId,
        '17:00',
        '18:00',
        'confirmed',
      );
      const input = { shopId, memberId: staff.memberId, now: NOW };
      const counts = await previewHideInDb(tx, { shopId, designerId: base.minji }, NOW);
      expect(counts).toMatchObject({ ok: true, data: { closedSlots: 1, reserved: 1 } });

      const before = await snapshot(tx, [shopId]);
      expect(await previewRemoveInDb(tx, input)).toEqual(counts);
      expect(
        codeOf(await remove(tx, base, staff.memberId, { hideDesigner: true, listings: undefined })),
      ).toBe('INVALID_INPUT');
      expect(await snapshot(tx, [shopId])).toEqual(before);

      expect(
        await remove(tx, base, staff.memberId, { hideDesigner: true, listings: 'close' }),
      ).toEqual({ ok: true, data: { photoPath: 'p/minji.jpg', hiddenDesignerId: base.minji } });
      const states = await tx
        .select({ id: slots.id, status: slots.status, reason: slots.closeReason })
        .from(slots)
        .where(inArray(slots.id, [unsold.id, booked.slot.id]))
        .orderBy(asc(slots.startAt));
      expect(states).toEqual([
        { id: unsold.id, status: 'closed', reason: 'designer_hidden' },
        { id: booked.slot.id, status: 'reserved', reason: null },
      ]);
      const [designer] = await tx.select().from(designers).where(eq(designers.id, base.minji));
      expect(designer).toMatchObject({ hiddenAt: NOW, photoPath: null });
      expect(await memberOf(tx, staff.memberId)).toMatchObject({
        endReason: 'removed',
        endedAt: NOW,
      });
    });
  });

  it('판매 전 매물이 없으면 고르지 않아도 같이 숨기고, 같이 숨길 디자이너가 없으면(매니저만, 이미 숨김) 연결만 끝낸다', async () => {
    await withRollback(async (tx) => {
      const base = await setup(tx);
      const { shopId } = base;
      const minji = await addStaff(tx, base, { designerId: base.minji });
      const managerOnly = await addStaff(tx, base, { designerId: null, isManager: true });
      const seoyeon = await addStaff(tx, base, { designerId: base.seoyeon });
      const hiddenBefore = new Date('2026-10-31T03:00:00Z');
      await tx
        .update(designers)
        .set({ hiddenAt: hiddenBefore })
        .where(eq(designers.id, base.seoyeon));
      const hiddenAt = async (designerId: string) =>
        (await tx.select().from(designers).where(eq(designers.id, designerId)))[0].hiddenAt;
      const HIDE = { hideDesigner: true, listings: undefined };

      for (const staff of [managerOnly, seoyeon]) {
        const input = { shopId, memberId: staff.memberId, now: NOW };
        expect(await previewRemoveInDb(tx, input)).toEqual({ ok: true, data: null });
        expect(await remove(tx, base, staff.memberId, HIDE)).toEqual({
          ok: true,
          data: { photoPath: null, hiddenDesignerId: null },
        });
        expect((await memberOf(tx, staff.memberId)).endReason).toBe('removed');
      }
      expect(await hiddenAt(base.seoyeon)).toEqual(hiddenBefore);
      expect(await hiddenAt(base.minji)).toBeNull();

      expect(codeOf(await remove(tx, base, minji.memberId, HIDE))).toBe('ok');
      expect(await hiddenAt(base.minji)).toEqual(NOW);
    });
  });

  it('나가면 본인이 끝낸 것으로 남고 디자이너·매물은 그대로다. 두 번째는 NO_SHOP이고, 원장님은 이 함수로 끝낼 수 없다', async () => {
    await withRollback(async (tx) => {
      const base = await setup(tx);
      const { shopId } = base;
      const staff = await addStaff(tx, base, { designerId: base.minji });
      await tx
        .insert(slots)
        .values(
          testSlot(base.shop, '15:00', '16:00', { designerId: base.minji, designerName: '민지' }),
        );
      await addNotification(tx, staff.userId, '새 예약', new Date('2026-10-30T03:00:00Z'));
      const before = await snapshot(tx, [shopId]);

      const leave = (ownerId: string) => leaveShopInDb(tx, { shopId, ownerId, now: NOW });
      expect(codeOf(await leave(base.ownerId))).toBe('NO_SHOP');
      expect(await leave(staff.ownerId)).toEqual({ ok: true, data: { memberId: staff.memberId } });
      expect(await memberOf(tx, staff.memberId)).toMatchObject({
        endedAt: NOW,
        endReason: 'left',
        endedBy: staff.ownerId,
      });
      expect(await titlesOf(tx, staff.userId)).toEqual([]);
      // 연결 말고는(디자이너·메뉴·매물) 그대로다
      expect({ ...(await snapshot(tx, [shopId])), members: [] }).toEqual({
        ...before,
        members: [],
      });
      expect(codeOf(await leave(staff.ownerId))).toBe('NO_SHOP');
    });
  });

  it('나간 디자이너는 숨기거나, 새로 들어오거나, 그 뒤 내보내기 전까지만 안내한다. 다시 들어온 연결은 새 줄이다', async () => {
    await withRollback(async (tx) => {
      const base = await setup(tx);
      const other = await setup(tx);
      const { shopId } = base;
      const minji = await addStaff(tx, base, { designerId: base.minji });
      const seoyeon = await addStaff(tx, base, { designerId: base.seoyeon });
      const managerOnly = await addStaff(tx, base, { designerId: null, isManager: true });
      const earlier = new Date(NOW.getTime() - 60_000);
      const left = () => selectLeftDesigners(tx, shopId);
      expect(await left()).toEqual([]);

      await leaveShopInDb(tx, { shopId, ownerId: minji.ownerId, now: NOW });
      await leaveShopInDb(tx, { shopId, ownerId: seoyeon.ownerId, now: earlier });
      await leaveShopInDb(tx, { shopId, ownerId: managerOnly.ownerId, now: earlier });
      expect(await left()).toEqual([
        { designerId: base.seoyeon, designerName: '서연', leftAt: earlier },
        { designerId: base.minji, designerName: '민지', leftAt: NOW },
      ]);
      expect(await selectLeftDesigners(tx, other.shopId)).toEqual([]);

      // 서연은 숨긴다
      const hide = { shopId, designerId: base.seoyeon, hiddenBy: base.ownerUserId, now: NOW };
      expect(codeOf(await hideDesignerInDb(tx, { ...hide, listings: 'close' }))).toBe('ok');
      expect((await left()).map((row) => row.designerName)).toEqual(['민지']);

      // 민지는 새 링크로 다시 들어온다
      const { tokenHash } = newInviteToken();
      await insertShopInvite(tx, {
        shopId,
        designerId: base.minji,
        grantManager: false,
        createdBy: base.ownerId,
        tokenHash,
        now: NOW,
      });
      const later = new Date(NOW.getTime() + 60_000);
      const again = await acceptInviteInDb(tx, {
        tokenHash,
        userId: minji.userId,
        newAccount: null,
        now: later,
      });
      if (!again.ok) throw new Error(again.error.code);
      expect(await left()).toEqual([]);
      expect(again.data.memberId).not.toBe(minji.memberId);
      expect(await memberOf(tx, minji.memberId)).toMatchObject({
        endReason: 'left',
        endedAt: NOW,
      });

      // 그 뒤 원장님이 디자이너를 그대로 두고 내보냈으면 이미 정한 것이라 다시 묻지 않는다
      const last = new Date(later.getTime() + 60_000);
      expect(codeOf(await remove(tx, base, again.data.memberId, KEEP_DESIGNER, last))).toBe('ok');
      expect(await left()).toEqual([]);
    });
  });

  it('계정을 탈퇴한 디자이너도 나간 디자이너처럼 안내한다(MEMBER-15). 원장님·다른 샵 계정과 이미 끝난 연결은 끝내지 않는다', async () => {
    await withRollback(async (tx) => {
      const base = await setup(tx);
      const { shopId } = base;
      const minji = await addStaff(tx, base, { designerId: base.minji });
      const other = await setup(tx);
      const end = (ownerId: string) => endWithdrawnMemberInDb(tx, { shopId, ownerId, now: NOW });
      expect(await end(base.ownerId)).toBeNull();
      expect(await end(other.ownerId)).toBeNull();
      expect(await end(minji.ownerId)).toBe(minji.memberId);
      expect(await end(minji.ownerId)).toBeNull();
      expect(await selectLeftDesigners(tx, shopId)).toEqual([
        { designerId: base.minji, designerName: '민지', leftAt: NOW },
      ]);
    });
  });

  it('운영자가 끊으면 끝낸 계정 없이 끝나고 처리 기록이 남는다. 그 연결 동안 받은 알림만 지워지고 디자이너·매물은 그대로다', async () => {
    await withRollback(async (tx) => {
      const base = await setup(tx);
      const adminId = await createTestUser(tx);
      const staff = await addStaff(tx, base, { designerId: base.minji, isManager: true });
      const friend = await addStaff(tx, base, { designerId: base.seoyeon });
      await addNotification(tx, staff.userId, '예전 샵 알림', new Date(JOINED.getTime() - 1000));
      await addNotification(tx, staff.userId, '새 예약', JOINED);
      const before = await snapshot(tx, [base.shopId]);

      const disconnect = () =>
        disconnectMemberInDb(tx, {
          shopId: base.shopId,
          memberId: staff.memberId,
          adminId,
          reason: '신고 확인',
          now: NOW,
        });
      expect(await disconnect()).toEqual({ ok: true, data: null });
      expect(await memberOf(tx, staff.memberId)).toMatchObject({
        designerId: base.minji,
        isManager: true,
        endedAt: NOW,
        endReason: 'admin',
        endedBy: null,
      });
      expect((await memberOf(tx, friend.memberId)).endedAt).toBeNull();
      // 다음 요청부터 샵 없는 원장님 쪽 계정이다
      expect(await loadAccount(tx, staff.userId, 'owner')).toMatchObject({
        ownerId: staff.ownerId,
        shopId: null,
        shopRole: null,
      });
      expect(await titlesOf(tx, staff.userId)).toEqual(['예전 샵 알림']);
      const after = await snapshot(tx, [base.shopId]);
      expect([after.designers, after.menus, after.slots]).toEqual([
        before.designers,
        before.menus,
        before.slots,
      ]);
      // 본인이 나간 것이 아니라서 '○○님이 나갔어요' 안내에는 나오지 않는다
      expect(await selectLeftDesigners(tx, base.shopId)).toEqual([]);

      // 한 번 더 눌러도 바뀌는 것이 없고 기록도 하나뿐이다
      expect(codeOf(await disconnect())).toBe('MEMBER_NOT_FOUND');
      expect(await actionsOf(tx, adminId)).toEqual([
        {
          action: 'shop_member.disconnect',
          targetType: 'shop_member',
          targetId: staff.memberId,
          memo: '신고 확인',
        },
      ]);
    });
  });

  it('운영자도 다른 샵 연결, 끝난 연결, 원장님 줄, 없는 id는 끊을 수 없고 처리 기록도 남지 않는다', async () => {
    await withRollback(async (tx) => {
      const base = await setup(tx);
      const other = await setup(tx);
      const adminId = await createTestUser(tx);
      const outsider = await addStaff(tx, other, { designerId: other.minji });
      const gone = await addStaff(tx, base, { designerId: base.minji });
      expect(codeOf(await remove(tx, base, gone.memberId, KEEP_DESIGNER))).toBe('ok');
      const before = await snapshot(tx, [base.shopId, other.shopId]);

      for (const memberId of [
        outsider.memberId,
        gone.memberId,
        await ownerMemberId(tx, base.ownerId),
        crypto.randomUUID(),
      ]) {
        const result = await disconnectMemberInDb(tx, {
          shopId: base.shopId,
          memberId,
          adminId,
          reason: '신고 확인',
          now: NOW,
        });
        expect(codeOf(result)).toBe('MEMBER_NOT_FOUND');
      }
      expect(await snapshot(tx, [base.shopId, other.shopId])).toEqual(before);
      expect(await actionsOf(tx, adminId)).toEqual([]);
    });
  });

  it('디자이너를 숨기면서 부르면 그 디자이너의 연결만 끝나고, 연결된 계정이 없으면 null이다', async () => {
    await withRollback(async (tx) => {
      const base = await setup(tx);
      const { shopId } = base;
      const minji = await addStaff(tx, base, { designerId: base.minji, isManager: true });
      const friend = await addStaff(tx, base, { designerId: null, isManager: true });
      const end = (designerId: string) =>
        endDesignerMemberInDb(tx, { shopId, designerId, endedBy: base.ownerId, now: NOW });

      expect(await end(base.seoyeon)).toBeNull();
      expect(await end(base.minji)).toBe(minji.memberId);
      expect(await memberOf(tx, minji.memberId)).toMatchObject({
        endReason: 'removed',
        endedBy: base.ownerId,
        endedAt: NOW,
      });
      expect(await end(base.minji)).toBeNull();
      expect((await memberOf(tx, friend.memberId)).endedAt).toBeNull();
    });
  });

  it('들어온 시각보다 이른 시각에 끝내도 끝난 시각은 들어온 시각보다 앞서지 않는다', async () => {
    await withRollback(async (tx) => {
      const base = await setup(tx);
      const joinedAt = new Date(NOW.getTime() + 500);
      const staff = await addStaff(tx, base, { designerId: base.minji, joinedAt });
      expect(codeOf(await remove(tx, base, staff.memberId, KEEP_DESIGNER))).toBe('ok');
      expect((await memberOf(tx, staff.memberId)).endedAt).toEqual(joinedAt);
    });
  });
});
