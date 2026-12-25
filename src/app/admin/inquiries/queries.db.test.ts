// 운영자 문의 화면(A-116)의 조회와 답변 저장을 실제 DB(TEST_DATABASE_URL이 있을 때만)로 확인한다.
// - 답변 대기 탭은 오래된 것부터, 모두 탭은 최근 것부터. 보낸 사람(고객 이름·원장님 샵), 관련 예약, 사진 수
// - 디자이너·매니저가 보낸 문의도 지금 연결된 샵과 역할로 보이고 샵 이름으로 찾힌다. 연결이 끝나면 사람 이름(S-415, #1086 리뷰)
// - 상세의 관련 예약과 답변한 운영자, 첫 화면 카드의 답변 대기 수
// - 답변은 한 번만 남는다(markInquiryAnswered)

import { eq } from 'drizzle-orm';
import { afterAll, expect, it } from 'vitest';

import { adminProfiles, customers, inquiries, owners, shopMembers, shops } from '@/db/schema';
import { inquiryExists, markInquiryAnswered } from '@/server/inquiries/admin-store';

import {
  createTestCustomer,
  createTestDesigner,
  createTestReservation,
  createTestShop,
  createTestUser,
} from '../../../../tests/db/fixtures';
import { closeTestDb, describeDb, type TestTx, withRollback } from '../../../../tests/db/test-db';
import {
  countInquiries,
  countOpenInquiries,
  selectAdminInquiries,
  selectAdminInquiryDetail,
} from './queries';

const kst = (dateTime: string) => new Date(`${dateTime}+09:00`);

/** 고객 문의 둘(관련 예약·사진 있음 / 답변함)과 원장님 문의 하나 */
async function seed(tx: TestTx) {
  const shop = await createTestShop(tx, { status: 'approved', name: '문의 운영자 샵' });
  const [owner] = await tx
    .select({ id: owners.id })
    .from(owners)
    .where(eq(owners.userId, shop.createdBy));
  const customer = await createTestCustomer(tx);
  const { reservation } = await createTestReservation(
    tx,
    shop,
    customer.customerId,
    '10:00',
    '11:00',
    'completed',
  );
  const adminUserId = await createTestUser(tx);
  await tx.insert(adminProfiles).values({ userId: adminUserId, name: '김운영' });
  const [first, second, third] = await tx
    .insert(inquiries)
    .values([
      {
        customerId: customer.customerId,
        category: 'booking_payment',
        body: '환불이\n언제 들어오나요?',
        photoPaths: [
          `customers/${customer.customerId}/a.jpg`,
          `customers/${customer.customerId}/b.png`,
        ],
        reservationId: reservation.id,
        createdAt: kst('2026-12-01T09:00:00'),
      },
      {
        ownerId: owner.id,
        category: 'listing',
        body: '매물이 안 올라가요',
        createdAt: kst('2026-12-02T09:00:00'),
      },
      {
        customerId: customer.customerId,
        category: 'feedback',
        body: '좋아요',
        status: 'answered',
        answer: '고마워요',
        answeredBy: adminUserId,
        answeredAt: kst('2026-12-03T10:00:00'),
        createdAt: kst('2026-12-03T09:00:00'),
      },
    ])
    .returning({ id: inquiries.id });
  return {
    shop,
    owner,
    customer,
    reservation,
    adminUserId,
    ids: { first: first.id, second: second.id, third: third.id },
  };
}

