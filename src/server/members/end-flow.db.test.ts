// 매니저 켜고 끄기·내보내기·나가기·디자이너 숨기기·운영자가 끊기·계정 탈퇴를 실제 서버 함수로 이어서 본다(S-415, MEMBER-08~12·15·19, 실제 DB).
// 권한 확인과 알림 기록은 진짜를 쓰고, 로그인·요청 시각은 tests/flows/fakes의 가짜를 쓴다. 디자이너 사진이 없어서 Storage는 부르지 않는다

import { asc, eq } from 'drizzle-orm';
import { afterAll, beforeEach, expect, it, vi } from 'vitest';

import { hideDesigner } from '@/app/owner/(console)/settings/designers/actions';
import {
  adminActions,
  notifications,
  owners,
  profiles,
  shopActions,
  shopMembers,
  shops,
} from '@/db/schema';
import { restoreOwner, withdrawOwner } from '@/server/accounts/withdrawal';
import { requireManager, requireMember } from '@/server/auth';

import { createTestDesigner, createTestShop, createTestUser } from '../../../tests/db/fixtures';
import { closeTestDb, describeDb, type TestTx, withRollback } from '../../../tests/db/test-db';
import { dataOf, flow, resetFlow, runAfterTasks, signIn } from '../../../tests/flows/fakes';
import { disconnectMember } from './admin';
import { cancelShopInvite, createShopInvite } from './invites';
import {
  leaveShop,
  listLeftDesigners,
  previewRemoveMember,
  removeMember,
  setMemberManager,
} from './members';

vi.mock('@/db', async () => (await import('../../../tests/flows/fakes')).fakeDb);
vi.mock(
  '@/lib/request-time',
  async () => (await import('../../../tests/flows/fakes')).fakeRequestTime,
);
vi.mock(
  '@/server/supabase/server',
  async () => (await import('../../../tests/flows/fakes')).fakeSupabase,
);
vi.mock('next/headers', async () => (await import('../../../tests/flows/fakes')).fakeNextHeaders);
vi.mock('next/server', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/server')>()),
  ...(await import('../../../tests/flows/fakes')).fakeNextServer,
}));
vi.mock('next/cache', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/cache')>()),
  refresh: () => {},
}));

const NOW = new Date('2026-11-01T12:00:00+09:00');

/** 승인된 샵에 디자이너 민지(계정 연결)와 매니저만인 계정 */
async function setup(tx: TestTx) {
  flow.db = tx;
  flow.now = NOW;
  const shop = await createTestShop(tx, { status: 'approved', name: '샘플 헤어' });
  const { shopId } = shop;
  const [{ ownerId }] = await tx
    .select({ ownerId: shops.ownerId })
    .from(shops)
    .where(eq(shops.id, shopId));
  const minji = await createTestDesigner(tx, shopId, '민지');
  const addStaff = async (staff: { designerId: string | null; isManager: boolean }) => {
    const userId = await createTestUser(tx);
    const [account] = await tx
      .insert(owners)
      .values({ userId, name: '김민지', phone: '000-0000-0000' })
      .returning({ id: owners.id });
    const joinedAt = new Date('2026-10-25T03:00:00Z');
    const [member] = await tx
      .insert(shopMembers)
      .values({
        shopId,
        ownerId: account.id,
        role: 'staff',
        invitedBy: ownerId,
        joinedAt,
        ...staff,
      })
      .returning({ id: shopMembers.id });
    return { userId, memberId: member.id };
  };
  return {
    shopId,
    ownerUserId: shop.createdBy,
    minji,
    designer: await addStaff({ designerId: minji, isManager: false }),
    manager: await addStaff({ designerId: null, isManager: true }),
  };
}

const codeOf = (result: { ok: boolean; error?: { code: string } }) =>
  result.ok ? 'ok' : result.error!.code;

/** 알림함에 남은 알림의 이벤트(오래된 순) */
const eventsOf = async (tx: TestTx, userId: string) =>
  (
    await tx
      .select({ event: notifications.event })
      .from(notifications)
      .where(eq(notifications.userId, userId))
      .orderBy(asc(notifications.createdAt))
  ).map((row) => row.event);

