// 샵 연결·초대 링크·샵 작업 기록 ③(S-415, 마이그레이션 0037, #793)을 실제 DB(TEST_DATABASE_URL이 있을 때만)로 확인한다.
// - 샵을 만들면 원장님 연결이 같이 생기고, 지금 샵 옮기기는 탈퇴한 샵을 끝난 줄로 만든다
// - 끝나지 않은 연결 기준 한 계정에 연결 하나, 한 샵에 원장님 하나, 한 디자이너에 계정 하나(MEMBER-02·05의 DB 몫)
// - 계정마다 고르는 권한 네 칸(0048, #1197): 비어 있으면 기본값, 원장님은 늘 비우고 매니저는 샵 전체 예약 칸을 비운다
// - 끝난 연결은 고치거나 지울 수 없고, 연결·작업 기록은 샵을 지울 때만 같이 지워진다
// - 초대 링크: 한 디자이너·한 샵의 매니저만 링크는 열린 것이 하나. 샵 작업 기록은 고치기·지우기·비우기를 막는다
// - 같은 알림 막기는 받는 계정마다(같은 키라도 받는 사람이 다르면 한 줄씩)

import { and, eq, inArray, isNull, sql } from 'drizzle-orm';
import { afterAll, expect, it } from 'vitest';

import {
  designers,
  menus,
  notifications,
  owners,
  shopActions,
  shopInvites,
  shopMembers,
  shops,
  termsAgreements,
} from '@/db/schema';

import { createTestShop, createTestUser } from '../../tests/db/fixtures';
import {
  closeTestDb,
  describeDb,
  type TestTx,
  violatedConstraint,
  withRollback,
} from '../../tests/db/test-db';

const HASH = (c: string) => c.repeat(64);
const AT = new Date('2026-12-01T10:00:00+09:00');
// 들어온 시각(기본값 now(), 트랜잭션 시작 시각)보다 늦은 끝난 시각
const LATER = () => new Date(Date.now() + 60_000);

/** savepoint 안에서 돌려 막혔으면 오류 문구, 통과했으면 null. 바깥 트랜잭션은 계속 쓸 수 있다 */
async function blockedMessage(tx: TestTx, run: (t: TestTx) => Promise<unknown>) {
  try {
    await tx.transaction(async (t) => {
      await run(t);
    });
    return null;
  } catch (error) {
    const cause = (error as { cause?: unknown }).cause ?? error;
    return String((cause as { message?: string }).message ?? cause);
  }
}

/** 샵 없는 원장님 쪽 계정(초대받을 사람) */
async function addOwnerAccount(tx: TestTx) {
  const userId = await createTestUser(tx);
  const [owner] = await tx
    .insert(owners)
    .values({ userId, name: '테스트 디자이너', phone: '000-0000-0000' })
    .returning({ id: owners.id });
  return owner.id;
}

async function ownerIdOf(tx: TestTx, shopId: string) {
  const [row] = await tx.select({ ownerId: shops.ownerId }).from(shops).where(eq(shops.id, shopId));
  return row.ownerId;
}

async function addDesigner(tx: TestTx, shopId: string, name = '민지') {
  const [row] = await tx
    .insert(designers)
    .values({ shopId, name, sortOrder: 0 })
    .returning({ id: designers.id });
  return row.id;
}

function membersOf(tx: TestTx, shopId: string) {
  return tx
    .select()
    .from(shopMembers)
    .where(eq(shopMembers.shopId, shopId))
    .orderBy(shopMembers.joinedAt);
}

/** 샵 하나와 원장님, 디자이너 한 명, 초대받을 계정 하나 */
async function setup(tx: TestTx) {
  const shop = await createTestShop(tx, { status: 'approved' });
  const ownerId = await ownerIdOf(tx, shop.shopId);
  const designerId = await addDesigner(tx, shop.shopId);
  const staffId = await addOwnerAccount(tx);
  return { shop, ownerId, designerId, staffId };
}

