// 문의하기 표(마이그레이션 0030, C-109·S-413·A-116, #702)를 실제 DB(TEST_DATABASE_URL이 있을 때만)로 확인한다.
// - 보낸 계정은 고객·원장님 중 하나만이고, 유형은 그 계정 종류의 목록 안에서만이다
// - 공백만 있는 내용·답변은 막는다(btrim, 줄바꿈·탭만 있는 내용은 저장 함수가 막는다). 접수됨이면 답변 칸이 모두 비고, 답변 완료면 모두 찬다(답변은 한 번, 🟡)
// - 관련 예약·답변한 운영자는 실제 줄을 가리킨다
// 내용 길이·사진 장수·사진 경로가 그 계정 폴더인지는 저장 함수가 본다(DB가 보지 않는다)

import { randomUUID } from 'node:crypto';

import { DrizzleQueryError, eq } from 'drizzle-orm';
import { afterAll, expect, it } from 'vitest';

import { inquiries, owners } from '@/db/schema';

import { createTestCustomer, createTestReservation, createTestShop } from '../../tests/db/fixtures';
import { closeTestDb, describeDb, type TestTx, withRollback } from '../../tests/db/test-db';

const ANSWERED_AT = new Date('2026-12-03T10:00:00+09:00');

/** savepoint 안에서 돌려 실패한 DB 오류를 돌려준다. 성공하면 undefined */
async function failure(tx: TestTx, run: (t: TestTx) => Promise<unknown>): Promise<unknown> {
  try {
    await tx.transaction(async (t) => {
      await run(t);
    });
  } catch (error) {
    return error instanceof DrizzleQueryError ? error.cause : error;
  }
  return undefined;
}

/** 고객 계정 하나, 원장님 계정 하나(샵 포함), 답변할 운영자로 쓸 로그인 정보 하나 */
async function accounts(tx: TestTx) {
  const customer = await createTestCustomer(tx);
  const shop = await createTestShop(tx, { status: 'approved' });
  const [owner] = await tx
    .select({ id: owners.id })
    .from(owners)
    .where(eq(owners.userId, shop.createdBy));
  const admin = await createTestCustomer(tx);
  return {
    customerId: customer.customerId,
    ownerId: owner.id,
    shop,
    adminUserId: admin.userId,
  };
}

const checkFailure = (constraint: string) => ({ code: '23514', constraint_name: constraint });

