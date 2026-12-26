// 운영자 원장님 회원 상세(A-102, #1075) 읽기와 [번호 보기]가 읽는 연락처를 실제 DB(TEST_DATABASE_URL이 있을 때만)로 확인한다.
// 기댓값의 근거: #1075 ②(원장님·디자이너·매니저·샵 없는 계정이 모두 같은 회원 상세를 쓴다), S-415, #154(탈퇴 30일 뒤 지움)

import { eq } from 'drizzle-orm';
import { afterAll, expect, it } from 'vitest';

import { owners, profiles, shopMembers, shops, slots } from '@/db/schema';

import {
  createTestDesigner,
  createTestShop,
  createTestUser,
  testSlot,
} from '../../../../tests/db/fixtures';
import { closeTestDb, describeDb, type TestTx, withRollback } from '../../../../tests/db/test-db';
import { selectOwnerContact } from './contact-queries';
import { selectOwnerDetail } from './owner-queries';

const kst = (text: string) => new Date(`${text}+09:00`);

/** 이름을 정한 승인된 샵과 그 원장님 */
async function openShop(tx: TestTx, name: string) {
  const shop = await createTestShop(tx, { status: 'approved', name });
  const [{ ownerId }] = await tx
    .select({ ownerId: shops.ownerId })
    .from(shops)
    .where(eq(shops.id, shop.shopId));
  return { ...shop, ownerId };
}
type Shop = Awaited<ReturnType<typeof openShop>>;

/** 샵이 없는 원장님 쪽 계정 */
async function addAccount(tx: TestTx, name: string) {
  const userId = await createTestUser(tx);
  const [row] = await tx
    .insert(owners)
    .values({ userId, name, phone: '010-1234-5678' })
    .returning({ ownerId: owners.id });
  return { userId, ownerId: row.ownerId };
}

function connect(
  tx: TestTx,
  shop: Shop,
  ownerId: string,
  staff: {
    joinedAt: Date;
    designerId?: string;
    isManager?: boolean;
    ended?: { endedAt: Date; endReason: 'removed' | 'left' };
  },
) {
  return tx.insert(shopMembers).values({
    shopId: shop.shopId,
    ownerId,
    role: 'staff',
    isManager: staff.isManager ?? false,
    designerId: staff.designerId ?? null,
    invitedBy: shop.ownerId,
    joinedAt: staff.joinedAt,
    ...(staff.ended ? { ...staff.ended, endedBy: shop.ownerId } : {}),
  });
}

