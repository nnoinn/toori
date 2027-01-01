// 수수료 등급 알림(X-210, S-506, NOTI-37)을 받을 원장님 읽기를 실제 DB(TEST_DATABASE_URL이 있을 때만)로 확인한다.
// 테스트 DB에는 다른 기록도 있을 수 있어서, 이 테스트가 만든 기록만 보고 맞춘다. 마지막 테스트는 알림함에 실제로 넣어 본다.

import { and, eq, inArray } from 'drizzle-orm';
import { afterAll, expect, it } from 'vitest';

import type { getDb } from '@/db';
import { notifications, owners, shopFeeGrades, shopMembers, shops } from '@/db/schema';

import { createTestShop, createTestUser } from '../../../tests/db/fixtures';
import { closeTestDb, describeDb, type TestTx, withRollback } from '../../../tests/db/test-db';
import { readEndingNotices, readPartnerNotices } from './fee-grade-notice-store';
import { sendFeeGradeNotices } from './fee-grade-notices';

const kst = (text: string) => new Date(`${text}+09:00`);
const NOW = kst('2028-01-24T13:00:00');
/** 1월 31일까지 */
const FEB = kst('2028-02-01T00:00:00');
const MAR = kst('2028-03-01T00:00:00');
const OCT = kst('2027-10-01T00:00:00');

const newShop = async (tx: TestTx) => {
  const { shopId, createdBy } = await createTestShop(tx, { status: 'approved' });
  return { shopId, ownerUserId: createdBy };
};

async function addGrade(
  tx: TestTx,
  shopId: string,
  values: Partial<typeof shopFeeGrades.$inferInsert>,
): Promise<string> {
  const [row] = await tx
    .insert(shopFeeGrades)
    .values({ shopId, grade: 'partner', startsAt: OCT, createdAt: OCT, ...values })
    .returning({ id: shopFeeGrades.id });
  return row.id;
}

/** 운영자가 준 우수. 기본은 10월 1일부터 1월 31일까지 */
const addExcellent = async (
  tx: TestTx,
  shopId: string,
  values: Partial<typeof shopFeeGrades.$inferInsert> = {},
) =>
  addGrade(tx, shopId, {
    grade: 'excellent',
    endsAt: FEB,
    reason: '가을 이벤트',
    grantedBy: await createTestUser(tx),
    ...values,
  });

/** 그 샵의 매니저(원장님 쪽 계정). 로그인 id를 돌려준다 */
async function addManager(tx: TestTx, shopId: string): Promise<string> {
  const [{ invitedBy }] = await tx
    .select({ invitedBy: shops.ownerId })
    .from(shops)
    .where(eq(shops.id, shopId));
  const userId = await createTestUser(tx);
  const [account] = await tx
    .insert(owners)
    .values({ userId, name: '테스트 매니저', phone: '000-0000-0000' })
    .returning({ id: owners.id });
  await tx
    .insert(shopMembers)
    .values({ shopId, ownerId: account.id, role: 'staff', isManager: true, invitedBy });
  return userId;
}