describeDb('문의하기 표 (실제 DB)', () => {
  afterAll(closeTestDb);

  it('고객·원장님 문의는 접수됨·빈 사진 목록이 기본이고, 답변 완료로 답변·운영자·시각을 한 번에 채운다', async () => {
    await withRollback(async (tx) => {
      const { customerId, ownerId, shop, adminUserId } = await accounts(tx);
      const { reservation } = await createTestReservation(
        tx,
        shop,
        customerId,
        '10:00',
        '11:00',
        'completed',
      );
      const [mine] = await tx
        .insert(inquiries)
        .values({
          customerId,
          category: 'booking_payment',
          body: '환불이 언제 들어오나요?',
          photoPaths: [`customers/${customerId}/a.jpg`, `customers/${customerId}/b.png`],
          reservationId: reservation.id,
        })
        .returning();
      expect(mine).toMatchObject({
        customerId,
        ownerId: null,
        status: 'open',
        photoPaths: [`customers/${customerId}/a.jpg`, `customers/${customerId}/b.png`],
        reservationId: reservation.id,
        answer: null,
        answeredBy: null,
        answeredAt: null,
      });
      const [owner] = await tx
        .insert(inquiries)
        .values({ ownerId, category: 'listing', body: '매물 등록이 안 돼요' })
        .returning();
      expect(owner).toMatchObject({ customerId: null, ownerId, status: 'open', photoPaths: [] });

      await tx
        .update(inquiries)
        .set({
          status: 'answered',
          answer: '영업일 기준 3일 안에 들어와요',
          answeredBy: adminUserId,
          answeredAt: ANSWERED_AT,
        })
        .where(eq(inquiries.id, mine.id));
      const [answered] = await tx.select().from(inquiries).where(eq(inquiries.id, mine.id));
      expect(answered).toMatchObject({
        status: 'answered',
        answer: '영업일 기준 3일 안에 들어와요',
        answeredBy: adminUserId,
        answeredAt: ANSWERED_AT,
      });
    });
  });

  it('보낸 계정은 고객·원장님 중 하나만이다(둘 다 비거나 둘 다 차면 막는다)', async () => {
    await withRollback(async (tx) => {
      const { customerId, ownerId } = await accounts(tx);
      const insert = (sender: { customerId?: string; ownerId?: string }) => (t: TestTx) =>
        t.insert(inquiries).values({ ...sender, category: 'bug', body: '오류가 나요' });
      expect(await failure(tx, insert({}))).toMatchObject(checkFailure('inquiries_sender_check'));
      expect(await failure(tx, insert({ customerId, ownerId }))).toMatchObject(
        checkFailure('inquiries_sender_check'),
      );
      expect(await failure(tx, insert({ customerId }))).toBeUndefined();
      expect(await failure(tx, insert({ ownerId }))).toBeUndefined();
    });
  });

  it('유형은 그 계정 종류의 목록 안에서만이다(오류 신고·의견·기타는 둘 다)', async () => {
    await withRollback(async (tx) => {
      const { customerId, ownerId } = await accounts(tx);
      const insert =
        (sender: { customerId?: string; ownerId?: string }, category: string) => (t: TestTx) =>
          t.insert(inquiries).values({ ...sender, category, body: '물어볼게요' });
      for (const category of ['listing', 'onboarding', 'booking_settlement', 'unknown']) {
        expect(await failure(tx, insert({ customerId }, category)), category).toMatchObject(
          checkFailure('inquiries_category_check'),
        );
      }
      for (const category of ['how_to', 'booking_payment', 'unknown']) {
        expect(await failure(tx, insert({ ownerId }, category)), category).toMatchObject(
          checkFailure('inquiries_category_check'),
        );
      }
      for (const category of ['bug', 'feedback', 'other']) {
        expect(await failure(tx, insert({ customerId }, category)), category).toBeUndefined();
        expect(await failure(tx, insert({ ownerId }, category)), category).toBeUndefined();
      }
    });
  });

  it('공백만 있는 내용은 막는다(줄바꿈·탭만 있는 내용은 저장 함수가 막는다)', async () => {
    await withRollback(async (tx) => {
      const { customerId } = await accounts(tx);
      for (const body of ['', '   ']) {
        expect(
          await failure(tx, (t) =>
            t.insert(inquiries).values({ customerId, category: 'other', body }),
          ),
          JSON.stringify(body),
        ).toMatchObject(checkFailure('inquiries_body_check'));
      }
    });
  });

  it('접수됨이면 답변 칸이 모두 비고, 답변 완료면 답변·운영자·시각이 모두 찬다', async () => {
    await withRollback(async (tx) => {
      const { customerId, adminUserId } = await accounts(tx);
      const full = { answer: '답변이에요', answeredBy: adminUserId, answeredAt: ANSWERED_AT };
      const insert = (status: 'open' | 'answered', answer: Partial<typeof full>) => (t: TestTx) =>
        t
          .insert(inquiries)
          .values({ customerId, category: 'other', body: '질문', status, ...answer });
      const cases: ['open' | 'answered', Partial<typeof full>][] = [
        ['open', full],
        ['open', { answer: full.answer }],
        ['answered', {}],
        ['answered', { answer: full.answer, answeredAt: ANSWERED_AT }],
        ['answered', { answeredBy: adminUserId, answeredAt: ANSWERED_AT }],
      ];
      for (const [status, answer] of cases) {
        expect(
          await failure(tx, insert(status, answer)),
          `${status} ${Object.keys(answer).join(',')}`,
        ).toMatchObject(checkFailure('inquiries_answered_check'));
      }
      expect(await failure(tx, insert('answered', full))).toBeUndefined();
      expect(await failure(tx, insert('open', {}))).toBeUndefined();
    });
  });

  it('답변도 빈칸만은 막는다', async () => {
    await withRollback(async (tx) => {
      const { customerId, adminUserId } = await accounts(tx);
      expect(
        await failure(tx, (t) =>
          t.insert(inquiries).values({
            customerId,
            category: 'other',
            body: '질문',
            status: 'answered',
            answer: '   ',
            answeredBy: adminUserId,
            answeredAt: ANSWERED_AT,
          }),
        ),
      ).toMatchObject(checkFailure('inquiries_answer_check'));
    });
  });

  it('상태는 접수됨·답변 완료뿐이고, 관련 예약·답변한 운영자는 실제 줄을 가리킨다', async () => {
    await withRollback(async (tx) => {
      const { customerId, adminUserId } = await accounts(tx);
      expect(
        await failure(tx, (t) =>
          t.insert(inquiries).values({
            customerId,
            category: 'other',
            body: '질문',
            status: 'closed',
            // 답변 칸을 채워서 답변 칸 check가 아니라 상태 check가 걸리게 한다
            answer: '답변',
            answeredBy: adminUserId,
            answeredAt: ANSWERED_AT,
          }),
        ),
      ).toMatchObject(checkFailure('inquiries_status_check'));
      expect(
        await failure(tx, (t) =>
          t.insert(inquiries).values({
            customerId,
            category: 'other',
            body: '질문',
            reservationId: randomUUID(),
          }),
        ),
      ).toMatchObject({
        code: '23503',
        constraint_name: 'inquiries_reservation_id_reservations_id_fk',
      });
      expect(
        await failure(tx, (t) =>
          t.insert(inquiries).values({
            customerId,
            category: 'other',
            body: '질문',
            status: 'answered',
            answer: '답변',
            answeredBy: randomUUID(),
            answeredAt: ANSWERED_AT,
          }),
        ),
      ).toMatchObject({ code: '23503', constraint_name: 'inquiries_answered_by_profiles_id_fk' });
    });
  });
});
