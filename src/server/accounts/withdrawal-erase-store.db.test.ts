// 탈퇴 30일 뒤 개인정보 지우기 저장과 조회(#154 본문 4장, 0023)를 실제 DB(TEST_DATABASE_URL이 있을 때만)로 확인한다.
// 차례와 실패 처리는 withdrawal-erase.test.ts가 본다.

import { and, asc, eq, gte, inArray, sql } from 'drizzle-orm';
import { afterAll, expect, it } from 'vitest';

import {
  accountWithdrawals,
  businessDocWaits,
  customers,
  designers,
  inquiries,
  menus,
  orders,
  owners,
  payoutAccounts,
  profiles,
  shopImages,
  shopReviews,
  shops,
} from '@/db/schema';

import { recordBusinessDocIntake } from '@/server/shops/business-doc-wait-store';

import {
  createTestCustomer,
  createTestReservation,
  createTestShop,
  createTestUser,
} from '../../../tests/db/fixtures';
import { closeTestDb, describeDb, type TestTx, withRollback } from '../../../tests/db/test-db';
import {
  eraseCustomerData,
  eraseOwnerData,
  ERASED_NAME,
  forgetProfileEmail,
  lockDueWithdrawal,
  readDueWithdrawals,
  readLeftoverShopFiles,
  readProfilesToForget,
} from './withdrawal-erase-store';

const NOW = new Date('2026-11-24T13:00:00+09:00');
const DAY_MS = 24 * 60 * 60 * 1000;
const daysAgo = (days: number) => new Date(NOW.getTime() - days * DAY_MS);
const BEFORE = daysAgo(30);

async function withdrawCustomer(tx: TestTx, withdrawnAt: Date) {
  const customer = await createTestCustomer(tx);
  await tx
    .update(customers)
    .set({ withdrawnAt, phone: '010-0000-0000' })
    .where(eq(customers.id, customer.customerId));
  const [row] = await tx
    .insert(accountWithdrawals)
    .values({
      userId: customer.userId,
      accountType: 'customer',
      customerId: customer.customerId,
      withdrawnAt,
    })
    .returning({ id: accountWithdrawals.id });
  return { ...customer, withdrawalId: row.id };
}

async function withdrawOwner(tx: TestTx, withdrawnAt: Date) {
  const shop = await createTestShop(tx, { status: 'withdrawn', description: '샵 소개' });
  const [{ ownerId }] = await tx
    .select({ ownerId: shops.ownerId })
    .from(shops)
    .where(eq(shops.id, shop.shopId));
  await tx.update(owners).set({ withdrawnAt }).where(eq(owners.id, ownerId));
  const [row] = await tx
    .insert(accountWithdrawals)
    .values({
      userId: shop.createdBy,
      accountType: 'owner',
      ownerId,
      withdrawnAt,
      shopStatusBefore: 'approved',
    })
    .returning({ id: accountWithdrawals.id });
  return { ...shop, ownerId, withdrawalId: row.id };
}