describeDb('샵 연결·초대 링크·샵 작업 기록 (실제 DB)', () => {
  afterAll(closeTestDb);

  it('샵을 만들면 원장님 연결이 같이 생긴다(탈퇴 상태로 만든 샵은 끝난 줄)', async () => {
    await withRollback(async (tx) => {
      const shop = await createTestShop(tx, { status: 'pending' });
      const ownerId = await ownerIdOf(tx, shop.shopId);
      const [created] = await tx
        .select({ createdAt: shops.createdAt })
        .from(shops)
        .where(eq(shops.id, shop.shopId));
      expect(await membersOf(tx, shop.shopId)).toMatchObject([
        {
          ownerId,
          role: 'owner',
          isManager: false,
          designerId: null,
          invitedBy: null,
          joinedAt: created.createdAt,
          endedAt: null,
          endReason: null,
          endedBy: null,
        },
      ]);

      const withdrawn = await createTestShop(tx, { status: 'withdrawn' });
      const withdrawnOwner = await ownerIdOf(tx, withdrawn.shopId);
      expect(await membersOf(tx, withdrawn.shopId)).toMatchObject([
        { ownerId: withdrawnOwner, role: 'owner', endReason: 'withdrawn', endedBy: withdrawnOwner },
      ]);
    });
  });

  it('지금 샵 옮기기: 연결이 없는 샵마다 원장님 줄을 만들고, 탈퇴한 샵은 원장님 탈퇴 시각에 끝난 줄이다', async () => {
    await withRollback(async (tx) => {
      // 마이그레이션 전에 있던 샵처럼 원장님 줄이 없게 만든다. 이 트랜잭션에서만 트리거를 건너뛰고 지운다(되돌린다)
      const approved = await createTestShop(tx, { status: 'approved' });
      const rejected = await createTestShop(tx, { status: 'rejected', rejectionReason: '서류' });
      const withdrawn = await createTestShop(tx, {
        status: 'withdrawn',
        createdAt: new Date('2026-11-01T10:00:00+09:00'),
      });
      const justCreated = await createTestShop(tx, { status: 'withdrawn' });
      const withdrawnOwner = await ownerIdOf(tx, withdrawn.shopId);
      await tx
        .update(owners)
        .set({ withdrawnAt: AT })
        .where(inArray(owners.id, [withdrawnOwner, await ownerIdOf(tx, justCreated.shopId)]));
      const shopIds = [approved, rejected, withdrawn, justCreated].map((shop) => shop.shopId);
      await tx.execute(sql`set local session_replication_role = replica`);
      await tx.delete(shopMembers).where(inArray(shopMembers.shopId, shopIds));
      await tx.execute(sql`set local session_replication_role = origin`);
      expect(await membersOf(tx, approved.shopId)).toEqual([]);

      await tx.execute(sql`select "shop_members_backfill_owners"()`);
      await tx.execute(sql`select "shop_members_backfill_owners"()`);

      expect(await membersOf(tx, approved.shopId)).toMatchObject([
        { ownerId: await ownerIdOf(tx, approved.shopId), role: 'owner', endedAt: null },
      ]);
      expect(await membersOf(tx, rejected.shopId)).toMatchObject([
        { role: 'owner', endedAt: null },
      ]);
      expect(await membersOf(tx, withdrawn.shopId)).toMatchObject([
        {
          ownerId: withdrawnOwner,
          joinedAt: new Date('2026-11-01T10:00:00+09:00'),
          endedAt: AT,
          endReason: 'withdrawn',
          endedBy: withdrawnOwner,
        },
      ]);
      // 탈퇴 시각이 샵을 만든 시각보다 앞서면(테스트 데이터) 끝난 시각은 들어온 시각이다
      const [ended] = await membersOf(tx, justCreated.shopId);
      expect(ended.endReason).toBe('withdrawn');
      expect(ended.endedAt).toEqual(ended.joinedAt);
      expect(await membersOf(tx, justCreated.shopId)).toHaveLength(1);
    });
  });

  it('옮기기 함수는 Supabase API로 부르지 못한다(PUBLIC 실행 권한 없음)', async () => {
    await withRollback(async (tx) => {
      const [row] = await tx.execute<{ acl: string[] | null }>(
        sql`select proacl::text[] as acl from pg_proc where proname = 'shop_members_backfill_owners'`,
      );
      // PUBLIC 권한은 '=X/소유자'처럼 '='로 시작한다. 권한을 한 번도 바꾸지 않았으면 null(= PUBLIC 실행 가능)이다
      expect(row.acl).not.toBeNull();
      expect(row.acl?.filter((entry) => entry.startsWith('='))).toEqual([]);
    });
  });

  it('원장님·서브관리자 줄의 모양과 끝난 줄의 모양을 DB가 막는다', async () => {
    await withRollback(async (tx) => {
      const { shop, ownerId, designerId, staffId } = await setup(tx);
      const staff = (values: Partial<typeof shopMembers.$inferInsert> = {}) =>
        violatedConstraint(tx, (t) =>
          t.insert(shopMembers).values({
            shopId: shop.shopId,
            ownerId: staffId,
            role: 'staff',
            designerId,
            invitedBy: ownerId,
            ...values,
          }),
        );

      // 원장님 줄은 매니저·디자이너·초대한 사람이 없다
      expect(await staff({ role: 'owner' })).toBe('shop_members_owner_check');
      // 서브관리자는 초대한 사람이 있고, 매니저이거나 디자이너가 있다
      expect(await staff({ invitedBy: null })).toBe('shop_members_staff_check');
      expect(await staff({ designerId: null, isManager: false })).toBe('shop_members_staff_check');
      expect(await staff({ role: 'designer' })).toBe('shop_members_role_check');
      // 끝난 시각·이유·끝낸 사람
      expect(await staff({ endReason: 'removed', endedBy: ownerId })).toBe(
        'shop_members_ended_check',
      );
      expect(await staff({ endedAt: LATER(), endReason: 'removed' })).toBe(
        'shop_members_ended_by_check',
      );
      expect(await staff({ endedAt: LATER(), endReason: 'admin', endedBy: ownerId })).toBe(
        'shop_members_ended_by_check',
      );
      expect(await staff({ endedAt: LATER(), endReason: 'fired', endedBy: ownerId })).toBe(
        'shop_members_end_reason_check',
      );
      expect(
        await staff({
          joinedAt: AT,
          endedAt: new Date(AT.getTime() - 1000),
          endReason: 'left',
          endedBy: staffId,
        }),
      ).toBe('shop_members_ended_at_check');

      // 다른 샵 디자이너는 고를 수 없다
      const other = await createTestShop(tx, { status: 'approved' });
      const otherDesigner = await addDesigner(tx, other.shopId);
      expect(await staff({ designerId: otherDesigner })).toBe('shop_members_shop_designer_fk');

      // 매니저만(디자이너 없음), 디자이너만, 둘 다, 운영자가 끊은 줄 모두 된다(계정·디자이너는 따로)
      expect(
        await staff({ ownerId: await addOwnerAccount(tx), designerId: null, isManager: true }),
      ).toBeUndefined();
      expect(await staff({ ownerId: await addOwnerAccount(tx) })).toBeUndefined();
      expect(
        await staff({
          ownerId: await addOwnerAccount(tx),
          designerId: await addDesigner(tx, shop.shopId, '수아'),
          isManager: true,
        }),
      ).toBeUndefined();
      expect(
        await staff({ joinedAt: AT, endedAt: AT, endReason: 'admin', endedBy: null }),
      ).toBeUndefined();
    });
  });

  it('끝나지 않은 연결은 한 계정에 하나, 한 샵에 원장님 하나, 한 디자이너에 하나다. 끝나면 다시 연결할 수 있다', async () => {
    await withRollback(async (tx) => {
      const { shop, ownerId, designerId, staffId } = await setup(tx);
      const [joined] = await tx
        .insert(shopMembers)
        .values({
          shopId: shop.shopId,
          ownerId: staffId,
          role: 'staff',
          designerId,
          invitedBy: ownerId,
        })
        .returning({ id: shopMembers.id });

      // 같은 계정이 다른 샵에 또 연결될 수 없다
      const other = await createTestShop(tx, { status: 'approved' });
      const otherOwner = await ownerIdOf(tx, other.shopId);
      expect(
        await violatedConstraint(tx, (t) =>
          t.insert(shopMembers).values({
            shopId: other.shopId,
            ownerId: staffId,
            role: 'staff',
            isManager: true,
            invitedBy: otherOwner,
          }),
        ),
      ).toBe('shop_members_owner_id_active_unique');
      // 원장님 계정도 다른 샵 서브관리자가 될 수 없다(원장님 줄이 끝나지 않았다)
      expect(
        await violatedConstraint(tx, (t) =>
          t.insert(shopMembers).values({
            shopId: other.shopId,
            ownerId,
            role: 'staff',
            isManager: true,
            invitedBy: otherOwner,
          }),
        ),
      ).toBe('shop_members_owner_id_active_unique');
      // 한 샵에 원장님 하나
      const second = await addOwnerAccount(tx);
      expect(
        await violatedConstraint(tx, (t) =>
          t.insert(shopMembers).values({ shopId: shop.shopId, ownerId: second, role: 'owner' }),
        ),
      ).toBe('shop_members_shop_owner_active_unique');
      // 한 디자이너에 계정 하나
      expect(
        await violatedConstraint(tx, (t) =>
          t.insert(shopMembers).values({
            shopId: shop.shopId,
            ownerId: second,
            role: 'staff',
            designerId,
            invitedBy: ownerId,
          }),
        ),
      ).toBe('shop_members_designer_id_active_unique');

      // 내보내면 그 디자이너에 다른 계정을, 그 계정은 다른 샵에 연결할 수 있다
      await tx
        .update(shopMembers)
        .set({ endedAt: LATER(), endReason: 'removed', endedBy: ownerId })
        .where(eq(shopMembers.id, joined.id));
      expect(
        await violatedConstraint(tx, (t) =>
          t.insert(shopMembers).values({
            shopId: shop.shopId,
            ownerId: second,
            role: 'staff',
            designerId,
            invitedBy: ownerId,
          }),
        ),
      ).toBeUndefined();
      expect(
        await violatedConstraint(tx, (t) =>
          t.insert(shopMembers).values({
            shopId: other.shopId,
            ownerId: staffId,
            role: 'staff',
            isManager: true,
            invitedBy: otherOwner,
          }),
        ),
      ).toBeUndefined();
    });
  });

  it('계정마다 고르는 권한: 처음에는 비어 있고, 원장님은 고를 수 없고, 매니저는 샵 전체 예약을 고르지 않는다', async () => {
    await withRollback(async (tx) => {
      const { shop, ownerId, designerId, staffId } = await setup(tx);
      const [designer] = await tx
        .insert(shopMembers)
        .values({
          shopId: shop.shopId,
          ownerId: staffId,
          role: 'staff',
          designerId,
          invitedBy: ownerId,
        })
        .returning({ id: shopMembers.id });
      const byDesigner = eq(shopMembers.id, designer.id);
      const byOwner = and(eq(shopMembers.shopId, shop.shopId), eq(shopMembers.role, 'owner'));
      const change = (where: typeof byOwner, values: Partial<typeof shopMembers.$inferInsert>) =>
        violatedConstraint(tx, (t) => t.update(shopMembers).set(values).where(where));

      // 새로 생긴 원장님·디자이너 줄은 네 칸이 비어 있다(역할의 기본값)
      const unset = {
        canViewSettlements: null,
        canCancelReservations: null,
        canViewAllReservations: null,
        canEditMenus: null,
      };
      expect(await membersOf(tx, shop.shopId)).toMatchObject([unset, unset]);

      // 원장님 줄은 켜기도 끄기도 막는다
      for (const permission of Object.keys(unset)) {
        for (const value of [true, false]) {
          expect(await change(byOwner, { [permission]: value }), `${permission} ${value}`).toBe(
            'shop_members_owner_permissions_check',
          );
        }
      }

      // 디자이너는 네 가지를 모두 켜거나 끌 수 있다
      for (const value of [false, true]) {
        const chosen = {
          canViewSettlements: value,
          canCancelReservations: value,
          canViewAllReservations: value,
          canEditMenus: value,
        };
        expect(await change(byDesigner, chosen)).toBeUndefined();
        const [saved] = await tx.select().from(shopMembers).where(byDesigner);
        expect(saved).toMatchObject(chosen);
      }

      // 샵 전체 예약을 고른 채로는 매니저가 될 수 없고, 같은 저장에서 비우면 된다
      expect(await change(byDesigner, { isManager: true })).toBe(
        'shop_members_manager_permissions_check',
      );
      expect(await change(byDesigner, { isManager: true, ...unset })).toBeUndefined();
      for (const value of [true, false]) {
        expect(await change(byDesigner, { canViewAllReservations: value })).toBe(
          'shop_members_manager_permissions_check',
        );
      }
      // 매니저도 나머지 세 가지는 고른다
      expect(
        await change(byDesigner, {
          canViewSettlements: true,
          canCancelReservations: false,
          canEditMenus: false,
        }),
      ).toBeUndefined();

      // 끝난 연결의 권한은 고칠 수 없다
      await tx
        .update(shopMembers)
        .set({ endedAt: LATER(), endReason: 'left', endedBy: staffId })
        .where(byDesigner);
      expect(
        await blockedMessage(tx, (t) =>
          t.update(shopMembers).set({ canEditMenus: true }).where(byDesigner),
        ),
      ).toContain('끝난 샵 연결은 고칠 수 없어요');
    });
  });

  it('연결은 끝내기와 매니저만 고치고, 끝난 줄은 고치지 않는다. 지우기는 샵을 지울 때 같이 지워질 때만이다', async () => {
    await withRollback(async (tx) => {
      const { shop, ownerId, designerId, staffId } = await setup(tx);
      const [row] = await tx
        .insert(shopMembers)
        .values({
          shopId: shop.shopId,
          ownerId: staffId,
          role: 'staff',
          designerId,
          invitedBy: ownerId,
        })
        .returning({ id: shopMembers.id });
      const byId = eq(shopMembers.id, row.id);

      expect(
        await blockedMessage(tx, (t) => t.update(shopMembers).set({ isManager: true }).where(byId)),
      ).toBeNull();
      const onlyEndAndManager = '샵 연결은 끝내기와 매니저만 고칠 수 있어요';
      expect(
        await blockedMessage(tx, (t) =>
          t.update(shopMembers).set({ designerId: null }).where(byId),
        ),
      ).toContain(onlyEndAndManager);
      expect(
        await blockedMessage(tx, (t) => t.update(shopMembers).set({ joinedAt: AT }).where(byId)),
      ).toContain(onlyEndAndManager);
      expect(await blockedMessage(tx, (t) => t.delete(shopMembers).where(byId))).toContain(
        '샵 연결은 지울 수 없어요',
      );

      await tx
        .update(shopMembers)
        .set({ endedAt: LATER(), endReason: 'left', endedBy: staffId })
        .where(byId);
      expect(
        await blockedMessage(tx, (t) =>
          t.update(shopMembers).set({ isManager: false }).where(byId),
        ),
      ).toContain('끝난 샵 연결은 고칠 수 없어요');

      // 시드·테스트 정리처럼 샵을 지우면 연결·초대·작업 기록이 같이 지워진다
      await tx.insert(shopInvites).values({
        shopId: shop.shopId,
        tokenHash: HASH('a'),
        designerId,
        createdBy: ownerId,
        expiresAt: new Date(Date.now() + 86_400_000),
      });
      await tx.insert(shopActions).values({
        shopId: shop.shopId,
        actorOwnerId: ownerId,
        actorRole: 'owner',
        action: 'member.invite',
        targetType: 'designer',
        targetId: designerId,
      });
      await tx.delete(menus).where(eq(menus.shopId, shop.shopId));
      await tx.delete(designers).where(eq(designers.shopId, shop.shopId));
      await tx.delete(shops).where(eq(shops.id, shop.shopId));
      expect(await membersOf(tx, shop.shopId)).toEqual([]);
      expect(
        await tx.select().from(shopInvites).where(eq(shopInvites.shopId, shop.shopId)),
      ).toEqual([]);
      expect(
        await tx.select().from(shopActions).where(eq(shopActions.shopId, shop.shopId)),
      ).toEqual([]);
    });
  });

  it('초대 링크: 모양을 DB가 막고, 한 디자이너·한 샵의 매니저만 링크는 열린 것이 하나다', async () => {
    await withRollback(async (tx) => {
      const { shop, ownerId, designerId, staffId } = await setup(tx);
      const tomorrow = new Date(Date.now() + 86_400_000);
      const invite = (values: Partial<typeof shopInvites.$inferInsert> = {}) =>
        violatedConstraint(tx, (t) =>
          t.insert(shopInvites).values({
            shopId: shop.shopId,
            tokenHash: HASH('b'),
            designerId,
            createdBy: ownerId,
            expiresAt: tomorrow,
            ...values,
          }),
        );

      expect(await invite({ tokenHash: 'B'.repeat(64) })).toBe('shop_invites_token_hash_check');
      expect(await invite({ tokenHash: 'b'.repeat(63) })).toBe('shop_invites_token_hash_check');
      expect(await invite({ designerId: null })).toBe('shop_invites_target_check');
      expect(await invite({ usedAt: AT })).toBe('shop_invites_used_check');
      expect(await invite({ usedAt: new Date(), usedBy: staffId, canceledAt: new Date() })).toBe(
        'shop_invites_used_canceled_check',
      );
      expect(await invite({ expiresAt: AT })).toBe('shop_invites_expires_at_check');
      const other = await createTestShop(tx, { status: 'approved' });
      expect(await invite({ designerId: await addDesigner(tx, other.shopId) })).toBe(
        'shop_invites_shop_designer_fk',
      );

      // 디자이너 링크 하나
      expect(await invite()).toBeUndefined();
      expect(await invite({ tokenHash: HASH('c') })).toBe('shop_invites_designer_open_unique');
      const second = await addDesigner(tx, shop.shopId, '수아');
      expect(await invite({ designerId: second })).toBe('shop_invites_token_hash_unique');
      // 매니저만 링크 하나(샵마다)
      expect(
        await invite({ tokenHash: HASH('d'), designerId: null, grantManager: true }),
      ).toBeUndefined();
      expect(await invite({ tokenHash: HASH('e'), designerId: null, grantManager: true })).toBe(
        'shop_invites_manager_open_unique',
      );

      // 취소하면 새 링크를 만들 수 있다
      await tx
        .update(shopInvites)
        .set({ canceledAt: new Date() })
        .where(and(eq(shopInvites.shopId, shop.shopId), isNull(shopInvites.canceledAt)));
      expect(await invite({ tokenHash: HASH('c') })).toBeUndefined();
      expect(
        await invite({ tokenHash: HASH('e'), designerId: null, grantManager: true }),
      ).toBeUndefined();
    });
  });

  it('샵 작업 기록은 넣기만 되고 고치기·지우기·비우기는 트리거가 막는다', async () => {
    await withRollback(async (tx) => {
      const { shop, ownerId } = await setup(tx);
      const action = (values: Partial<typeof shopActions.$inferInsert> = {}) =>
        violatedConstraint(tx, (t) =>
          t.insert(shopActions).values({
            shopId: shop.shopId,
            actorOwnerId: ownerId,
            actorRole: 'owner',
            action: 'slot.create',
            targetType: 'slot',
            targetId: crypto.randomUUID(),
            ...values,
          }),
        );
      expect(await action({ actorRole: 'staff' })).toBe('shop_actions_actor_role_check');
      expect(await action({ detail: [] as unknown as Record<string, unknown> })).toBe(
        'shop_actions_detail_check',
      );
      expect(
        await action({ actorRole: 'designer', detail: { closeReason: 'other' } }),
      ).toBeUndefined();

      const blocked = '샵 작업 기록은 고치거나 지울 수 없어요';
      expect(
        await blockedMessage(tx, (t) =>
          t
            .update(shopActions)
            .set({ action: 'slot.close' })
            .where(eq(shopActions.shopId, shop.shopId)),
        ),
      ).toContain(blocked);
      expect(
        await blockedMessage(tx, (t) =>
          t.delete(shopActions).where(eq(shopActions.shopId, shop.shopId)),
        ),
      ).toContain(blocked);
      expect(
        await blockedMessage(tx, (t) => t.execute(sql`truncate table shop_actions`)),
      ).toContain(blocked);
    });
  });

  it('같은 알림 막기는 받는 계정마다: 같은 키라도 받는 사람·계정 종류가 다르면 한 줄씩 남는다', async () => {
    await withRollback(async (tx) => {
      const [a, b] = [await createTestUser(tx), await createTestUser(tx)];
      const key = `reservation.confirmed:owner:${crypto.randomUUID()}`;
      const row = (userId: string, accountType: 'customer' | 'owner') => ({
        userId,
        accountType,
        event: 'reservation.confirmed',
        channel: 'web_push',
        dedupeKey: key,
        payload: { title: '예약', body: '확정', url: '/owner' },
        status: 'no_device',
      });
      await tx.insert(notifications).values([row(a, 'owner'), row(b, 'owner'), row(a, 'customer')]);
      expect(
        await violatedConstraint(tx, (t) => t.insert(notifications).values(row(a, 'owner'))),
      ).toBe('notifications_dedupe_key_user_unique');
      const kept = await tx
        .select({ userId: notifications.userId })
        .from(notifications)
        .where(eq(notifications.dedupeKey, key));
      expect(kept).toHaveLength(3);
    });
  });

  it('동의 종류에 서브관리자 이용 조건(staff)이 있다', async () => {
    await withRollback(async (tx) => {
      const userId = await createTestUser(tx);
      expect(
        await violatedConstraint(tx, (t) =>
          t
            .insert(termsAgreements)
            .values({ userId, accountType: 'owner', termsType: 'staff', version: 'draft-2026-12' }),
        ),
      ).toBeUndefined();
    });
  });
});