describeDb('운영자 원장님 회원 상세 (#1075, 실제 DB)', () => {
  afterAll(closeTestDb);

  it('원장님은 자기 샵과 목록과 같은 매물 수, 가린 연락처를 준다', async () => {
    await withRollback(async (tx) => {
      const shop = await openShop(tx, '상세 샵');
      const createdAt = kst('2026-10-01T10:00:00');
      await tx
        .update(owners)
        .set({ name: '김원장', phone: '010-1234-5678', createdAt })
        .where(eq(owners.id, shop.ownerId));
      await tx
        .insert(slots)
        .values([
          testSlot(shop, '10:00', '11:00', { status: 'closed', closeReason: 'mistake' }),
          testSlot(shop, '12:00', '13:00', { status: 'closed', closeReason: 'hold_released' }),
        ]);
      // 이 샵에 연결된 다른 계정은 원장님의 상세에 섞이지 않는다
      const manager = await addAccount(tx, '박매니저');
      await connect(tx, shop, manager.ownerId, { isManager: true, joinedAt: createdAt });

      const detail = await selectOwnerDetail(tx, shop.ownerId);
      expect(detail).toEqual({
        ownerId: shop.ownerId,
        name: '김원장',
        maskedPhone: '010-****-5678',
        maskedEmail: expect.stringMatching(/^..\*{4}@test\.invalid$/),
        createdAt,
        withdrawnAt: null,
        shop: {
          shopId: shop.shopId,
          shopName: '상세 샵',
          shopStatus: 'approved',
          category: 'hair',
          role: 'owner',
          designer: null,
          isManager: false,
          joinedAt: null,
          slotCount: 1,
        },
        ended: [],
      });
    });
  });

  it('디자이너·매니저는 지금 연결된 샵과 역할, 끝난 연결을 최근에 끝난 것부터 준다', async () => {
    await withRollback(async (tx) => {
      const [first, second, now] = [
        await openShop(tx, '첫 샵'),
        await openShop(tx, '둘째 샵'),
        await openShop(tx, '지금 샵'),
      ];
      const before = await createTestDesigner(tx, first.shopId, '민지');
      const minji = await createTestDesigner(tx, now.shopId, '민지');
      const me = await addAccount(tx, '김민지');
      await connect(tx, first, me.ownerId, {
        designerId: before,
        joinedAt: kst('2026-08-01T10:00:00'),
        ended: { endedAt: kst('2026-09-01T10:00:00'), endReason: 'left' },
      });
      await connect(tx, second, me.ownerId, {
        isManager: true,
        joinedAt: kst('2026-09-02T10:00:00'),
        ended: { endedAt: kst('2026-10-01T10:00:00'), endReason: 'removed' },
      });
      await connect(tx, now, me.ownerId, {
        designerId: minji,
        isManager: true,
        joinedAt: kst('2026-10-02T10:00:00'),
      });

      const detail = await selectOwnerDetail(tx, me.ownerId);
      expect(detail?.shop).toEqual({
        shopId: now.shopId,
        shopName: '지금 샵',
        shopStatus: 'approved',
        category: 'hair',
        role: 'manager',
        designer: { id: minji, name: '민지' },
        isManager: true,
        joinedAt: kst('2026-10-02T10:00:00'),
        slotCount: null,
      });
      expect(detail?.ended).toEqual([
        {
          memberId: expect.any(String),
          shopId: second.shopId,
          shopName: '둘째 샵',
          role: 'manager',
          designer: null,
          isManager: true,
          joinedAt: kst('2026-09-02T10:00:00'),
          endedAt: kst('2026-10-01T10:00:00'),
          endReason: 'removed',
        },
        {
          memberId: expect.any(String),
          shopId: first.shopId,
          shopName: '첫 샵',
          role: 'designer',
          designer: { id: before, name: '민지' },
          isManager: false,
          joinedAt: kst('2026-08-01T10:00:00'),
          endedAt: kst('2026-09-01T10:00:00'),
          endReason: 'left',
        },
      ]);
    });
  });

  it('샵이 없는 계정도 상세가 있고, 없는 계정은 null이다', async () => {
    await withRollback(async (tx) => {
      const me = await addAccount(tx, '샵없음');
      expect(await selectOwnerDetail(tx, me.ownerId)).toMatchObject({
        name: '샵없음',
        shop: null,
        ended: [],
      });
      expect(await selectOwnerDetail(tx, crypto.randomUUID())).toBeNull();
      // 손님 화면의 id(profiles.id)로는 열리지 않는다
      expect(await selectOwnerDetail(tx, me.userId)).toBeNull();
    });
  });

  it('탈퇴하고 연락처를 지운 원장님은 연락처가 -이고, 탈퇴한 샵은 그대로 보인다', async () => {
    await withRollback(async (tx) => {
      const shop = await openShop(tx, '탈퇴 샵');
      const withdrawnAt = kst('2026-11-01T10:00:00');
      const [{ userId }] = await tx
        .update(owners)
        .set({ phone: null, withdrawnAt })
        .where(eq(owners.id, shop.ownerId))
        .returning({ userId: owners.userId });
      await tx.update(profiles).set({ email: null }).where(eq(profiles.id, userId));
      await tx.update(shops).set({ status: 'withdrawn' }).where(eq(shops.id, shop.shopId));

      expect(await selectOwnerDetail(tx, shop.ownerId)).toMatchObject({
        maskedPhone: '-',
        maskedEmail: '-',
        withdrawnAt,
        shop: { shopId: shop.shopId, shopStatus: 'withdrawn', role: 'owner' },
      });
    });
  });

  it('[번호 보기]는 그 계정의 전체 휴대폰·이메일만 읽고, 없는 계정은 null이다', async () => {
    await withRollback(async (tx) => {
      const me = await addAccount(tx, '샵없음');
      await addAccount(tx, '다른 계정');
      expect(await selectOwnerContact(tx, me.ownerId)).toEqual({
        phone: '010-1234-5678',
        email: `${me.userId}@test.invalid`,
      });
      expect(await selectOwnerContact(tx, crypto.randomUUID())).toBeNull();
    });
  });
});
