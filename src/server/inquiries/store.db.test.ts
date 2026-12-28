// 문의하기(C-109·S-413, #719) 저장·조회를 실제 DB(TEST_DATABASE_URL이 있을 때만)로 확인한다.
// - 고객은 본인 문의·본인 예약만, 원장님은 본인 계정 문의·본인 샵 예약만 읽는다(X-102)
// - 이미 다른 문의에 붙은 사진 경로를 찾는다
// - 방금 보낸 똑같은 문의를 찾는다(#1127). 동시에 보내는 것은 resend-concurrency.db.test.ts가 본다
// 버킷에 파일이 있는지(storage.objects)는 테스트 DB에 Storage 표가 없어서 actions.test.ts가 가짜로 본다

import { eq, sql } from 'drizzle-orm';
import { afterAll, expect, it } from 'vitest';

import { inquiries, owners, slots } from '@/db/schema';
import { INQUIRY_RESEND_MINUTES } from '@/server/policy/inquiries';

import {
  createTestCustomer,
  createTestDesigner,
  createTestReservation,
  createTestShop,
  type TestShop,
} from '../../../tests/db/fixtures';
import { closeTestDb, describeDb, type TestTx, withRollback } from '../../../tests/db/test-db';
import type { InquirySender } from './sender';
import {
  findResentInquiry,
  type InquiryDraft,
  insertInquiry,
  readAttachedInquiryPhotos,
  readSenderReservation,
  selectSenderInquiries,
  selectSenderInquiry,
} from './store';

const at = (hm: string) => new Date(`2026-11-01T${hm}:00+09:00`);

async function ownerOf(tx: TestTx, shop: TestShop): Promise<InquirySender> {
  const [owner] = await tx
    .select({ id: owners.id })
    .from(owners)
    .where(eq(owners.userId, shop.createdBy));
  return {
    kind: 'owner',
    userId: shop.createdBy,
    ownerId: owner.id,
    shopId: shop.shopId,
    role: 'owner',
    designerId: null,
  };
}

async function customer(tx: TestTx): Promise<InquirySender> {
  const { userId, customerId } = await createTestCustomer(tx);
  return { kind: 'customer', userId, customerId };
}

const customerId = (sender: InquirySender) => (sender.kind === 'customer' ? sender.customerId : '');

