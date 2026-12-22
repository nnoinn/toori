// 운영자 샵 상세의 '연결된 계정' 읽기(S-415, MEMBER-19)와 [번호 보기]가 읽는 번호를 실제 DB(TEST_DATABASE_URL이 있을 때만)로 확인한다.

import { eq } from 'drizzle-orm';
import { afterAll, expect, it } from 'vitest';

import { owners, shopMembers, shops } from '@/db/schema';

import { createTestDesigner, createTestShop, createTestUser } from '../../../../tests/db/fixtures';
import { closeTestDb, describeDb, type TestTx, withRollback } from '../../../../tests/db/test-db';
import { selectShopMemberContact } from '../users/contact-queries';
import { ENDED_MEMBER_LIMIT, selectAdminShopMembers } from './member-queries';

const kst = (text: string) => new Date(`${text}+09:00`);

/** 승인된 샵과 원장님 계정 id */
async function openShop(tx: TestTx) {
  const shop = await createTestShop(tx, { status: 'approved' });
  const [{ ownerId }] = await tx
    .select({ ownerId: shops.ownerId })
    .from(shops)
    .where(eq(shops.id, shop.shopId));
  return { shopId: shop.shopId, ownerId };
}
type Shop = Awaited<ReturnType<typeof openShop>>;

async function addAccount(tx: TestTx, account: { name: string; phone: string | null }) {
  const [row] = await tx
    .insert(owners)
    .values({
      userId: await createTestUser(tx),
      ...account,
      // 번호는 탈퇴한 계정만 비울 수 있다(owners_phone_check)
      withdrawnAt: account.phone === null ? kst('2026-10-01T10:00:00') : null,
    })
    .returning({ id: owners.id });
  return row.id;
}

/** 그 샵에 연결된 서브관리자의 연결 id */
async function addStaff(
  tx: TestTx,
  shop: Shop,
  staff: {
    name: string;
    phone?: string | null;
    joinedAt: Date;
    designerId?: string;
    isManager?: boolean;
    ended?: { at: Date; reason: 'removed' | 'left' | 'withdrawn' };
  },
) {
  const ownerId = await addAccount(tx, {
    name: staff.name,
    phone: staff.phone === undefined ? '000-1234-5678' : staff.phone,
  });
  const [row] = await tx
    .insert(shopMembers)
    .values({
      shopId: shop.shopId,
      ownerId,
      role: 'staff',
      isManager: staff.isManager ?? false,
      designerId: staff.designerId ?? null,
      invitedBy: shop.ownerId,
      joinedAt: staff.joinedAt,
      ...(staff.ended
        ? { endedAt: staff.ended.at, endReason: staff.ended.reason, endedBy: shop.ownerId }
        : {}),
    })
    .returning({ id: shopMembers.id });
  return { memberId: row.id, ownerId };
}

