// 운영자 문의 화면(A-116)과 운영자 첫 화면 카드의 조회. 운영자는 모든 문의를 본다(X-102).
// 내용에 개인정보가 있을 수 있어 화면이 목록·상세를 볼 때 열람 기록을 남긴다(page.tsx).

import 'server-only';

import { and, count, eq, isNotNull, isNull, min, type SQL, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';

import type { getDb } from '@/db';
import {
  adminProfiles,
  customers,
  inquiries,
  owners,
  reservations,
  shopMembers,
  shops,
  slots,
} from '@/db/schema';
import type { InquiryCategory, InquiryStatus } from '@/db/schema/feedback';
import { weekStartOf } from '@/features/weekly-suggest/weekly-suggest';
import { inquiryBodyPreview } from '@/server/inquiries/rules';

import { isWithin, sortedBy } from '../filter-condition';
import type { DateRange } from '../list-filter';
import type { ListSort } from '../list-sort';
import { ADMIN_PAGE_SIZE, type PageResult, toPage } from '../lookup';
import { reservationCodeMatches, searchCondition, textMatches } from '../search-condition';
import {
  type InquiryCounts,
  type InquirySenderKind,
  type InquirySenderRef,
  type InquirySortColumn,
  inquirySortRule,
  type InquiryTab,
} from './format';

type DbReader = Pick<ReturnType<typeof getDb>, 'select'>;

/**
 * 보낸 원장님 쪽 계정의 끝나지 않은 샵 연결. 원장님도 디자이너·매니저도 이 표에 있어서 한 가지로 찾는다(S-415).
 * 한 계정에 끝나지 않은 연결은 하나라서 문의 줄이 늘지 않는다
 */
const senderMembership = and(
  eq(shopMembers.ownerId, inquiries.ownerId),
  isNull(shopMembers.endedAt),
);

/** 관련 예약의 샵. 보낸 계정의 샵(shops)과 따로 붙인다 */
const reservationShops = alias(shops, 'reservation_shops');

/** 목록의 검색어와 거르기(#1075). 기간은 받은 날(한국 날짜) */
export type InquirySearch = Partial<DateRange> & {
  query?: string;
  category?: InquiryCategory | null;
  sender?: InquirySenderKind | null;
};

/**
 * 탭과 검색어, 거르기에 모두 맞는 문의. 보낸 사람(고객 이름·닉네임, 원장님·매니저·디자이너 이름), 샵(보낸 계정의 샵과 관련 예약의 샵),
 * 문의 내용, 예약번호로 찾는다. 목록과 탭의 수가 이 조건을 같이 써서 수가 어긋나지 않는다
 */
function matchesInquiry(tab: InquiryTab, search: InquirySearch): SQL | undefined {
  // 보낸 계정은 고객과 원장님 쪽 중 하나만 있다(DB의 check 제약)
  const senders = { customer: inquiries.customerId, owner: inquiries.ownerId };
  return and(
    tab === 'open' ? eq(inquiries.status, 'open') : undefined,
    isWithin(inquiries.createdAt, search),
    search.category ? eq(inquiries.category, search.category) : undefined,
    search.sender ? isNotNull(senders[search.sender]) : undefined,
    searchCondition(search.query ?? '', {
      word: (term) =>
        textMatches(
          term,
          customers.name,
          customers.nickname,
          owners.name,
          shops.name,
          reservationShops.name,
          inquiries.body,
        ),
      number: reservationCodeMatches(reservations.code),
    }),
  );
}

/** 탭의 문의 수. 검색어나 거르기가 있으면 맞는 것만 */
export async function countInquiries(
  db: DbReader,
  tab: InquiryTab,
  search: InquirySearch = {},
): Promise<number> {
  const [row] = await db
    .select({ total: count() })
    .from(inquiries)
    .leftJoin(customers, eq(customers.id, inquiries.customerId))
    .leftJoin(owners, eq(owners.id, inquiries.ownerId))
    .leftJoin(shopMembers, senderMembership)
    .leftJoin(shops, eq(shops.id, shopMembers.shopId))
    .leftJoin(reservations, eq(reservations.id, inquiries.reservationId))
    .leftJoin(slots, eq(slots.id, reservations.slotId))
    .leftJoin(reservationShops, eq(reservationShops.id, slots.shopId))
    .where(matchesInquiry(tab, search));
  return row?.total ?? 0;
}

/**
 * 이번 주와 지난주에 받은 유형별 문의 수(#703). 한 주는 월요일 0시(한국 시각)부터다.
 * 답변했는지와 상관없이 모두 세고, 목록의 탭·검색어·거르기는 보지 않는다
 */
export async function selectWeeklyInquiryCounts(
  db: DbReader,
  now: Date,
): Promise<{ thisWeek: InquiryCounts; lastWeek: InquiryCounts }> {
  const monday = weekStartOf(now);
  const lastMonday = weekStartOf(new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000));
  const inThisWeek = isWithin(inquiries.createdAt, { from: monday });
  const rows = await db
    .select({
      category: inquiries.category,
      total: count(),
      thisWeek: sql<number>`(count(*) filter (where ${inThisWeek}))::int`,
    })
    .from(inquiries)
    .where(isWithin(inquiries.createdAt, { from: lastMonday }))
    .groupBy(inquiries.category);
  const counts = rows.map((row) => ({ ...row, category: row.category as InquiryCategory }));
  return {
    thisWeek: counts.map(({ category, thisWeek }) => ({ category, count: thisWeek })),
    lastWeek: counts.map(({ category, total, thisWeek }) => ({
      category,
      count: total - thisWeek,
    })),
  };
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

export type SenderColumns = {
  customerId: string | null;
  customerName: string | null;
  ownerId: string | null;
  ownerName: string | null;
  senderShopName: string | null;
  memberRole: string | null;
  isManager: boolean | null;
};

export function toSender(row: SenderColumns): InquirySenderRef {
  if (row.customerId) {
    return { kind: 'customer', customerId: row.customerId, name: row.customerName };
  }
  const role = row.memberRole === 'owner' ? 'owner' : row.isManager ? 'manager' : 'designer';
  return {
    kind: 'owner',
    ownerId: row.ownerId as string,
    name: row.ownerName,
    shop: row.senderShopName === null ? null : { name: row.senderShopName, role },
  };
}

const senderColumns = {
  customerId: inquiries.customerId,
  customerName: customers.name,
  ownerId: inquiries.ownerId,
  ownerName: owners.name,
  senderShopName: shops.name,
  memberRole: shopMembers.role,
  isManager: shopMembers.isManager,
};

/** 탭의 문의를 한 쪽(20줄)씩. 정렬을 안 주면 그 탭의 처음 정렬. total은 같은 탭·조건으로 센 countInquiries */
export async function selectAdminInquiries(
  db: DbReader,
  input: InquirySearch & {
    tab: InquiryTab;
    sort?: ListSort<InquirySortColumn>;
    page: number;
    total: number;
  },
): Promise<PageResult<AdminInquiryRow>> {
  const { page, pageCount, offset } = toPage(input.total, input.page);
  const { direction } = input.sort ?? inquirySortRule(input.tab).initial;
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
    .leftJoin(owners, eq(owners.id, inquiries.ownerId))
    .leftJoin(shopMembers, senderMembership)
    .leftJoin(shops, eq(shops.id, shopMembers.shopId))
    .leftJoin(reservations, eq(reservations.id, inquiries.reservationId))
    .leftJoin(slots, eq(slots.id, reservations.slotId))
    .leftJoin(reservationShops, eq(reservationShops.id, slots.shopId))
    .where(matchesInquiry(input.tab, input))
    // 받은 시각이 같으면 번호로 정해서 쪽을 넘길 때 겹치거나 빠지지 않는다
    .orderBy(sortedBy(inquiries.createdAt, direction), sortedBy(inquiries.id, direction))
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
  /** 보낸 계정이 탈퇴했다. 답변해도 알림이 가지 않는다(notifyInquiryAnswered) */
  senderWithdrawn: boolean;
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
      customerWithdrawnAt: customers.withdrawnAt,
      ownerWithdrawnAt: owners.withdrawnAt,
      reservationId: reservations.id,
      reservationCode: reservations.code,
      shopName: reservationShops.name,
      menuName: slots.menuName,
      startAt: slots.startAt,
      answer: inquiries.answer,
      answeredAt: inquiries.answeredAt,
      answeredByName: adminProfiles.name,
      createdAt: inquiries.createdAt,
    })
    .from(inquiries)
    .leftJoin(customers, eq(customers.id, inquiries.customerId))
    .leftJoin(owners, eq(owners.id, inquiries.ownerId))
    .leftJoin(shopMembers, senderMembership)
    .leftJoin(shops, eq(shops.id, shopMembers.shopId))
    .leftJoin(reservations, eq(reservations.id, inquiries.reservationId))
    .leftJoin(slots, eq(slots.id, reservations.slotId))
    .leftJoin(reservationShops, eq(reservationShops.id, slots.shopId))
    .leftJoin(adminProfiles, eq(adminProfiles.userId, inquiries.answeredBy))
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
    senderWithdrawn: Boolean(row.customerWithdrawnAt ?? row.ownerWithdrawnAt),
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