describeDb('탈퇴 30일 뒤 개인정보 지우기 저장 (실제 DB)', () => {
  afterAll(closeTestDb);

  it('되살리지도 지우지도 않았고 30일이 지난 탈퇴 기록만 오래된 순서로 읽는다', async () => {
    await withRollback(async (tx) => {
      const old = await withdrawCustomer(tx, daysAgo(45));
      const exact = await withdrawCustomer(tx, daysAgo(30));
      const recent = await withdrawCustomer(tx, new Date(daysAgo(30).getTime() + 1000));
      const restored = await withdrawCustomer(tx, daysAgo(40));
      await tx
        .update(accountWithdrawals)
        .set({ restoredAt: daysAgo(35) })
        .where(eq(accountWithdrawals.id, restored.withdrawalId));
      const erased = await withdrawCustomer(tx, daysAgo(50));
      await tx
        .update(accountWithdrawals)
        .set({ erasedAt: daysAgo(20) })
        .where(eq(accountWithdrawals.id, erased.withdrawalId));

      const mine = new Set(
        [old, exact, recent, restored, erased].map((customer) => customer.withdrawalId),
      );
      const due = (await readDueWithdrawals(tx, { before: BEFORE, limit: 1000 })).filter((row) =>
        mine.has(row.id),
      );
      expect(due).toEqual([
        {
          id: old.withdrawalId,
          userId: old.userId,
          accountType: 'customer',
          customerId: old.customerId,
          ownerId: null,
        },
        expect.objectContaining({ id: exact.withdrawalId }),
      ]);
      expect(await lockDueWithdrawal(tx, old.withdrawalId)).toEqual({
        email: `${old.userId}@test.invalid`,
      });
      expect(await lockDueWithdrawal(tx, restored.withdrawalId)).toBeNull();
      expect(await lockDueWithdrawal(tx, erased.withdrawalId)).toBeNull();
    });
  });

  it('고객: 예약마다 남긴 예약자(#1248)도 지운다. 비어 있던 주문은 그대로 비워 두고, 다른 손님의 예약자와 되살린 계정은 건드리지 않는다', async () => {
    await withRollback(async (tx) => {
      const shop = await createTestShop(tx, { status: 'approved' });
      const book = async (customerId: string, start: string, end: string, name?: string) => {
        const made = await createTestReservation(tx, shop, customerId, start, end, 'completed');
        if (name) {
          await tx
            .update(orders)
            .set({ bookerName: name, bookerPhone: '000-1111-2222' })
            .where(eq(orders.id, made.order.id));
        }
        return made.order.id;
      };
      const read = async (orderId: string) => {
        const [row] = await tx
          .select({ name: orders.bookerName, phone: orders.bookerPhone })
          .from(orders)
          .where(eq(orders.id, orderId));
        return row;
      };
      const gone = await withdrawCustomer(tx, daysAgo(31));
      const back = await withdrawCustomer(tx, daysAgo(31));
      await tx
        .update(customers)
        .set({ withdrawnAt: null })
        .where(eq(customers.id, back.customerId));
      const named = await book(gone.customerId, '10:00', '11:00', '이예약');
      const blank = await book(gone.customerId, '11:00', '12:00');
      const kept = await book(back.customerId, '12:00', '13:00', '박예약');
      const { customerId: otherId } = await createTestCustomer(tx);
      const other = await book(otherId, '13:00', '14:00', '최예약');

      for (const { withdrawalId, customerId } of [gone, back]) {
        await eraseCustomerData(tx, { withdrawalId, customerId, now: NOW });
      }
      expect(await read(named)).toEqual({ name: ERASED_NAME, phone: null });
      expect(await read(blank)).toEqual({ name: null, phone: null });
      expect(await read(kept)).toEqual({ name: '박예약', phone: '000-1111-2222' });
      expect(await read(other)).toEqual({ name: '최예약', phone: '000-1111-2222' });
    });
  });

  it('고객: 이름·닉네임을 "탈퇴한 회원"으로, 휴대폰을 지우고 기록을 끝낸다', async () => {
    await withRollback(async (tx) => {
      const customer = await withdrawCustomer(tx, daysAgo(31));
      await eraseCustomerData(tx, {
        withdrawalId: customer.withdrawalId,
        customerId: customer.customerId,
        now: NOW,
      });
      const [row] = await tx.select().from(customers).where(eq(customers.id, customer.customerId));
      expect(row).toMatchObject({ name: ERASED_NAME, nickname: ERASED_NAME, phone: null });
      const [withdrawal] = await tx
        .select()
        .from(accountWithdrawals)
        .where(eq(accountWithdrawals.id, customer.withdrawalId));
      expect(withdrawal.erasedAt).toEqual(NOW);
      expect(await lockDueWithdrawal(tx, customer.withdrawalId)).toBeNull();
    });
  });

  it('서브관리자·샵이 없던 계정: 이름·휴대폰만 지우고 지울 파일이 없다(MEMBER-15)', async () => {
    await withRollback(async (tx) => {
      const userId = await createTestUser(tx);
      const [{ ownerId }] = await tx
        .insert(owners)
        .values({ userId, name: '테스트 매니저', phone: '000-0000-0000', withdrawnAt: daysAgo(31) })
        .returning({ ownerId: owners.id });
      const [{ withdrawalId }] = await tx
        .insert(accountWithdrawals)
        .values({ userId, accountType: 'owner', ownerId, withdrawnAt: daysAgo(31) })
        .returning({ withdrawalId: accountWithdrawals.id });
      expect(await eraseOwnerData(tx, { withdrawalId, ownerId, now: NOW })).toEqual({
        businessDocPaths: [],
        shopImagePaths: [],
      });
      const [row] = await tx.select().from(owners).where(eq(owners.id, ownerId));
      expect(row).toMatchObject({ name: ERASED_NAME, phone: null });
      expect(await lockDueWithdrawal(tx, withdrawalId)).toBeNull();
    });
  });

  it('원장님: 이름·휴대폰, 등록증, 샵 소개, 계좌번호·예금주, 메뉴 설명, 샵 사진을 지우고 상호·주소·은행·뒷자리·메뉴 이름은 남긴다', async () => {
    await withRollback(async (tx) => {
      const owner = await withdrawOwner(tx, daysAgo(31));
      await tx.insert(payoutAccounts).values({
        shopId: owner.shopId,
        bankCode: '088',
        accountNumberEncrypted: 'v1:iv:tag:cipher',
        accountLast4: '6789',
        accountHolder: '김원장',
      });
      await tx.update(menus).set({ description: '커트 설명' }).where(eq(menus.id, owner.menuId));
      await tx.insert(shopImages).values([
        {
          shopId: owner.shopId,
          kind: 'main',
          storagePath: `${owner.shopId}/main.jpg`,
          sortOrder: 0,
        },
        {
          shopId: owner.shopId,
          kind: 'style',
          storagePath: `${owner.shopId}/s1.jpg`,
          sortOrder: 1,
        },
      ]);
      const [shopBefore] = await tx.select().from(shops).where(eq(shops.id, owner.shopId));

      const files = await eraseOwnerData(tx, {
        withdrawalId: owner.withdrawalId,
        ownerId: owner.ownerId,
        now: NOW,
      });

      expect(files).toEqual({
        businessDocPaths: [shopBefore.businessDocPath],
        shopImagePaths: expect.arrayContaining([
          `${owner.shopId}/main.jpg`,
          `${owner.shopId}/s1.jpg`,
        ]),
      });
      const [ownerRow] = await tx.select().from(owners).where(eq(owners.id, owner.ownerId));
      expect(ownerRow).toMatchObject({ name: ERASED_NAME, phone: null });
      const [shopRow] = await tx.select().from(shops).where(eq(shops.id, owner.shopId));
      expect(shopRow).toMatchObject({
        status: 'withdrawn',
        businessDocPath: null,
        description: null,
        businessName: shopBefore.businessName,
        representativeName: shopBefore.representativeName,
        businessRegistrationNumber: shopBefore.businessRegistrationNumber,
        roadAddress: shopBefore.roadAddress,
      });
      const [payout] = await tx
        .select()
        .from(payoutAccounts)
        .where(eq(payoutAccounts.shopId, owner.shopId));
      expect(payout).toMatchObject({
        bankCode: '088',
        accountLast4: '6789',
        accountNumberEncrypted: null,
        accountHolder: null,
      });
      const [menu] = await tx.select().from(menus).where(eq(menus.id, owner.menuId));
      expect(menu).toMatchObject({ description: null, name: '커트' });
      expect(await tx.select().from(shopImages).where(eq(shopImages.shopId, owner.shopId))).toEqual(
        [],
      );
      const [withdrawal] = await tx
        .select()
        .from(accountWithdrawals)
        .where(eq(accountWithdrawals.id, owner.withdrawalId));
      expect(withdrawal.erasedAt).toEqual(NOW);
    });
  });

  it('원장님: 디자이너(숨긴 디자이너 포함)의 사진 파일을 지울 목록에 넣고 사진·소개를 비운다. 이름·직급과 다른 샵의 디자이너는 그대로(DESIGNER-12)', async () => {
    await withRollback(async (tx) => {
      const owner = await withdrawOwner(tx, daysAgo(31));
      const other = await createTestShop(tx);
      const photoOf = (shopId: string, file: string) => `${shopId}/designers/${file}.jpg`;
      await tx.insert(designers).values([
        {
          shopId: owner.shopId,
          name: '탈퇴 가',
          title: '실장',
          intro: '커트를 오래 했어요',
          photoPath: photoOf(owner.shopId, 'a'),
          sortOrder: 100,
        },
        {
          shopId: owner.shopId,
          name: '탈퇴 나',
          intro: '숨긴 디자이너예요',
          photoPath: photoOf(owner.shopId, 'b'),
          sortOrder: 101,
          hiddenAt: daysAgo(40),
        },
        // 사진 없이 소개만 있는 디자이너: 지울 파일은 없고 소개는 비운다
        { shopId: owner.shopId, name: '탈퇴 다', intro: '사진이 없어요', sortOrder: 102 },
        {
          shopId: other.shopId,
          name: '다른 샵',
          intro: '그대로예요',
          photoPath: photoOf(other.shopId, 'c'),
          sortOrder: 100,
        },
      ]);

      const files = await eraseOwnerData(tx, {
        withdrawalId: owner.withdrawalId,
        ownerId: owner.ownerId,
        now: NOW,
      });

      expect([...files.shopImagePaths].sort()).toEqual([
        photoOf(owner.shopId, 'a'),
        photoOf(owner.shopId, 'b'),
      ]);
      const read = (shopId: string) =>
        tx
          .select({
            name: designers.name,
            title: designers.title,
            intro: designers.intro,
            photoPath: designers.photoPath,
          })
          .from(designers)
          .where(and(eq(designers.shopId, shopId), gte(designers.sortOrder, 100)))
          .orderBy(asc(designers.sortOrder));
      expect(await read(owner.shopId)).toEqual([
        { name: '탈퇴 가', title: '실장', intro: null, photoPath: null },
        { name: '탈퇴 나', title: null, intro: null, photoPath: null },
        { name: '탈퇴 다', title: null, intro: null, photoPath: null },
      ]);
      expect(await read(other.shopId)).toEqual([
        {
          name: '다른 샵',
          title: null,
          intro: '그대로예요',
          photoPath: photoOf(other.shopId, 'c'),
        },
      ]);
    });
  });

  it('전에 개인정보를 지운 샵의 폴더에 남은 사진 파일만 읽는다. 되살린 샵, 아직 안 지운 샵, 오늘 지운 샵, 탈퇴하지 않은 샵의 파일은 읽지 않는다(#1023 서-11)', async () => {
    await withRollback(async (tx) => {
      const erased = await withdrawOwner(tx, daysAgo(40));
      const today = await withdrawOwner(tx, daysAgo(30));
      const waiting = await withdrawOwner(tx, daysAgo(10));
      const restored = await withdrawOwner(tx, daysAgo(40));
      const open = await createTestShop(tx, { status: 'approved' });
      // 생기지 않아야 하는 모양: 계정은 지웠는데 샵은 탈퇴 상태가 아니다. 사진을 지우지 않는다
      const alive = await withdrawOwner(tx, daysAgo(40));
      const end = (
        { withdrawalId }: { withdrawalId: string },
        set: { erasedAt: Date } | { restoredAt: Date },
      ) => tx.update(accountWithdrawals).set(set).where(eq(accountWithdrawals.id, withdrawalId));
      await end(erased, { erasedAt: daysAgo(1) });
      await end(alive, { erasedAt: daysAgo(1) });
      await end(today, { erasedAt: NOW });
      await end(restored, { restoredAt: daysAgo(35) });
      await tx
        .update(shops)
        .set({ status: 'approved' })
        .where(inArray(shops.id, [restored.shopId, alive.shopId]));

      // 테스트 DB에는 Storage 표가 없어서 쓰는 칸만 만들고, 끝나면 같이 되돌린다
      await tx.execute(sql`create schema if not exists storage`);
      await tx.execute(
        sql`create table if not exists storage.objects (bucket_id text, name text, created_at timestamptz)`,
      );
      const designerPhoto = `${erased.shopId}/designers/d-1/me.png`;
      const files: [bucket: string, name: string][] = [
        ['shop-images', `${erased.shopId}/main.jpg`],
        ['shop-images', designerPhoto],
        ['business-docs', `${erased.shopId}/doc.jpg`],
        ['shop-images', `misc/${erased.shopId}/guide.jpg`],
        ['shop-images', `${today.shopId}/today.jpg`],
        ['shop-images', `${waiting.shopId}/waiting.jpg`],
        ['shop-images', `${restored.shopId}/restored.jpg`],
        ['shop-images', `${open.shopId}/open.jpg`],
        ['shop-images', `${alive.shopId}/alive.jpg`],
      ];
      for (const [bucket, name] of files) {
        await tx.execute(
          sql`insert into storage.objects (bucket_id, name, created_at) values (${bucket}, ${name}, now())`,
        );
      }

      const names = files.map(([, name]) => name);
      const leftover = await readLeftoverShopFiles(tx, { erasedBefore: NOW });
      expect(leftover.filter((path) => names.includes(path)).sort()).toEqual(
        [designerPhoto, `${erased.shopId}/main.jpg`].sort(),
      );
    });
  });

  it('원장님: AI 입점 심사(A-115)에서 읽은 값을 지우고 걸린 이유는 코드만 차례대로 남긴다. 다른 샵의 심사는 그대로', async () => {
    await withRollback(async (tx) => {
      const owner = await withdrawOwner(tx, daysAgo(31));
      const other = await createTestShop(tx);
      const read = {
        businessRegistrationNumber: '123-45-67891',
        businessName: '테스트 미용실',
        representativeName: '박원장',
        openedOn: '2026-01-01',
        address: '경기도 안산시 단원구 테스트로 1',
        businessType: '서비스업',
        businessItem: '미용업',
      };
      const issues = [
        { code: 'representative_mismatch', applied: '테스트 원장', document: '박원장' },
        { code: 'same_business_shops', count: 2 },
        { code: 'outside_service_area', applied: '경기 수원시 장안구' },
      ];
      const review = (shopId: string, appliedAt: Date) => ({
        shopId,
        appliedAt,
        checkedAt: appliedAt,
        model: 'claude-haiku-5-5',
        readValues: read,
      });
      await tx.insert(shopReviews).values([
        { ...review(owner.shopId, daysAgo(60)), result: 'needs_admin', issues },
        { ...review(owner.shopId, daysAgo(50)), result: 'auto_approved', issues: [] },
        { ...review(other.shopId, daysAgo(60)), result: 'needs_admin', issues },
      ]);

      await eraseOwnerData(tx, {
        withdrawalId: owner.withdrawalId,
        ownerId: owner.ownerId,
        now: NOW,
      });

      const rows = async (shopId: string) =>
        tx
          .select({
            result: shopReviews.result,
            readValues: shopReviews.readValues,
            issues: shopReviews.issues,
            model: shopReviews.model,
            erasedAt: shopReviews.erasedAt,
          })
          .from(shopReviews)
          .where(eq(shopReviews.shopId, shopId))
          .orderBy(shopReviews.appliedAt);
      expect(await rows(owner.shopId)).toEqual([
        {
          result: 'needs_admin',
          readValues: null,
          issues: [
            { code: 'representative_mismatch' },
            { code: 'same_business_shops' },
            { code: 'outside_service_area' },
          ],
          model: 'claude-haiku-5-5',
          erasedAt: NOW,
        },
        {
          result: 'auto_approved',
          readValues: null,
          issues: [],
          model: 'claude-haiku-5-5',
          erasedAt: NOW,
        },
      ]);
      expect(await rows(other.shopId)).toEqual([
        {
          result: 'needs_admin',
          readValues: read,
          issues,
          model: 'claude-haiku-5-5',
          erasedAt: null,
        },
      ]);
    });
  });

  it('문의는 지우지 않는다. 고객·원장님 문의의 내용과 사진 경로가 그대로 남는다(3년 보관, A-116 #703)', async () => {
    await withRollback(async (tx) => {
      const customer = await withdrawCustomer(tx, daysAgo(31));
      const owner = await withdrawOwner(tx, daysAgo(31));
      const customerPhoto = `customers/${customer.customerId}/a.jpg`;
      const ownerPhoto = `owners/${owner.ownerId}/a.jpg`;
      await tx.insert(inquiries).values([
        {
          customerId: customer.customerId,
          category: 'other',
          body: '고객 문의',
          photoPaths: [customerPhoto],
        },
        {
          ownerId: owner.ownerId,
          category: 'other',
          body: '원장님 문의',
          photoPaths: [ownerPhoto],
        },
      ]);
      await eraseCustomerData(tx, { ...customer, now: NOW });
      const files = await eraseOwnerData(tx, { ...owner, now: NOW });
      expect([...files.businessDocPaths, ...files.shopImagePaths]).not.toContain(ownerPhoto);

      const read = (column: typeof inquiries.customerId | typeof inquiries.ownerId, id: string) =>
        tx
          .select({ body: inquiries.body, photoPaths: inquiries.photoPaths })
          .from(inquiries)
          .where(eq(column, id));
      expect(await read(inquiries.customerId, customer.customerId)).toEqual([
        { body: '고객 문의', photoPaths: [customerPhoto] },
      ]);
      expect(await read(inquiries.ownerId, owner.ownerId)).toEqual([
        { body: '원장님 문의', photoPaths: [ownerPhoto] },
      ]);
    });
  });

  it('로그인 정보는 계정이 모두 탈퇴했고 끝나지 않은 탈퇴 기록이 없는 사람만 지운다. 지우면 이메일만 비우고 같은 사람 표시는 남긴다', async () => {
    await withRollback(async (tx) => {
      const done = await withdrawCustomer(tx, daysAgo(40));
      await tx
        .update(accountWithdrawals)
        .set({ erasedAt: daysAgo(10) })
        .where(eq(accountWithdrawals.id, done.withdrawalId));
      await tx
        .update(profiles)
        .set({ identityHash: 'hash-done' })
        .where(eq(profiles.id, done.userId));
      // 고객 계정은 지웠지만 같은 로그인의 원장님 계정은 쓰는 중
      const ownerStillActive = await withdrawCustomer(tx, daysAgo(40));
      await tx
        .update(accountWithdrawals)
        .set({ erasedAt: daysAgo(10) })
        .where(eq(accountWithdrawals.id, ownerStillActive.withdrawalId));
      await tx
        .insert(owners)
        .values({ userId: ownerStillActive.userId, name: '김원장', phone: '010-0000-0000' });
      // 아직 30일이 안 됨
      const waiting = await withdrawCustomer(tx, daysAgo(3));
      // 운영자
      const admin = await withdrawCustomer(tx, daysAgo(40));
      await tx
        .update(accountWithdrawals)
        .set({ erasedAt: daysAgo(10) })
        .where(eq(accountWithdrawals.id, admin.withdrawalId));
      await tx.update(profiles).set({ isAdmin: true }).where(eq(profiles.id, admin.userId));
      // 탈퇴한 적 없는 사람
      const never = await createTestCustomer(tx);

      const mine = new Set(
        [done, ownerStillActive, waiting, admin, never].map((person) => person.userId),
      );
      const pick = async () =>
        (await readProfilesToForget(tx, { limit: 1000 }))
          .map((row) => row.userId)
          .filter((userId) => mine.has(userId));
      expect(await pick()).toEqual([done.userId]);

      await forgetProfileEmail(tx, done.userId);
      const [profile] = await tx.select().from(profiles).where(eq(profiles.id, done.userId));
      expect(profile).toMatchObject({ email: null, identityHash: 'hash-done' });
      // 이메일을 비운 사람은 다시 고르지 않는다
      expect(await pick()).toEqual([]);
    });
  });

  it.each([
    ['승인된 샵이 바꾸려던 새 등록증은 지금 등록증과 같이', 'shops/a/waiting.pdf', 2],
    ['승인 전 샵은 지금 등록증이 기다리던 파일이라 한 번만', 'shops/a/current.pdf', 1],
  ])("'가리기 대기'의 %s 지울 파일로 주고 줄을 지운다(#907)", async (_, path, count) => {
    await withRollback(async (tx) => {
      const owner = await withdrawOwner(tx, daysAgo(31));
      await tx
        .update(shops)
        .set({ businessDocPath: 'shops/a/current.pdf' })
        .where(eq(shops.id, owner.shopId));
      await recordBusinessDocIntake(tx, {
        shopId: owner.shopId,
        path,
        wait: 'ai_limit',
        now: daysAgo(31),
      });
      const files = await eraseOwnerData(tx, {
        withdrawalId: owner.withdrawalId,
        ownerId: owner.ownerId,
        now: NOW,
      });
      expect(files.businessDocPaths).toHaveLength(count);
      expect(files.businessDocPaths).toEqual(expect.arrayContaining(['shops/a/current.pdf', path]));
      expect(
        await tx.select().from(businessDocWaits).where(eq(businessDocWaits.shopId, owner.shopId)),
      ).toEqual([]);
    });
  });
});
