// 운영자 문의 화면(A-116)의 조회와 답변 저장을 실제 DB(TEST_DATABASE_URL이 있을 때만)로 확인한다.
// - 답변 대기 탭은 오래된 것부터, 모두 탭은 최근 것부터. 보낸 사람(고객 이름·원장님 샵), 관련 예약, 사진 수
// - 디자이너·매니저가 보낸 문의도 지금 연결된 샵과 역할로 보이고 샵 이름으로 찾힌다. 연결이 끝나면 사람 이름(S-415, #1086 리뷰)
// - 상세의 관련 예약과 답변한 운영자, 첫 화면 카드의 답변 대기 수
// - 답변은 한 번만 남는다(markInquiryAnswered)

import { eq } from 'drizzle-orm';
import { afterAll, expect, it } from 'vitest';

import { adminProfiles, customers, inquiries, owners, shopMembers, shops } from '@/db/schema';
import { inquiryExists, markInquiryAnswered } from '@/server/inquiries/admin-store';
import { INQUIRY_CATEGORY_LABELS } from '@/server/inquiries/rules';

import {
  createTestCustomer,
  createTestDesigner,
  createTestReservation,
  createTestShop,
  createTestUser,
} from '../../../../tests/db/fixtures';
import { closeTestDb, describeDb, type TestTx, withRollback } from '../../../../tests/db/test-db';
import { ADMIN_PAGE_SIZE } from '../lookup';
import { weeklyCountText } from './format';
import {
  countInquiries,
  countOpenInquiries,
  selectAdminInquiries,
  selectAdminInquiryDetail,
  selectWeeklyInquiryCounts,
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
        const total = await countInquiries(tx, tab, { query });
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

  it('받은 날·유형·보낸 사람으로 거르고 받은 시각으로 정렬한다. 탭의 수도 거른 것만 센다(#1075)', async () => {
    await withRollback(async (tx) => {
      const { owner, customer, ids } = await seed(tx);
      const key = crypto.randomUUID().slice(0, 8);
      await tx
        .update(customers)
        .set({ name: `김 손님 ${key}` })
        .where(eq(customers.id, customer.customerId));
      await tx
        .update(owners)
        .set({ name: `박 원장 ${key}` })
        .where(eq(owners.id, owner.id));
      const read = async (
        search: Omit<Parameters<typeof selectAdminInquiries>[1], 'tab' | 'page' | 'total'>,
        tab: 'open' | 'all' = 'all',
      ) => {
        const total = await countInquiries(tx, tab, { query: key, ...search });
        const { rows } = await selectAdminInquiries(tx, {
          tab,
          query: key,
          ...search,
          page: 1,
          total,
        });
        expect(rows).toHaveLength(total);
        return rows
          .map((row) => Object.entries(ids).find(([, id]) => id === row.id)?.[0])
          .join(' > ');
      };

      expect(await read({})).toBe('third > second > first');
      // 받은 날(한국 날짜, 둘 다 포함)
      expect(await read({ from: '2026-12-02', to: '2026-12-02' })).toBe('second');
      expect(await read({ from: '2026-12-02' })).toBe('third > second');
      expect(await read({ to: '2026-12-01' })).toBe('first');
      expect(await read({ category: 'feedback' })).toBe('third');
      expect(await read({ sender: 'customer' })).toBe('third > first');
      expect(await read({ sender: 'owner' })).toBe('second');
      // 섞으면 모두 맞는 것만
      expect(await read({ sender: 'customer' }, 'open')).toBe('first');
      expect(await read({ sender: 'owner', category: 'feedback' })).toBe('');
      expect(await read({ sender: 'customer', from: '2026-12-03' })).toBe('third');

      const sorted = (direction: 'asc' | 'desc', tab: 'open' | 'all') =>
        read({ sort: { column: 'received', direction } }, tab);
      expect(await sorted('asc', 'all')).toBe('first > second > third');
      expect(await sorted('desc', 'all')).toBe('third > second > first');
      expect(await sorted('asc', 'open')).toBe('first > second');
      expect(await sorted('desc', 'open')).toBe('second > first');
    });
  });

  it('20건씩 쪽으로 나눠 끝까지 준다. 받은 시각이 모두 같아도 정렬마다 겹치거나 빠지지 않는다(#1010)', async () => {
    await withRollback(async (tx) => {
      const { customerId } = await createTestCustomer(tx);
      const body = `쪽 문의 ${crypto.randomUUID().slice(0, 8)}`;
      const count = 2 * ADMIN_PAGE_SIZE + 1;
      const made = await tx
        .insert(inquiries)
        .values(
          Array.from({ length: count }, () => ({
            customerId,
            category: 'bug',
            body,
            createdAt: kst('2026-12-01T09:00:00'),
          })),
        )
        .returning({ id: inquiries.id });
      const total = await countInquiries(tx, 'open', { query: body });
      expect(total).toBe(count);
      const ids = made.map((row) => row.id).toSorted();
      for (const [direction, expected] of [
        ['asc', ids],
        ['desc', ids.toReversed()],
      ] as const) {
        const found = [];
        for (const page of [1, 2, 3]) {
          const { rows } = await selectAdminInquiries(tx, {
            tab: 'open',
            query: body,
            sort: { column: 'received', direction },
            page,
            total,
          });
          found.push(...rows.map((row) => row.id));
        }
        expect(found, direction).toEqual(expected);
      }
    });
  });

  it('이번 주와 지난주(월요일 0시부터, 한국 시각)에 받은 문의를 유형마다 세고, 답변한 것도 센다(#703)', async () => {
    await withRollback(async (tx) => {
      const { customerId } = await createTestCustomer(tx);
      const adminUserId = await createTestUser(tx);
      await tx.insert(adminProfiles).values({ userId: adminUserId, name: '김운영' });
      // 다른 문의보다 훨씬 늦은 때로 본다. 2099-03-09와 2099-03-02는 월요일이다
      const receivedAt = (category: string, createdAt: string, answered = false) => ({
        customerId,
        category,
        body: '주간 문의',
        createdAt: kst(createdAt),
        ...(answered
          ? {
              status: 'answered',
              answer: '답변',
              answeredBy: adminUserId,
              answeredAt: kst(createdAt),
            }
          : {}),
      });
      await tx
        .insert(inquiries)
        .values([
          receivedAt('bug', '2099-03-01T23:59:59'),
          receivedAt('bug', '2099-03-02T00:00:00'),
          receivedAt('feedback', '2099-03-08T23:59:59', true),
          receivedAt('bug', '2099-03-09T00:00:00', true),
          receivedAt('bug', '2099-03-15T20:00:00'),
          receivedAt('booking_payment', '2099-03-10T12:00:00'),
        ]);
      const counts = async (now: string) => {
        const { thisWeek, lastWeek } = await selectWeeklyInquiryCounts(tx, kst(now));
        return [weeklyCountText(thisWeek), weeklyCountText(lastWeek)];
      };
      const label = INQUIRY_CATEGORY_LABELS;
      // 일요일 밤도 그 주다
      expect(await counts('2099-03-15T21:00:00')).toEqual([
        `3건 (${label.bug} 2, ${label.booking_payment} 1)`,
        `2건 (${label.bug} 1, ${label.feedback} 1)`,
      ]);
      // 월요일 0시가 되면 새 주다
      expect(await counts('2099-03-16T00:00:00')).toEqual([
        '0건',
        `3건 (${label.bug} 2, ${label.booking_payment} 1)`,
      ]);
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
        const total = await countInquiries(tx, 'all', { query });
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

  it('상세는 보낸 계정이 탈퇴했는지 알려 준다. 고객과 원장님을 따로 본다', async () => {
    await withRollback(async (tx) => {
      const { ids } = await seed(tx);
      const withdrawn = async () => [
        (await selectAdminInquiryDetail(tx, ids.first))?.senderWithdrawn,
        (await selectAdminInquiryDetail(tx, ids.second))?.senderWithdrawn,
      ];
      expect(await withdrawn()).toEqual([false, false]);

      const [sent] = await tx
        .select({ customerId: inquiries.customerId })
        .from(inquiries)
        .where(eq(inquiries.id, ids.first));
      const withdrawnAt = kst('2026-12-04T10:00:00');
      await tx.update(customers).set({ withdrawnAt }).where(eq(customers.id, sent.customerId!));
      expect(await withdrawn()).toEqual([true, false]);

      const [asked] = await tx
        .select({ ownerId: inquiries.ownerId })
        .from(inquiries)
        .where(eq(inquiries.id, ids.second));
      await tx.update(owners).set({ withdrawnAt }).where(eq(owners.id, asked.ownerId!));
      expect(await withdrawn()).toEqual([true, true]);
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