describeDb('운영자 샵 상세의 연결된 계정 (S-415, 실제 DB)', () => {
  afterAll(closeTestDb);

  it('지금 연결된 계정은 원장님이 맨 위, 나머지는 들어온 순으로 역할·디자이너·가린 번호를 준다. 다른 샵 계정은 없다', async () => {
    await withRollback(async (tx) => {
      const shop = await openShop(tx);
      const minji = await createTestDesigner(tx, shop.shopId, '민지');
      const seoyeon = await createTestDesigner(tx, shop.shopId, '서연', { sortOrder: 1 });
      // 원장님보다 먼저 들어온 시각이어도 원장님이 맨 위다
      const manager = await addStaff(tx, shop, {
        name: '박매니저',
        isManager: true,
        joinedAt: kst('2020-01-03T10:00:00'),
      });
      const both = await addStaff(tx, shop, {
        name: '이서연',
        designerId: seoyeon,
        isManager: true,
        joinedAt: kst('2020-01-02T10:00:00'),
      });
      const designer = await addStaff(tx, shop, {
        name: '김민지',
        designerId: minji,
        joinedAt: kst('2020-01-04T10:00:00'),
      });
      const other = await openShop(tx);
      await addStaff(tx, other, {
        name: '다른 샵',
        isManager: true,
        joinedAt: kst('2020-01-01T10:00:00'),
      });

      const view = await selectAdminShopMembers(tx, shop.shopId);
      expect(view.active[0]).toMatchObject({ role: 'owner', designer: null, isManager: false });
      expect(view.active.slice(1)).toEqual([
        {
          memberId: both.memberId,
          name: '이서연',
          role: 'manager',
          designer: { id: seoyeon, name: '서연' },
          isManager: true,
          joinedAt: kst('2020-01-02T10:00:00'),
          maskedPhone: '000-****-5678',
        },
        {
          memberId: manager.memberId,
          name: '박매니저',
          role: 'manager',
          designer: null,
          isManager: true,
          joinedAt: kst('2020-01-03T10:00:00'),
          maskedPhone: '000-****-5678',
        },
        {
          memberId: designer.memberId,
          name: '김민지',
          role: 'designer',
          designer: { id: minji, name: '민지' },
          isManager: false,
          joinedAt: kst('2020-01-04T10:00:00'),
          maskedPhone: '000-****-5678',
        },
      ]);
      expect(view.ended).toEqual([]);
      expect(view.endedCount).toBe(0);
    });
  });

  it('끝난 연결은 최근에 끝난 것부터 끝난 날과 이유를 주고, 지운 번호는 null이다', async () => {
    await withRollback(async (tx) => {
      const shop = await openShop(tx);
      const minji = await createTestDesigner(tx, shop.shopId, '민지');
      const joinedAt = kst('2026-09-01T10:00:00');
      await addStaff(tx, shop, {
        name: '먼저 나감',
        designerId: minji,
        joinedAt,
        ended: { at: kst('2026-09-10T10:00:00'), reason: 'left' },
      });
      await addStaff(tx, shop, {
        name: '탈퇴한 회원',
        phone: null,
        isManager: true,
        joinedAt,
        ended: { at: kst('2026-09-20T10:00:00'), reason: 'withdrawn' },
      });

      const view = await selectAdminShopMembers(tx, shop.shopId);
      expect(view.active.map((member) => member.role)).toEqual(['owner']);
      expect(view.endedCount).toBe(2);
      expect(view.ended).toMatchObject([
        {
          name: '탈퇴한 회원',
          role: 'manager',
          endedAt: kst('2026-09-20T10:00:00'),
          endReason: 'withdrawn',
          maskedPhone: null,
        },
        {
          name: '먼저 나감',
          role: 'designer',
          designer: { id: minji, name: '민지' },
          endedAt: kst('2026-09-10T10:00:00'),
          endReason: 'left',
          maskedPhone: '000-****-5678',
        },
      ]);
    });
  });

  it('끝난 연결이 많으면 최근 것만 주고 전체 수를 같이 준다', async () => {
    await withRollback(async (tx) => {
      const shop = await openShop(tx);
      const ownerId = await addAccount(tx, { name: '여러 번', phone: '000-1234-5678' });
      const day = (index: number) => new Date(kst('2026-09-01T10:00:00').getTime() + index * 864e5);
      await tx.insert(shopMembers).values(
        Array.from({ length: ENDED_MEMBER_LIMIT + 1 }, (_, index) => ({
          shopId: shop.shopId,
          ownerId,
          role: 'staff' as const,
          isManager: true,
          invitedBy: shop.ownerId,
          joinedAt: day(index),
          endedAt: day(index),
          endReason: 'removed' as const,
          endedBy: shop.ownerId,
        })),
      );
      const view = await selectAdminShopMembers(tx, shop.shopId);
      expect(view.ended).toHaveLength(ENDED_MEMBER_LIMIT);
      expect(view.endedCount).toBe(ENDED_MEMBER_LIMIT + 1);
      expect(view.ended[0].endedAt).toEqual(day(ENDED_MEMBER_LIMIT));
    });
  });

  it('[번호 보기]는 그 샵의 디자이너·매니저 연결만 찾는다(끝난 연결 포함). 다른 샵 연결과 원장님 연결은 null', async () => {
    await withRollback(async (tx) => {
      const shop = await openShop(tx);
      const joinedAt = kst('2026-09-01T10:00:00');
      const active = await addStaff(tx, shop, {
        name: '김민지',
        phone: '000-1111-2222',
        isManager: true,
        joinedAt,
      });
      const ended = await addStaff(tx, shop, {
        name: '나간 사람',
        phone: '000-3333-4444',
        isManager: true,
        joinedAt,
        ended: { at: kst('2026-09-10T10:00:00'), reason: 'removed' },
      });
      const other = await openShop(tx);
      const { shopId } = shop;
      expect(await selectShopMemberContact(tx, { shopId, memberId: active.memberId })).toEqual({
        ownerId: active.ownerId,
        phone: '000-1111-2222',
      });
      expect(await selectShopMemberContact(tx, { shopId, memberId: ended.memberId })).toEqual({
        ownerId: ended.ownerId,
        phone: '000-3333-4444',
      });
      expect(
        await selectShopMemberContact(tx, { shopId: other.shopId, memberId: active.memberId }),
      ).toBeNull();
      const [ownerRow] = (await selectAdminShopMembers(tx, shopId)).active;
      expect(ownerRow.role).toBe('owner');
      expect(await selectShopMemberContact(tx, { shopId, memberId: ownerRow.memberId })).toBeNull();
    });
  });
});