describeDb('운영자 문의 화면 (실제 DB)', () => {
  afterAll(closeTestDb);

  it('답변 대기는 오래된 것부터, 모두는 최근 것부터 보낸 사람·관련 예약·사진 수와 함께 준다', async () => {
    await withRollback(async (tx) => {
      const { customer, owner, reservation, ids } = await seed(tx);
      const open = await countInquiries(tx, 'open');
      const all = await countInquiries(tx, 'all');
      expect(all - open).toBeGreaterThanOrEqual(1);

      const openRows = (await selectAdminInquiries(tx, { tab: 'open', page: 1, total: open })).rows;
      const mineOpen = openRows.filter((row) => [ids.first, ids.second].includes(row.id));
      expect(mineOpen.map((row) => row.id)).toEqual([ids.first, ids.second]);
      expect(openRows.map((row) => row.id)).not.toContain(ids.third);
      expect(mineOpen[0]).toEqual({
        id: ids.first,
        category: 'booking_payment',
        status: 'open',
        bodyPreview: '환불이 언제 들어오나요?',
        photoCount: 2,
        sender: { kind: 'customer', customerId: customer.customerId, name: '테스트 고객' },
        reservation: { id: reservation.id, code: reservation.code },
        createdAt: kst('2026-12-01T09:00:00'),
        answeredAt: null,
      });
      expect(mineOpen[1]).toMatchObject({
        sender: {
          kind: 'owner',
          ownerId: owner.id,
          name: '테스트 원장',
          shop: { name: '문의 운영자 샵', role: 'owner' },
        },
        reservation: null,
        photoCount: 0,
      });

      const allRows = (await selectAdminInquiries(tx, { tab: 'all', page: 1, total: all })).rows;
      expect(
        allRows.filter((row) => Object.values(ids).includes(row.id)).map((row) => row.id),
      ).toEqual([ids.third, ids.second, ids.first]);
    });
  });

  it('보낸 사람·샵(보낸 원장님의 샵, 관련 예약의 샵)·내용·예약번호로 찾고, 탭마다 맞는 문의 수를 센다(#1075)', async () => {
    await withRollback(async (tx) => {
      const { shop, owner, customer, reservation, ids } = await seed(tx);
      const key = crypto.randomUUID().slice(0, 8);
      await tx
        .update(customers)
        .set({ name: `김 손님 ${key}`, nickname: `별명 ${key}` })
        .where(eq(customers.id, customer.customerId));
      await tx
        .update(owners)
        .set({ name: `박 원장 ${key}` })
        .where(eq(owners.id, owner.id));
      await tx
        .update(shops)
        .set({ name: `문의 샵 ${key}` })
        .where(eq(shops.id, shop.shopId));
      const found = async (query: string, tab: 'open' | 'all' = 'all') => {
        const total = await countInquiries(tx, tab, query);
        const { rows } = await selectAdminInquiries(tx, { tab, query, page: 1, total });
        expect(rows, query).toHaveLength(total);
        return rows.map((row) => row.id);
      };
      expect(await found(`김손님${key}`)).toEqual([ids.third, ids.first]);
      expect(await found(`별명${key}`)).toEqual([ids.third, ids.first]);
      expect(await found(`박원장${key}`)).toEqual([ids.second]);
      // 샵 이름은 그 샵 원장님의 문의와 그 샵 예약에 대한 손님의 문의를 찾는다
      expect(await found(`문의샵${key}`)).toEqual([ids.second, ids.first]);
      // 내용은 줄이 바뀌어도 찾고, 보낸 사람과 같이 적으면 둘 다 맞는 것만
      expect(await found(`환불이언제 ${key}`)).toEqual([ids.first]);
      expect(await found(`${key} 좋아요`)).toEqual([ids.third]);
      expect(await found(reservation.code)).toEqual([ids.first]);
      // 답변 대기 탭은 답변하지 않은 것만, 오래된 것부터
      expect(await found(key, 'open')).toEqual([ids.first, ids.second]);
      expect(await found(`${key} 좋아요`, 'open')).toEqual([]);
    });
  });

  it('디자이너·매니저가 보낸 문의도 지금 연결된 샵과 역할로 보이고 샵 이름으로 찾힌다. 연결이 끝난 계정은 사람 이름', async () => {
    await withRollback(async (tx) => {
      const { shop, owner, ids } = await seed(tx);
      const key = crypto.randomUUID().slice(0, 8);
      const shopName = `연결 샵 ${key}`;
      await tx.update(shops).set({ name: shopName }).where(eq(shops.id, shop.shopId));
      // 다른 샵에 다시 연결된 계정은 지금 샵으로 보인다
      const nextShop = await createTestShop(tx, { name: `옮긴 샵 ${key}` });
      const [nextOwner] = await tx
        .select({ id: owners.id })
        .from(owners)
        .where(eq(owners.userId, nextShop.createdBy));

      /** 샵에 연결된 계정이 보낸 문의 */
      const ask = async (
        name: string,
        members: {
          shopId?: string;
          invitedBy?: string;
          isManager?: boolean;
          endedAt?: Date;
        }[],
      ) => {
        const [account] = await tx
          .insert(owners)
          .values({ userId: await createTestUser(tx), name, phone: '000-0000-0000' })
          .returning({ id: owners.id });
        for (const { shopId = shop.shopId, invitedBy = owner.id, isManager, endedAt } of members) {
          await tx.insert(shopMembers).values({
            shopId,
            ownerId: account.id,
            role: 'staff',
            isManager: isManager ?? false,
            designerId: isManager ? null : await createTestDesigner(tx, shopId, name),
            invitedBy,
            joinedAt: kst('2026-11-01T09:00:00'),
            ...(endedAt ? { endedAt, endReason: 'left', endedBy: account.id } : {}),
          });
        }
        const [inquiry] = await tx
          .insert(inquiries)
          .values({ ownerId: account.id, category: 'listing', body: `${name}의 문의` })
          .returning({ id: inquiries.id });
        return { ownerId: account.id, inquiryId: inquiry.id };
      };
      const ended = kst('2026-12-01T09:00:00');
      const designer = await ask('민지', [{}]);
      const manager = await ask('수아', [{ isManager: true }]);
      const left = await ask(`나간 사람 ${key}`, [{ endedAt: ended }]);
      const moved = await ask('옮긴 사람', [
        { endedAt: ended },
        { shopId: nextShop.shopId, invitedBy: nextOwner.id },
      ]);

      const senders = async (query: string) => {
        const total = await countInquiries(tx, 'all', query);
        const { rows } = await selectAdminInquiries(tx, { tab: 'all', query, page: 1, total });
        expect(rows, query).toHaveLength(total);
        return new Map(rows.map((row) => [row.id, row.sender]));
      };
      const expected = {
        designer: {
          kind: 'owner',
          ownerId: designer.ownerId,
          name: '민지',
          shop: { name: shopName, role: 'designer' },
        },
        left: { kind: 'owner', ownerId: left.ownerId, name: `나간 사람 ${key}`, shop: null },
      };
      // 샵 이름으로: 그 샵의 원장님·디자이너·매니저와 그 샵 예약에 대한 손님. 나간 사람과 옮긴 사람은 없다
      const ofShop = await senders(`연결샵${key}`);
      expect([...ofShop.keys()].sort()).toEqual(
        [ids.first, ids.second, designer.inquiryId, manager.inquiryId].sort(),
      );
      expect(ofShop.get(designer.inquiryId)).toEqual(expected.designer);
      expect(ofShop.get(manager.inquiryId)).toMatchObject({
        name: '수아',
        shop: { name: shopName, role: 'manager' },
      });
      const ofNext = await senders(`옮긴샵${key}`);
      expect([...ofNext.keys()]).toEqual([moved.inquiryId]);
      expect(ofNext.get(moved.inquiryId)).toMatchObject({
        shop: { name: `옮긴 샵 ${key}`, role: 'designer' },
      });
      expect((await senders(`나간사람${key}`)).get(left.inquiryId)).toEqual(expected.left);

      // 상세도 같다. 예약의 샵과 섞이지 않는다
      expect((await selectAdminInquiryDetail(tx, designer.inquiryId))?.sender).toEqual(
        expected.designer,
      );
      expect((await selectAdminInquiryDetail(tx, left.inquiryId))?.sender).toEqual(expected.left);
      expect(await selectAdminInquiryDetail(tx, ids.first)).toMatchObject({
        sender: { kind: 'customer', name: '테스트 고객' },
        reservation: { shopName },
      });
    });
  });

  it('상세는 관련 예약(샵·서비스·시작 시각)과 답변한 운영자 이름을 주고, 없는 문의는 null', async () => {
    await withRollback(async (tx) => {
      const { reservation, ids } = await seed(tx);
      expect(await selectAdminInquiryDetail(tx, ids.first)).toMatchObject({
        id: ids.first,
        body: '환불이\n언제 들어오나요?',
        photoPaths: [expect.stringMatching(/a\.jpg$/), expect.stringMatching(/b\.png$/)],
        reservation: {
          id: reservation.id,
          code: reservation.code,
          shopName: '문의 운영자 샵',
          menuName: expect.any(String),
          startAt: new Date('2026-11-01T10:00:00+09:00'),
        },
        answer: null,
        answeredByName: null,
      });
      expect(await selectAdminInquiryDetail(tx, ids.third)).toMatchObject({
        status: 'answered',
        answer: '고마워요',
        answeredAt: kst('2026-12-03T10:00:00'),
        answeredByName: '김운영',
      });
      expect(await selectAdminInquiryDetail(tx, crypto.randomUUID())).toBeNull();
    });
  });

  it('답변은 한 번만 남고(두 번째는 false), 첫 화면 카드는 답변 대기 수와 가장 오래된 문의 시각', async () => {
    await withRollback(async (tx) => {
      const { adminUserId, ids } = await seed(tx);
      const before = await countOpenInquiries(tx);
      expect(before.count).toBeGreaterThanOrEqual(2);

      const answer = (text: string) =>
        markInquiryAnswered(tx, {
          inquiryId: ids.second,
          answer: text,
          adminId: adminUserId,
          now: kst('2026-12-03T11:00:00'),
        });
      expect(await answer('다시 올려 보세요')).toBe(true);
      expect(await answer('두 번째 답변')).toBe(false);
      expect(await selectAdminInquiryDetail(tx, ids.second)).toMatchObject({
        status: 'answered',
        answer: '다시 올려 보세요',
        answeredByName: '김운영',
      });
      expect((await countOpenInquiries(tx)).count).toBe(before.count - 1);
      expect(await inquiryExists(tx, ids.second)).toBe(true);
      expect(await inquiryExists(tx, crypto.randomUUID())).toBe(false);
    });
  });
});
