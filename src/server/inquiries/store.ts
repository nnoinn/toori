// 문의하기(C-109·S-413, 연결 31 #719) 저장·조회. 서버에서만 부른다. sender는 requireInquirySender()로 세션에서 받은 값만 넘긴다(X-102).
// 고객은 본인 문의·본인 예약만, 원장님은 본인 계정 문의·본인 샵 예약만 읽는다.

import 'server-only';

import { and, desc, eq, gt, isNull, type SQL, sql } from 'drizzle-orm';

import type { getDb } from '@/db';
import { customers, inquiries, owners, reservations, shops, slots } from '@/db/schema';
import type { InquiryCategory, InquiryStatus } from '@/db/schema/feedback';
import { ownDesignerCondition } from '@/server/auth/designer-scope';
import { INQUIRY_RESEND_MINUTES } from '@/server/policy/inquiries';
import { STORAGE_BUCKETS } from '@/server/storage/paths';

import type { InquirySender } from './sender';

type Db = ReturnType<typeof getDb>;
type DbReader = Pick<Db, 'select'>;
type DbExecutor = Pick<Db, 'execute'>;
type DbWriter = Pick<Db, 'insert'>;

/** 쓰기 창에 붙이는 관련 예약(내 문의 목록·상세의 reservation도 같은 모양) */
export type InquiryReservation = {
  id: string;
  shopName: string;
  /** 서비스 시작 시각 */
  startAt: Date;
  menuName: string;
};

/** 그 계정이 보낸 문의만 */
function sentBy(sender: InquirySender): SQL {
  return sender.kind === 'customer'
    ? eq(inquiries.customerId, sender.customerId)
    : eq(inquiries.ownerId, sender.ownerId);
}

/** 그 계정이 붙일 수 있는 예약만: 고객은 본인 예약, 원장님·매니저는 본인 샵 예약, 디자이너는 그중 자기 예약(S-415) */
function ownReservation(sender: InquirySender): SQL {
  return sender.kind === 'customer'
    ? eq(reservations.customerId, sender.customerId)
    : and(eq(slots.shopId, sender.shopId), ownDesignerCondition(sender, slots.designerId))!;
}

/** 그 계정이 붙일 수 있는 예약이면 쓰기 창에 보여 줄 값을, 아니면(없거나 남의 예약) null을 돌려준다 */
export async function readSenderReservation(
  db: DbReader,
  input: { sender: InquirySender; reservationId: string },
): Promise<InquiryReservation | null> {
  const [row] = await db
    .select({
      id: reservations.id,
      shopName: shops.name,
      startAt: slots.startAt,
      menuName: slots.menuName,
    })
    .from(reservations)
    .innerJoin(slots, eq(slots.id, reservations.slotId))
    .innerJoin(shops, eq(shops.id, slots.shopId))
    .where(and(eq(reservations.id, input.reservationId), ownReservation(input.sender)))
    .limit(1);
  return row ?? null;
}

/** 저장할 문의. 보낸 계정은 sender에서만 정한다 */
export type InquiryDraft = {
  sender: InquirySender;
  category: InquiryCategory;
  body: string;
  photoPaths: readonly string[];
  reservationId: string | null;
};

type SavedInquiry = { id: string; createdAt: Date };

/**
 * 보내는 계정의 줄을 잠가서 같은 계정의 문의 저장이 차례로 돌게 한다. 트랜잭션 안에서 부른다.
 * 앞의 저장이 아직 끝나지 않았을 때 다시 보내도 findResentInquiry가 앞의 문의를 볼 수 있다
 */
export async function lockInquirySender(tx: DbReader, sender: InquirySender): Promise<void> {
  if (sender.kind === 'customer') {
    await tx
      .select({ id: customers.id })
      .from(customers)
      .where(eq(customers.id, sender.customerId))
      .for('no key update');
    return;
  }
  await tx
    .select({ id: owners.id })
    .from(owners)
    .where(eq(owners.id, sender.ownerId))
    .for('no key update');
}

/**
 * 그 계정이 INQUIRY_RESEND_MINUTES 안에 보낸 똑같은 문의(없으면 null). 유형·내용·사진·관련 예약이 모두 같아야 한다.
 * 하나라도 다르면 따로 보낸 문의이고, 이미 답변한 문의와 같으면 다시 묻는 것이라 새로 받는다
 */
export async function findResentInquiry(
  db: DbReader,
  draft: InquiryDraft,
): Promise<SavedInquiry | null> {
  const [row] = await db
    .select({ id: inquiries.id, createdAt: inquiries.createdAt })
    .from(inquiries)
    .where(
      and(
        sentBy(draft.sender),
        gt(inquiries.createdAt, sql`now() - make_interval(mins => ${INQUIRY_RESEND_MINUTES}::int)`),
        eq(inquiries.status, 'open'),
        eq(inquiries.category, draft.category),
        eq(inquiries.body, draft.body),
        eq(inquiries.photoPaths, [...draft.photoPaths]),
        draft.reservationId === null
          ? isNull(inquiries.reservationId)
          : eq(inquiries.reservationId, draft.reservationId),
      ),
    )
    .orderBy(desc(inquiries.createdAt))
    .limit(1);
  return row ?? null;
}