describeDb('내보내기·나가기 흐름 (S-415, 실제 DB)', () => {
  beforeEach(() => {
    resetFlow();
  });
  afterAll(closeTestDb);

  it('매니저·디자이너와 다른 샵 원장님은 매니저 켜기·내보내기·나간 디자이너 보기를 할 수 없다', async () => {
    await withRollback(async (tx) => {
      const { shopId, designer, manager } = await setup(tx);
      const other = await createTestShop(tx, { status: 'approved' });
      const callAll = async () => [
        codeOf(await setMemberManager(shopId, designer.memberId, true)),
        codeOf(await previewRemoveMember(shopId, designer.memberId)),
        codeOf(await removeMember(shopId, designer.memberId, { hideDesigner: false })),
        codeOf(await listLeftDesigners(shopId)),
      ];
      for (const [userId, code] of [
        [manager.userId, 'OWNER_ONLY'],
        [designer.userId, 'OWNER_ONLY'],
        [other.createdBy, 'FORBIDDEN'],
      ]) {
        signIn(userId, 'owner');
        expect(await callAll()).toEqual([code, code, code, code]);
      }
      const rows = await tx
        .select({ isManager: shopMembers.isManager, endedAt: shopMembers.endedAt })
        .from(shopMembers)
        .where(eq(shopMembers.id, designer.memberId));
      expect(rows).toEqual([{ isManager: false, endedAt: null }]);
    });
  });

  it('매니저를 켜면 다음 요청부터 매니저이고 알림이 간다. 내보내면 다음 요청부터 막히고 내보냈다는 알림만 남는다', async () => {
    await withRollback(async (tx) => {
      const { shopId, ownerUserId, designer } = await setup(tx);
      signIn(designer.userId, 'owner');
      expect(codeOf(await requireManager())).toBe('MANAGER_ONLY');

      signIn(ownerUserId, 'owner');
      expect(codeOf(await setMemberManager(shopId, designer.memberId, true))).toBe('ok');
      await runAfterTasks();
      signIn(designer.userId, 'owner');
      expect(codeOf(await requireManager())).toBe('ok');
      expect(await eventsOf(tx, designer.userId)).toEqual(['member.manager_changed']);

      signIn(ownerUserId, 'owner');
      expect(codeOf(await removeMember(shopId, designer.memberId, { hideDesigner: false }))).toBe(
        'ok',
      );
      await runAfterTasks();
      signIn(designer.userId, 'owner');
      expect(codeOf(await requireMember())).toBe('NO_SHOP');
      expect(await eventsOf(tx, designer.userId)).toEqual(['member.removed']);
    });
  });

  it('디자이너가 나가면 원장님에게 알림이 가고 대시보드 안내에 나온다. 원장님은 나갈 수 없다', async () => {
    await withRollback(async (tx) => {
      const { shopId, ownerUserId, minji, designer } = await setup(tx);
      signIn(ownerUserId, 'owner');
      expect(codeOf(await leaveShop())).toBe('OWNER_CANNOT_LEAVE');

      signIn(designer.userId, 'owner');
      expect(codeOf(await leaveShop())).toBe('ok');
      expect(codeOf(await leaveShop())).toBe('NO_SHOP');
      await runAfterTasks();
      expect(await eventsOf(tx, designer.userId)).toEqual([]);

      signIn(ownerUserId, 'owner');
      expect(await eventsOf(tx, ownerUserId)).toEqual(['member.left']);
      expect(await listLeftDesigners(shopId)).toEqual({
        ok: true,
        data: [{ designerId: minji, designerName: '민지', leftAt: NOW }],
      });
    });
  });

  it('디자이너가 탈퇴하면 연결이 끝나고 원장님에게 나갔다는 알림과 안내가 간다. 되살려도 샵이 없는 계정이다(MEMBER-15)', async () => {
    await withRollback(async (tx) => {
      const { shopId, ownerUserId, minji, designer, manager } = await setup(tx);
      signIn(designer.userId, 'owner');
      expect(await withdrawOwner()).toMatchObject({ ok: true, data: { closedSlotCount: 0 } });
      expect(flow.account).toBeNull();
      await runAfterTasks();

      signIn(designer.userId, 'owner');
      expect(codeOf(await requireMember())).toBe('NO_OWNER_ACCOUNT');
      expect(codeOf(await restoreOwner())).toBe('ok');
      expect(codeOf(await requireMember())).toBe('NO_SHOP');

      signIn(ownerUserId, 'owner');
      expect(await eventsOf(tx, ownerUserId)).toEqual(['member.left']);
      expect(dataOf(await listLeftDesigners(shopId))).toEqual([
        { designerId: minji, designerName: '민지', leftAt: NOW },
      ]);
      expect(
        await tx
          .select({ action: shopActions.action, role: shopActions.actorRole })
          .from(shopActions)
          .where(eq(shopActions.shopId, shopId)),
      ).toEqual([{ action: 'member.leave', role: 'designer' }]);
      signIn(manager.userId, 'owner');
      expect(codeOf(await requireManager())).toBe('ok');
    });
  });

  it('원장님이 탈퇴하면 매니저·디자이너의 연결이 모두 끝나고 알림이 간다. 원장님이 되살려도 그 연결은 돌아오지 않는다(MEMBER-15)', async () => {
    await withRollback(async (tx) => {
      const { ownerUserId, designer, manager } = await setup(tx);
      signIn(ownerUserId, 'owner');
      expect(codeOf(await withdrawOwner())).toBe('ok');
      await runAfterTasks();
      for (const { userId } of [designer, manager]) {
        expect(await eventsOf(tx, userId)).toEqual(['member.shop_closed']);
      }

      signIn(ownerUserId, 'owner');
      expect(codeOf(await restoreOwner())).toBe('ok');
      expect(await requireMember()).toMatchObject({ ok: true, data: { role: 'owner' } });
      for (const { userId } of [designer, manager]) {
        signIn(userId, 'owner');
        expect(codeOf(await requireMember())).toBe('NO_SHOP');
      }
    });
  });

  it('운영자가 연결을 끊으면 다음 요청부터 막히고 그 사람과 원장님에게 알림이 간다. 원장님·디자이너·고객 쪽으로 들어온 운영자는 끊을 수 없다', async () => {
    await withRollback(async (tx) => {
      const { shopId, ownerUserId, designer, manager } = await setup(tx);
      const adminId = await createTestUser(tx);
      await tx.update(profiles).set({ isAdmin: true }).where(eq(profiles.id, adminId));
      const disconnect = async () =>
        codeOf(
          await disconnectMember({ shopId, memberId: designer.memberId, reason: '신고 확인' }),
        );
      for (const userId of [ownerUserId, manager.userId, designer.userId]) {
        signIn(userId, 'owner');
        expect(await disconnect()).toBe('FORBIDDEN');
      }
      signIn(adminId, 'customer');
      expect(await disconnect()).toBe('FORBIDDEN');
      signIn(designer.userId, 'owner');
      expect(codeOf(await requireMember())).toBe('ok');

      signIn(adminId, 'admin');
      expect(await disconnect()).toBe('ok');
      expect(await disconnect()).toBe('MEMBER_NOT_FOUND');
      await runAfterTasks();
      signIn(designer.userId, 'owner');
      expect(codeOf(await requireMember())).toBe('NO_SHOP');
      signIn(manager.userId, 'owner');
      expect(codeOf(await requireManager())).toBe('ok');
      expect(await eventsOf(tx, designer.userId)).toEqual(['member.disconnected']);
      expect(await eventsOf(tx, ownerUserId)).toEqual(['member.staff_disconnected']);
      expect(await eventsOf(tx, manager.userId)).toEqual([]);
      const actions = await tx
        .select({ targetId: adminActions.targetId, memo: adminActions.memo })
        .from(adminActions)
        .where(eq(adminActions.adminId, adminId));
      expect(actions).toEqual([{ targetId: designer.memberId, memo: '신고 확인' }]);
    });
  });

  it('원장님이 계정이 연결된 디자이너를 숨기면 그 계정의 연결도 끝나고 알림이 간다. 다른 계정은 그대로다', async () => {
    await withRollback(async (tx) => {
      const { shopId, ownerUserId, minji, designer, manager } = await setup(tx);
      signIn(ownerUserId, 'owner');
      expect(codeOf(await hideDesigner(shopId, minji, 'close'))).toBe('ok');
      await runAfterTasks();
      signIn(designer.userId, 'owner');
      expect(codeOf(await requireMember())).toBe('NO_SHOP');
      expect(await eventsOf(tx, designer.userId)).toEqual(['member.removed']);
      signIn(manager.userId, 'owner');
      expect(codeOf(await requireManager())).toBe('ok');
      expect(await eventsOf(tx, manager.userId)).toEqual([]);
    });
  });

  it('초대·매니저 변경·내보내기·나가기는 한 사람과 그때 역할로 샵 작업 기록에 남는다. 막힌 것과 바뀌지 않은 것은 남지 않는다(MEMBER-18)', async () => {
    await withRollback(async (tx) => {
      const { shopId, ownerUserId, minji, designer, manager } = await setup(tx);
      const seoyeon = await createTestDesigner(tx, shopId, '서연');
      const ownerIdOf = async (userId: string) =>
        (await tx.select({ id: owners.id }).from(owners).where(eq(owners.userId, userId)))[0].id;

      signIn(manager.userId, 'owner');
      expect(codeOf(await setMemberManager(shopId, designer.memberId, true))).toBe('OWNER_ONLY');

      signIn(ownerUserId, 'owner');
      const invite = { designerId: seoyeon, grantManager: false };
      const { inviteId } = dataOf(await createShopInvite(shopId, invite));
      expect(codeOf(await cancelShopInvite(shopId, inviteId))).toBe('ok');
      expect(codeOf(await cancelShopInvite(shopId, inviteId))).toBe('INVITE_CLOSED');
      expect(codeOf(await setMemberManager(shopId, designer.memberId, true))).toBe('ok');
      expect(codeOf(await setMemberManager(shopId, designer.memberId, true))).toBe('ok');
      expect(codeOf(await removeMember(shopId, designer.memberId, { hideDesigner: true }))).toBe(
        'ok',
      );
      signIn(manager.userId, 'owner');
      expect(codeOf(await leaveShop())).toBe('ok');

      const byOwner = { actorOwnerId: await ownerIdOf(ownerUserId), actorRole: 'owner' };
      const toDesigner = { ...byOwner, targetType: 'shop_member', targetId: designer.memberId };
      const toInvite = { ...byOwner, targetType: 'shop_invite', targetId: inviteId };
      const records = await tx
        .select({
          actorOwnerId: shopActions.actorOwnerId,
          actorRole: shopActions.actorRole,
          action: shopActions.action,
          targetType: shopActions.targetType,
          targetId: shopActions.targetId,
          detail: shopActions.detail,
        })
        .from(shopActions)
        .where(eq(shopActions.shopId, shopId));
      expect(records).toHaveLength(6);
      expect(records).toEqual(
        expect.arrayContaining([
          { ...toInvite, action: 'member.invite', detail: invite },
          { ...toInvite, action: 'member.invite_cancel', detail: {} },
          { ...toDesigner, action: 'member.manager', detail: { isManager: true } },
          { ...toDesigner, action: 'member.remove', detail: {} },
          {
            ...byOwner,
            action: 'designer.hide',
            targetType: 'designer',
            targetId: minji,
            detail: {},
          },
          {
            action: 'member.leave',
            targetType: 'shop_member',
            targetId: manager.memberId,
            detail: {},
            actorOwnerId: await ownerIdOf(manager.userId),
            actorRole: 'manager',
          },
        ]),
      );
    });
  });
});