describeDb('문의하기 저장·조회 (실제 DB)', () => {
  afterAll(closeTestDb);

  it('보낸 계정의 문의만 최근 것부터 읽고, 관련 예약은 샵 이름·시작 시각·서비스와 같이 준다', async () => {
    await withRollback(async (tx) => {
      const shop = await createTestShop(tx, { status: 'approved', name: '문의 테스트 샵' });
      const [me, other] = [await customer(tx), await customer(tx)];
      const owner = await ownerOf(tx, shop);
      const { reservation } = await createTestReservation(
        tx,
        shop,
        customerId(me),
        '10:00',
        '11:00',
        'completed',
      );
      const save = (sender: InquirySender, body: string, reservationId: string | null = null) =>
        insertInquiry(tx, {
          sender,
          category: sender.kind === 'customer' ? 'booking_payment' : 'listing',
          body,
          photoPaths: [],
          reservationId,
        });
      const older = await save(me, '예약 문의', reservation.id);
      const newer = await save(me, '두 번째 문의');
      await save(other, '다른 고객 문의');
      const ownerInquiry = await save(owner, '원장님 문의', reservation.id);
      // 한 트랜잭션 안이라 받은 시각이 같아서 따로 정한다
      await tx
        .update(inquiries)
        .set({ createdAt: at('09:00') })
        .where(eq(inquiries.id, older.id));
      await tx
        .update(inquiries)
        .set({ createdAt: at('10:00') })
        .where(eq(inquiries.id, newer.id));

      const mine = await selectSenderInquiries(tx, me);
      expect(mine.map((row) => row.id)).toEqual([newer.id, older.id]);
      expect(mine[1]).toEqual({
        id: older.id,
        category: 'booking_payment',
        body: '예약 문의',
        photoPaths: [],
        status: 'open',
        answer: null,
        answeredAt: null,
        createdAt: at('09:00'),
        reservation: {
          id: reservation.id,
          shopName: '문의 테스트 샵',
          startAt: at('10:00'),
          menuName: expect.any(String),
        },
      });
      expect(mine[0].reservation).toBeNull();
      // 원장님은 원장님 계정이 보낸 문의만(같은 예약을 붙인 고객 문의는 보이지 않는다)
      expect((await selectSenderInquiries(tx, owner)).map((row) => row.id)).toEqual([
        ownerInquiry.id,
      ]);
    });
  });

  it('문의 하나는 보낸 계정만 읽는다(남의 문의·다른 종류 계정은 null)', async () => {
    await withRollback(async (tx) => {
      const shop = await createTestShop(tx, { status: 'approved' });
      const [me, other] = [await customer(tx), await customer(tx)];
      const owner = await ownerOf(tx, shop);
      const saved = await insertInquiry(tx, {
        sender: me,
        category: 'bug',
        body: '오류가 나요',
        photoPaths: [`customers/${customerId(me)}/a.jpg`],
        reservationId: null,
      });
      const read = (sender: InquirySender) =>
        selectSenderInquiry(tx, { sender, inquiryId: saved.id });
      expect(await read(me)).toMatchObject({
        id: saved.id,
        body: '오류가 나요',
        photoPaths: [`customers/${customerId(me)}/a.jpg`],
      });
      expect(await read(other)).toBeNull();
      expect(await read(owner)).toBeNull();
    });
  });

  it('관련 예약: 고객은 본인 예약만, 원장님은 본인 샵 예약만, 디자이너는 자기 디자이너의 예약만', async () => {
    await withRollback(async (tx) => {
      const shop = await createTestShop(tx, { status: 'approved', name: '내 샵' });
      const otherShop = await createTestShop(tx, { status: 'approved' });
      const [me, other] = [await customer(tx), await customer(tx)];
      const owner = await ownerOf(tx, shop);
      const mine = await createTestReservation(
        tx,
        shop,
        customerId(me),
        '10:00',
        '11:00',
        'confirmed',
      );
      const elsewhere = await createTestReservation(
        tx,
        otherShop,
        customerId(me),
        '12:00',
        '13:00',
        'confirmed',
      );
      const read = (sender: InquirySender, reservationId: string) =>
        readSenderReservation(tx, { sender, reservationId });

      expect(await read(me, mine.reservation.id)).toEqual({
        id: mine.reservation.id,
        shopName: '내 샵',
        startAt: at('10:00'),
        menuName: expect.any(String),
      });
      expect(await read(other, mine.reservation.id)).toBeNull();
      expect(await read(owner, mine.reservation.id)).toMatchObject({ id: mine.reservation.id });
      expect(await read(owner, elsewhere.reservation.id)).toBeNull();

      // 디자이너(S-415): 정하지 않음·다른 디자이너의 예약은 문의에 붙이지 못한다
      const minji = await createTestDesigner(tx, shop.shopId, '민지');
      const seoyeon = await createTestDesigner(tx, shop.shopId, '서연', { sortOrder: 1 });
      const designer = { ...owner, role: 'designer', designerId: minji } as InquirySender;
      // 디자이너 번호와 이름은 같이 넣는다(0040)
      const assign = (designerName: string, designerId: string) =>
        tx.update(slots).set({ designerName, designerId }).where(eq(slots.id, mine.slot.id));
      expect(await read(designer, mine.reservation.id)).toBeNull();
      await assign('서연', seoyeon);
      expect(await read(designer, mine.reservation.id)).toBeNull();
      await assign('민지', minji);
      expect(await read(designer, mine.reservation.id)).toMatchObject({ id: mine.reservation.id });
      expect(await read(me, crypto.randomUUID())).toBeNull();
    });
  });

  it('똑같은 문의는 유형·내용·사진·관련 예약이 모두 같고, 그 계정이 10분 안에 보냈고, 답변 전인 것만이다(#1127)', async () => {
    await withRollback(async (tx) => {
      const shop = await createTestShop(tx, { status: 'approved' });
      const [me, other] = [await customer(tx), await customer(tx)];
      const owner = await ownerOf(tx, shop);
      const { reservation } = await createTestReservation(
        tx,
        shop,
        customerId(me),
        '10:00',
        '11:00',
        'completed',
      );
      const [a, b] = ['a', 'b'].map((name) => `customers/${customerId(me)}/${name}.jpg`);
      // 두 계정 종류에 다 있는 유형으로 원장님 문의와도 견준다
      const draft: InquiryDraft = {
        sender: me,
        category: 'bug',
        body: '화면이 멈춰요',
        photoPaths: [a, b],
        reservationId: reservation.id,
      };
      const plain: InquiryDraft = { ...draft, photoPaths: [], reservationId: null };
      const saved = await insertInquiry(tx, draft);
      const find = async (change: Partial<InquiryDraft> = {}) =>
        (await findResentInquiry(tx, { ...draft, ...change }))?.id ?? null;

      expect(await findResentInquiry(tx, draft)).toEqual(saved);
      // 하나라도 다르면 따로 보낸 문의다
      expect(await find({ category: 'other' })).toBeNull();
      expect(await find({ body: '화면이 멈춰요.' })).toBeNull();
      expect(await find({ photoPaths: [a] })).toBeNull();
      expect(await find({ photoPaths: [] })).toBeNull();
      expect(await find({ reservationId: null })).toBeNull();
      // 남이 보낸 문의는 찾지 않는다(X-102)
      expect(await find({ sender: other })).toBeNull();
      expect(await find({ sender: owner })).toBeNull();

      // 사진·관련 예약이 없는 문의도 찾는다
      expect(await findResentInquiry(tx, plain)).toBeNull();
      const savedPlain = await insertInquiry(tx, plain);
      expect(await findResentInquiry(tx, plain)).toEqual(savedPlain);
      // 예약 없이 보낸 문의를, 예약을 붙여 보내는 문의와 같다고 보지 않는다
      expect(await find({ photoPaths: [] })).toBeNull();

      // 딱 10분이 되면 새 문의로 받는다
      const sentAgo = (ago: ReturnType<typeof sql>) =>
        tx
          .update(inquiries)
          .set({ createdAt: sql`now() - ${ago}` })
          .where(eq(inquiries.id, saved.id));
      const window = sql`make_interval(mins => ${INQUIRY_RESEND_MINUTES}::int)`;
      await sentAgo(sql`(${window} - interval '1 second')`);
      expect(await find()).toBe(saved.id);
      await sentAgo(window);
      expect(await find()).toBeNull();

      // 이미 답변한 문의와 같으면 다시 묻는 것이라 새로 받는다
      await sentAgo(sql`interval '1 minute'`);
      expect(await find()).toBe(saved.id);
      await tx
        .update(inquiries)
        .set({
          status: 'answered',
          answer: '껐다 켜 주세요',
          answeredBy: shop.createdBy,
          answeredAt: sql`now()`,
        })
        .where(eq(inquiries.id, saved.id));
      expect(await find()).toBeNull();
    });
  });

  it('이미 다른 문의에 붙은 사진 경로를 찾는다', async () => {
    await withRollback(async (tx) => {
      const me = await customer(tx);
      const folder = `customers/${customerId(me)}`;
      await insertInquiry(tx, {
        sender: me,
        category: 'other',
        body: '사진 문의',
        photoPaths: [`${folder}/a.jpg`, `${folder}/b.png`],
        reservationId: null,
      });
      expect(await readAttachedInquiryPhotos(tx, [`${folder}/b.png`, `${folder}/c.webp`])).toEqual(
        new Set([`${folder}/b.png`]),
      );
      expect(await readAttachedInquiryPhotos(tx, [])).toEqual(new Set());
    });
  });
});