describeDb('수수료 등급 알림 받을 원장님 (실제 DB)', () => {
  afterAll(closeTestDb);

  it('파트너: 저절로 된 샵의 원장님만 읽는다. 운영자가 줬거나 거뒀거나 탈퇴한 샵은 뺀다', async () => {
    await withRollback(async (tx) => {
      const partner = await newShop(tx);
      const gradeId = await addGrade(tx, partner.shopId, {});
      const byAdmin = await newShop(tx);
      const revoked = await newShop(tx);
      const withdrawnShop = await newShop(tx);
      const withdrawnOwner = await newShop(tx);
      const excellent = await newShop(tx);
      const mine = new Set([
        gradeId,
        await addGrade(tx, byAdmin.shopId, {
          reason: '승인이 늦어짐',
          grantedBy: await createTestUser(tx),
        }),
        await addGrade(tx, revoked.shopId, { revokedAt: NOW, revokeReason: '허위 매물' }),
        await addGrade(tx, withdrawnShop.shopId, {}),
        await addGrade(tx, withdrawnOwner.shopId, {}),
        await addExcellent(tx, excellent.shopId),
      ]);
      await tx.update(shops).set({ status: 'withdrawn' }).where(eq(shops.id, withdrawnShop.shopId));
      await tx
        .update(owners)
        .set({ withdrawnAt: NOW })
        .where(eq(owners.userId, withdrawnOwner.ownerUserId));

      const rows = (await readPartnerNotices(tx, null))
        .filter((row) => mine.has(row.gradeId))
        .map((row) => ({ gradeId: row.gradeId, userId: row.userId }));
      expect(rows).toEqual([{ gradeId, userId: partner.ownerUserId }]);
    });
  });

  it('파트너: 기준 시각이 있으면 그 뒤에 기록한 것만 읽는다', async () => {
    await withRollback(async (tx) => {
      const since = kst('2027-12-25T13:00:00');
      const [old, recent] = [await newShop(tx), await newShop(tx)];
      const oldId = await addGrade(tx, old.shopId, { createdAt: since });
      const recentId = await addGrade(tx, recent.shopId, {
        createdAt: new Date(since.getTime() + 1),
      });
      const idsOf = async (createdAfter: Date | null) =>
        (await readPartnerNotices(tx, createdAfter))
          .map((row) => row.gradeId)
          .filter((id) => id === oldId || id === recentId);
      expect(await idsOf(since)).toEqual([recentId]);
      expect(await idsOf(null)).toEqual([oldId, recentId]);
    });
  });

  it('끝나는 우수: 마지막 날 7일 전 날부터 끝나기 전까지만 읽고, 거뒀거나 탈퇴한 샵은 뺀다', async () => {
    await withRollback(async (tx) => {
      const shop = await newShop(tx);
      const gradeId = await addExcellent(tx, shop.shopId);
      const revoked = await newShop(tx);
      const revokedId = await addExcellent(tx, revoked.shopId, {
        revokedAt: OCT,
        revokeReason: '잘못 줌',
      });
      const withdrawn = await newShop(tx);
      const withdrawnId = await addExcellent(tx, withdrawn.shopId);
      await tx.update(shops).set({ status: 'withdrawn' }).where(eq(shops.id, withdrawn.shopId));
      // 파트너는 끝나지 않는다
      const partner = await newShop(tx);
      const partnerId = await addGrade(tx, partner.shopId, {});

      const mine = new Set([gradeId, revokedId, withdrawnId, partnerId]);
      const at = async (now: Date) =>
        (await readEndingNotices(tx, now)).filter((row) => mine.has(row.gradeId));
      const found = [{ gradeId, userId: shop.ownerUserId, endsAt: FEB }];
      expect(await at(kst('2028-01-23T13:00:00'))).toEqual([]);
      expect(await at(kst('2028-01-24T00:00:00'))).toEqual(found);
      expect(await at(NOW)).toEqual(found);
      expect(await at(new Date(FEB.getTime() - 1))).toEqual(found);
      expect(await at(FEB)).toEqual([]);
    });
  });

  it('끝나는 우수: 바로 이어지는 등급이 있으면 수수료가 오르지 않아서 뺀다. 다음 등급이 늦게 시작하거나 거둔 것이면 알린다', async () => {
    await withRollback(async (tx) => {
      const continued = await newShop(tx);
      await addExcellent(tx, continued.shopId);
      await addExcellent(tx, continued.shopId, { startsAt: FEB, endsAt: MAR });
      const gap = await newShop(tx);
      await addExcellent(tx, gap.shopId);
      await addExcellent(tx, gap.shopId, { startsAt: kst('2028-02-02T00:00:00'), endsAt: MAR });
      const nextRevoked = await newShop(tx);
      await addExcellent(tx, nextRevoked.shopId);
      await addExcellent(tx, nextRevoked.shopId, {
        startsAt: FEB,
        endsAt: MAR,
        revokedAt: NOW,
        revokeReason: '이벤트 취소',
      });
      const toPartner = await newShop(tx);
      await addExcellent(tx, toPartner.shopId);
      await addGrade(tx, toPartner.shopId, { startsAt: FEB });

      const users = [continued, gap, nextRevoked, toPartner].map((shop) => shop.ownerUserId);
      const told = (await readEndingNotices(tx, NOW))
        .map((row) => row.userId)
        .filter((id) => users.includes(id));
      expect(told.toSorted()).toEqual([gap.ownerUserId, nextRevoked.ownerUserId].toSorted());
    });
  });

  it('끝나는 우수: 줄 때 이미 7일이 남지 않은 등급은 뺀다(준 알림이 끝나는 날을 알려 준다)', async () => {
    await withRollback(async (tx) => {
      const [justInTime, short] = [await newShop(tx), await newShop(tx)];
      const sevenDaysLeft = kst('2028-01-24T00:00:00');
      const keptId = await addExcellent(tx, justInTime.shopId, { createdAt: sevenDaysLeft });
      const shortId = await addExcellent(tx, short.shopId, {
        createdAt: new Date(sevenDaysLeft.getTime() + 1),
      });
      const found = (await readEndingNotices(tx, NOW))
        .map((row) => row.gradeId)
        .filter((id) => id === keptId || id === shortId);
      expect(found).toEqual([keptId]);
    });
  });

  it('알림함에는 원장님에게만 한 번 남는다. 매니저에게는 가지 않고 다음 날 다시 돌아도 늘지 않는다', async () => {
    await withRollback(async (tx) => {
      const db = tx as unknown as ReturnType<typeof getDb>;
      const partner = await newShop(tx);
      const partnerId = await addGrade(tx, partner.shopId, { createdAt: NOW });
      const ending = await newShop(tx);
      const endingId = await addExcellent(tx, ending.shopId);
      const manager = await addManager(tx, partner.shopId);

      const send = (now: Date) => sendFeeGradeNotices(db, now, { launchDate: '2027-04-01' });
      await send(NOW);
      await send(new Date(NOW.getTime() + 24 * 60 * 60 * 1000));

      const rows = await tx
        .select({
          userId: notifications.userId,
          accountType: notifications.accountType,
          event: notifications.event,
          dedupeKey: notifications.dedupeKey,
        })
        .from(notifications)
        .where(
          and(
            inArray(notifications.userId, [partner.ownerUserId, ending.ownerUserId, manager]),
            inArray(notifications.event, ['fee_grade.partner', 'fee_grade.ending']),
          ),
        );
      expect(rows).toHaveLength(2);
      expect(rows).toEqual(
        expect.arrayContaining([
          {
            userId: partner.ownerUserId,
            accountType: 'owner',
            event: 'fee_grade.partner',
            dedupeKey: `fee_grade.partner:${partnerId}`,
          },
          {
            userId: ending.ownerUserId,
            accountType: 'owner',
            event: 'fee_grade.ending',
            dedupeKey: `fee_grade.ending:${endingId}`,
          },
        ]),
      );
    });
  });
});
