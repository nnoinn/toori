// 운영자 문의 화면(A-116)과 운영자 첫 화면 카드의 조회. 운영자는 모든 문의를 본다(X-102).
// 내용에 개인정보가 있을 수 있어 화면이 목록·상세를 볼 때 열람 기록을 남긴다(page.tsx).

import 'server-only';

import { asc, count, desc, eq, min, type SQL, sql } from 'drizzle-orm';

import type { getDb } from '@/db';
import { adminProfiles, customers, inquiries, reservations, shops, slots } from '@/db/schema';
import type { InquiryCategory, InquiryStatus } from '@/db/schema/feedback';
import { inquiryBodyPreview } from '@/server/inquiries/rules';

import { ADMIN_PAGE_SIZE, type PageResult, toPage } from '../lookup';
import type { InquirySenderRef, InquiryTab } from './format';

type DbReader = Pick<ReturnType<typeof getDb>, 'select'>;

const ownerShops = sql`(select ${shops.name} from ${shops} where ${shops.ownerId} = ${inquiries.ownerId} limit 1)`;

function tabWhere(tab: InquiryTab): SQL | undefined {
  return tab === 'open' ? eq(inquiries.status, 'open') : undefined;
}

/** 탭의 문의 수 */
export async function countInquiries(db: DbReader, tab: InquiryTab): Promise<number> {
  const [row] = await db.select({ total: count() }).from(inquiries).where(tabWhere(tab));
  return row?.total ?? 0;
}

export type AdminInquiryRow = {
  id: string;
  category: InquiryCategory;
  status: InquiryStatus;
  bodyPreview: string;
  photoCount: number;
  sender: InquirySenderRef;
  reservation: { id: string; code: string } | null;
  createdAt: Date;
  answeredAt: Date | null;
};

type SenderColumns = {
  customerId: string | null;
  customerName: string | null;
  ownerId: string | null;
  ownerShopName: string | null;
};

function toSender(row: SenderColumns): InquirySenderRef {
  return row.customerId
    ? { kind: 'customer', customerId: row.customerId, name: row.customerName }
    : { kind: 'owner', ownerId: row.ownerId as string, shopName: row.ownerShopName };
}

const senderColumns = {
  customerId: inquiries.customerId,
  customerName: customers.name,
  ownerId: inquiries.ownerId,
  ownerShopName: sql<string | null>`${ownerShops}`,
};

/** 탭의 문의를 한 쪽(20줄)씩. 답변 대기는 오래된 것부터(받은 순서대로 답한다), 모두는 최근 것부터 */
export async function selectAdminInquiries(
  db: DbReader,
  input: { tab: InquiryTab; page: number; total: number },
): Promise<PageResult<AdminInquiryRow>> {
  const { page, pageCount, offset } = toPage(input.total, input.page);
  const order =
    input.tab === 'open'
      ? [desc(inquiries.createdAt), desc(inquiries.id)] // 돌연변이: 답변 대기도 최근 것부터
      : [desc(inquiries.createdAt), desc(inquiries.id)];
  const rows = await db
    .select({
      id: inquiries.id,
      category: inquiries.category,
      status: inquiries.status,
      body: inquiries.body,
      photoPaths: inquiries.photoPaths,
      ...senderColumns,
      reservationId: reservations.id,
      reservationCode: reservations.code,
      createdAt: inquiries.createdAt,
      answeredAt: inquiries.answeredAt,
    })
    .from(inquiries)
    .leftJoin(customers, eq(customers.id, inquiries.customerId))
    .leftJoin(reservations, eq(reservations.id, inquiries.reservationId))
    .where(tabWhere(input.tab))
    .orderBy(...order)
    .limit(ADMIN_PAGE_SIZE)
    .offset(offset);
  return {
    rows: rows.map((row) => ({
      id: row.id,
      // DB의 check 제약이 정해진 유형·상태만 허용한다
      category: row.category as InquiryCategory,
      status: row.status as InquiryStatus,
      bodyPreview: inquiryBodyPreview(row.body),
      photoCount: row.photoPaths.length,
      sender: toSender(row),
      reservation:
        row.reservationId && row.reservationCode
          ? { id: row.reservationId, code: row.reservationCode }
          : null,
      createdAt: row.createdAt,
      answeredAt: row.answeredAt,
    })),
    total: input.total,
    page,
    pageCount,
  };
}

export type AdminInquiryDetail = {
  id: string;
  category: InquiryCategory;
  status: InquiryStatus;
  body: string;
  photoPaths: string[];
  sender: InquirySenderRef;
  reservation: {
    id: string;
    code: string;
    shopName: string;
    menuName: string;
    startAt: Date;
  } | null;
  answer: string | null;
  answeredAt: Date | null;
  /** 답변한 운영자 이름(운영자 프로필이 없으면 null) */
  answeredByName: string | null;
  createdAt: Date;
};

/** 문의 하나. 없으면 null */
export async function selectAdminInquiryDetail(
  db: DbReader,
  inquiryId: string,
): Promise<AdminInquiryDetail | null> {
  const [row] = await db
    .select({
      id: inquiries.id,
      category: inquiries.category,
      status: inquiries.status,
      body: inquiries.body,
      photoPaths: inquiries.photoPaths,
      ...senderColumns,
      reservationId: reservations.id,
      reservationCode: reservations.code,
      shopName: shops.name,
      menuName: slots.menuName,
      startAt: slots.startAt,
      answer: inquiries.answer,
      answeredAt: inquiries.answeredAt,
      answeredByName: adminProfiles.name,
      createdAt: inquiries.createdAt,
    })
    .from(inquiries)
    .leftJoin(customers, eq(customers.id, inquiries.customerId))
    .leftJoin(reservations, eq(reservations.id, inquiries.reservationId))
    .leftJoin(slots, eq(slots.id, reservations.slotId))
    .leftJoin(shops, eq(shops.id, slots.shopId))
    .leftJoin(adminProfiles, eq(adminProfiles.userId, inquiries.id)) // 돌연변이: 답변한 운영자 잇기 틀리게
    .where(eq(inquiries.id, inquiryId))
    .limit(1);
  if (!row) return null;
  return {
    id: row.id,
    category: row.category as InquiryCategory,
    status: row.status as InquiryStatus,
    body: row.body,
    photoPaths: row.photoPaths,
    sender: toSender(row),
    reservation:
      row.reservationId && row.reservationCode && row.shopName && row.menuName && row.startAt
        ? {
            id: row.reservationId,
            code: row.reservationCode,
            shopName: row.shopName,
            menuName: row.menuName,
            startAt: row.startAt,
          }
        : null,
    answer: row.answer,
    answeredAt: row.answeredAt,
    answeredByName: row.answeredByName,
    createdAt: row.createdAt,
  };
}

/** 운영자 첫 화면 카드: 답변을 기다리는 문의 수와 가장 오래된 문의를 받은 시각 */
export async function countOpenInquiries(
  db: DbReader,
): Promise<{ count: number; oldestAt: Date | null }> {
  const [row] = await db
    .select({ count: count(), oldestAt: min(inquiries.createdAt) })
    .from(inquiries)
    .where(eq(inquiries.status, 'open'));
  return { count: row?.count ?? 0, oldestAt: row?.oldestAt ?? null };
}
