// 문의 정리(A-116, #703)에서 무엇을 지울지 고르는 조회를 실제 DB(TEST_DATABASE_URL이 있을 때만)로 확인한다.
// - 보내지 않은 사진: 올린 지 하루가 지났고 어느 문의에도 붙지 않은 것만
// - 3년 지난 문의: 답변한 때부터, 답변이 없으면 받은 때부터. 한국 날짜로 센다
// 테스트 DB에는 Storage 표(storage.objects)가 없어서 트랜잭션 안에서 쓰는 칸만 만들고, 끝나면 같이 되돌린다.
// 차례와 실패 처리는 cleanup.test.ts

import { inArray, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { adminProfiles, inquiries } from '@/db/schema';

import { createTestCustomer, createTestUser } from '../../../tests/db/fixtures';
import { closeTestDb, describeDb, type TestTx, withRollback } from '../../../tests/db/test-db';
import { deleteExpiredInquiry, selectExpiredInquiries, selectUnsentPhotos } from './cleanup-store';

const kst = (dateTime: string) => new Date(`${dateTime}+09:00`);
const NOW = kst('2026-12-18T13:00:00');
const ALL = 1000;

/** 고객 문의 하나. answeredAt을 주면 답변한 문의 */
async function inquirySeeder(tx: TestTx) {
  const { customerId } = await createTestCustomer(tx);
  const adminUserId = await createTestUser(tx);
  await tx.insert(adminProfiles).values({ userId: adminUserId, name: '김운영' });
  const add = async (input: { createdAt: Date; answeredAt?: Date; photoPaths?: string[] }) => {
    const [row] = await tx
      .insert(inquiries)
      .values({
        customerId,
        category: 'other',
        body: '문의 내용',
        photoPaths: input.photoPaths ?? [],
        createdAt: input.createdAt,
        ...(input.answeredAt && {
          status: 'answered',
          answer: '답변 내용',
          answeredBy: adminUserId,
          answeredAt: input.answeredAt,
        }),
      })
      .returning({ id: inquiries.id });
    return row.id;
  };
  return { customerId, add };
}

async function storePhotos(tx: TestTx, files: [bucket: string, name: string, createdAt: Date][]) {
  await tx.execute(sql`create schema if not exists storage`);
  await tx.execute(
    sql`create table if not exists storage.objects (bucket_id text, name text, created_at timestamptz)`,
  );
  for (const [bucket, name, createdAt] of files) {
    await tx.execute(
      sql`insert into storage.objects (bucket_id, name, created_at) values (${bucket}, ${name}, ${createdAt.toISOString()}::timestamptz)`,
    );
  }
}

const MUTANTS = [
  '바꾸지 않음',
  '다른 버킷도',
  '폴더 밖도',
  '원장님 폴더 빠짐',
  '딱 하루 빠짐',
  '하루 안 봄',
  '붙은 사진도',
  '첫 사진만 봄',
  '사진 순서 거꾸로',
  '사진 수 제한 없음',
  '받은 때부터만',
  '답변한 때부터만',
  '한국 시간 아님',
  '2년',
  '딱 3년 빠짐',
  '문의 순서 거꾸로',
  '문의 수 제한 없음',
  '다른 문의도 지움',
  '지울 때 다시 안 봄',
];
describe.each(MUTANTS)('틀린 코드 [%s]', (mutant) => {
  beforeAll(() => {
    (globalThis as { __mutant?: string }).__mutant = mutant;
  });
  describeDb('문의 정리 대상 (실제 DB)', () => {
    afterAll(closeTestDb);

    it('올린 지 하루가 지났고 어느 문의에도 붙지 않은 사진만 오래된 것부터 고른다', async () => {
      await withRollback(async (tx) => {
        const { customerId, add } = await inquirySeeder(tx);
        const mine = `customers/${customerId}`;
        const old = kst('2026-12-10T10:00:00');
        await storePhotos(tx, [
          // 딱 하루가 된 사진은 지우고, 1초 모자라면 둔다
          ['inquiry-photos', `${mine}/day.jpg`, kst('2026-12-17T13:00:00')],
          ['inquiry-photos', `${mine}/almost.jpg`, kst('2026-12-17T13:00:01')],
          ['inquiry-photos', 'owners/o-1/quit.png', old],
          // 문의에 붙은 사진(첫째·둘째 자리 모두)
          ['inquiry-photos', `${mine}/a.jpg`, old],
          ['inquiry-photos', `${mine}/b.png`, old],
          // 서버가 만드는 두 폴더 밖의 파일과 다른 버킷
          ['inquiry-photos', 'misc/guide.png', old],
          ['business-docs', `${mine}/doc.jpg`, old],
        ]);
        await add({
          createdAt: kst('2026-12-10T10:05:00'),
          photoPaths: [`${mine}/a.jpg`, `${mine}/b.png`],
        });

        expect
          .soft(await selectUnsentPhotos(tx, { now: NOW, limit: ALL }))
          .toEqual(['owners/o-1/quit.png', `${mine}/day.jpg`]);
        expect
          .soft(await selectUnsentPhotos(tx, { now: NOW, limit: 1 }))
          .toEqual(['owners/o-1/quit.png']);
      });
    });

    it('답변한 때부터(없으면 받은 때부터) 3년이 된 문의만 받은 지 오래된 것부터 고른다', async () => {
      await withRollback(async (tx) => {
        const { customerId, add } = await inquirySeeder(tx);
        const photoPaths = [`customers/${customerId}/a.jpg`];
        const due = kst('2023-12-18T13:00:00');
        const notYet = kst('2023-12-18T13:00:01');
        const open = await add({ createdAt: due, photoPaths });
        const answered = await add({ createdAt: kst('2023-12-01T09:00:00'), answeredAt: due });
        await add({ createdAt: notYet });
        // 받은 지는 3년이 넘었지만 답변한 지는 3년이 안 됐다
        await add({ createdAt: kst('2023-12-01T09:00:00'), answeredAt: notYet });

        expect.soft(await selectExpiredInquiries(tx, { now: NOW, limit: ALL })).toEqual([
          { id: answered, photoPaths: [] },
          { id: open, photoPaths },
        ]);
        expect
          .soft(await selectExpiredInquiries(tx, { now: NOW, limit: 1 }))
          .toEqual([{ id: answered, photoPaths: [] }]);
      });
    });

    it('3년은 한국 날짜로 센다. 2월 29일에 받은 문의는 3년 뒤 2월 28일 같은 시각에 지운다', async () => {
      await withRollback(async (tx) => {
        const { add } = await inquirySeeder(tx);
        // 한국 시간 2월 29일 0시 30분은 UTC로 2월 28일이라, UTC로 세면 3월 1일 0시 30분이 된다
        const leap = await add({ createdAt: kst('2024-02-29T00:30:00') });
        const pick = async (now: Date) =>
          (await selectExpiredInquiries(tx, { now, limit: ALL })).map((row) => row.id);
        expect.soft(await pick(kst('2027-02-28T00:29:59'))).not.toContain(leap);
        expect.soft(await pick(kst('2027-02-28T00:30:00'))).toContain(leap);
      });
    });

    it('지우는 순간에도 3년이 됐는지 다시 보고, 그 문의만 지운다', async () => {
      await withRollback(async (tx) => {
        const { add } = await inquirySeeder(tx);
        const old = kst('2023-12-01T09:00:00');
        const expired = await add({ createdAt: old });
        const other = await add({ createdAt: old });
        // 고른 뒤 운영자가 답변해서 보관 기간이 다시 시작됐다
        const justAnswered = await add({ createdAt: old, answeredAt: NOW });

        expect.soft(await deleteExpiredInquiry(tx, { id: expired, now: NOW })).toBe(true);
        expect.soft(await deleteExpiredInquiry(tx, { id: justAnswered, now: NOW })).toBe(false);
        const left = await tx
          .select({ id: inquiries.id })
          .from(inquiries)
          .where(inArray(inquiries.id, [expired, other, justAnswered]));
        expect(left.map((row) => row.id).sort()).toEqual([other, justAnswered].sort());
      });
    });
  });
});