/** 문의를 넣는다. 보낸 계정은 sender에서만 정한다 */
export async function insertInquiry(db: DbWriter, input: InquiryDraft): Promise<SavedInquiry> {
  const { sender } = input;
  const [row] = await db
    .insert(inquiries)
    .values({
      customerId: sender.kind === 'customer' ? sender.customerId : null,
      ownerId: sender.kind === 'owner' ? sender.ownerId : null,
      category: input.category,
      body: input.body,
      photoPaths: [...input.photoPaths],
      reservationId: input.reservationId,
    })
    .returning({ id: inquiries.id, createdAt: inquiries.createdAt });
  return row;
}

/** 문의 한 줄과 관련 예약(없으면 비어 있음) */
const inquiryColumns = {
  id: inquiries.id,
  category: inquiries.category,
  body: inquiries.body,
  photoPaths: inquiries.photoPaths,
  status: inquiries.status,
  answer: inquiries.answer,
  answeredAt: inquiries.answeredAt,
  createdAt: inquiries.createdAt,
  reservationId: reservations.id,
  shopName: shops.name,
  startAt: slots.startAt,
  menuName: slots.menuName,
};

export type InquiryRow = {
  id: string;
  category: InquiryCategory;
  body: string;
  photoPaths: string[];
  status: InquiryStatus;
  answer: string | null;
  answeredAt: Date | null;
  createdAt: Date;
  reservation: InquiryReservation | null;
};

type RawRow = {
  [K in keyof typeof inquiryColumns]: unknown;
};

function toInquiryRow(row: RawRow): InquiryRow {
  return {
    id: row.id as string,
    // DB의 check 제약이 정해진 유형·상태만 허용한다
    category: row.category as InquiryCategory,
    body: row.body as string,
    photoPaths: row.photoPaths as string[],
    status: row.status as InquiryStatus,
    answer: row.answer as string | null,
    answeredAt: row.answeredAt as Date | null,
    createdAt: row.createdAt as Date,
    reservation:
      row.reservationId === null
        ? null
        : {
            id: row.reservationId as string,
            shopName: row.shopName as string,
            startAt: row.startAt as Date,
            menuName: row.menuName as string,
          },
  };
}

function selectInquiries(db: DbReader) {
  return db
    .select(inquiryColumns)
    .from(inquiries)
    .leftJoin(reservations, eq(reservations.id, inquiries.reservationId))
    .leftJoin(slots, eq(slots.id, reservations.slotId))
    .leftJoin(shops, eq(shops.id, slots.shopId));
}

/** 그 계정이 보낸 문의 전부(최근 것부터). 보관 기간(3년)이 지난 문의는 매일 작업이 지워서 남아 있지 않다 */
export async function selectSenderInquiries(
  db: DbReader,
  sender: InquirySender,
): Promise<InquiryRow[]> {
  const rows = await selectInquiries(db)
    .where(sentBy(sender))
    .orderBy(desc(inquiries.createdAt), desc(inquiries.id));
  return rows.map(toInquiryRow);
}

/** 그 계정이 보낸 문의 하나. 없거나 남의 문의면 null */
export async function selectSenderInquiry(
  db: DbReader,
  input: { sender: InquirySender; inquiryId: string },
): Promise<InquiryRow | null> {
  const [row] = await selectInquiries(db)
    .where(and(eq(inquiries.id, input.inquiryId), sentBy(input.sender)))
    .limit(1);
  return row ? toInquiryRow(row) : null;
}

/** 이미 다른 문의에 붙은 사진 경로(같은 사진을 두 문의에 붙이면 한 문의를 지울 때 다른 문의의 사진도 지워진다) */
export async function readAttachedInquiryPhotos(
  db: DbExecutor,
  paths: readonly string[],
): Promise<Set<string>> {
  if (paths.length === 0) return new Set();
  const rows = await db.execute<{ path: string }>(
    sql`select distinct path from ${inquiries}, unnest(${inquiries.photoPaths}) as path where path in ${paths}`,
  );
  return new Set(rows.map((row) => row.path));
}

/** 버킷에 실제로 있는 문의 사진 경로(storage.objects, 읽기만. 사업자등록증 정리와 같다) */
export async function readStoredInquiryPhotos(
  db: DbExecutor,
  paths: readonly string[],
): Promise<Set<string>> {
  if (paths.length === 0) return new Set();
  const rows = await db.execute<{ name: string }>(
    sql`select name from storage.objects where bucket_id = ${STORAGE_BUCKETS.inquiryPhotos} and name in ${paths}`,
  );
  return new Set(rows.map((row) => row.name));
}
