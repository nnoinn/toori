// 회원 조회 (A-102, W18). 운영자 화면에서만 쓰는 서버 코드라 화면 폴더에 둔다.
// 화면(page)이 ensureAdminPage()로 관리자를 확인한 뒤 부른다. db를 받아서 테스트(withRollback)에서 tx를 넘길 수 있다.
// 조회만 한다. 정산 계좌는 읽지 않는다.

import 'server-only';

import { and, asc, count, desc, eq, ilike, isNull, or, type SQL, sql } from 'drizzle-orm';

import type { getDb } from '@/db';
import {
  customers,
  orders,
  owners,
  profiles,
  type ReservationStatus,
  reservations,
  shops,
  type ShopStatus,
  slots,
  type VisitResult,
} from '@/db/schema';
import { normalizePhone } from '@/lib/phone';
import { type OptionalConsents, readOptionalConsents } from '@/server/auth/account-store';
import { ownerListedSlot } from '@/server/slots/visibility';
import type { TargetAudience } from '@/server/target-notify/rules';

import { ADMIN_PAGE_SIZE, containsPattern, type PageResult, toPage } from '../lookup';
import type { UserSort } from './format';

type DbReader = Pick<ReturnType<typeof getDb>, 'select'>;

/** 고객 상세에서 보여줄 최근 예약 수 */
const RECENT_RESERVATIONS = 20;

/** 예약 수·취소 수·노쇼 수. 제재 기능(X-402)이 아직 없어서 제재 이력 대신 보여준다 */
const reservationCounts = {
  reservationCount: count(reservations.id),
  cancelCount: sql<number>`count(*) filter (where ${reservations.status} = 'cancelled')`.mapWith(
    Number,
  ),
  noShowCount: sql<number>`count(*) filter (where ${reservations.visitResult} = 'no_show')`.mapWith(
    Number,
  ),
};

/** 회원 목록의 한 쪽. pickable은 모든 쪽에서 알림을 받을 수 있는(탈퇴하지 않은) 사람 수로, 머리 줄 '모두 고르기'가 쓴다 */
export type UserPage<Row> = PageResult<Row> & { pickable: number };

/** 탈퇴하지 않은 줄 수 */
const activeCount = (withdrawnAt: typeof customers.withdrawnAt | typeof owners.withdrawnAt) =>
  sql<number>`count(*) filter (where ${withdrawnAt} is null)`.mapWith(Number);

export type CustomerRow = {
  customerId: string;
  /** 예약자 이름(#375). 목록 첫 칸 */
  name: string;
  nickname: string;
  phone: string | null;
  createdAt: Date;
  withdrawnAt: Date | null;
  reservationCount: number;
  cancelCount: number;
  noShowCount: number;
};

/** 고객 목록 정렬(가나다 순은 이름) */
const CUSTOMER_ORDER: Record<UserSort, SQL[]> = {
  latest: [desc(customers.createdAt), desc(customers.id)],
  oldest: [asc(customers.createdAt), asc(customers.id)],
  // 이름과 가입 시각이 같아도 쪽을 넘길 때 겹치거나 빠지지 않게 아이디까지 본다
  name: [asc(customers.name), desc(customers.createdAt), desc(customers.id)],
};

/** 고객 찾기: 이름·닉네임·이메일은 일부만 맞아도, 휴대폰은 전체 번호가 맞으면 찾는다. 검색어가 없으면 모두 */
function matchesCustomer(query: string): SQL | undefined {
  if (!query) return undefined;
  const pattern = containsPattern(query);
  const phone = normalizePhone(query);
  return or(
    ilike(customers.name, pattern),
    ilike(customers.nickname, pattern),
    ilike(profiles.email, pattern),
    phone ? eq(customers.phone, phone) : undefined,
  );
}

/** 고객 목록 한 쪽(기본은 최근 가입 순) */
export async function selectCustomers(
  db: DbReader,
  query: string,
  sort: UserSort = 'latest',
  requestedPage = 1,
): Promise<UserPage<CustomerRow>> {
  const where = matchesCustomer(query);
  const [{ total, pickable }] = await db
    .select({ total: count(), pickable: activeCount(customers.withdrawnAt) })
    .from(customers)
    .innerJoin(profiles, eq(profiles.id, customers.userId))
    .where(where);
  const { page, pageCount, offset } = toPage(total, requestedPage);
  const rows = await db
    .select({
      customerId: customers.id,
      name: customers.name,
      nickname: customers.nickname,
      phone: customers.phone,
      createdAt: customers.createdAt,
      withdrawnAt: customers.withdrawnAt,
      ...reservationCounts,
    })
    .from(customers)
    .innerJoin(profiles, eq(profiles.id, customers.userId))
    .leftJoin(reservations, eq(reservations.customerId, customers.id))
    .where(where)
    .groupBy(customers.id)
    .orderBy(...CUSTOMER_ORDER[sort])
    .limit(ADMIN_PAGE_SIZE)
    .offset(offset);
  return { rows, total, pickable, page, pageCount };
}

export type OwnerRow = {
  ownerId: string;
  name: string;
  /** 탈퇴하고 30일이 지나 지웠으면 null(#154) */
  phone: string | null;
  createdAt: Date;
  withdrawnAt: Date | null;
  /** 샵은 가입 때 같이 만들어진다. 없으면 null */
  shopId: string | null;
  shopName: string | null;
  shopStatus: ShopStatus | null;
  /**
   * 원장님이 올린 매물 수. 손님이 시간대 안에서 만들었다가 결제 없이 비운 칸(hold_released)과 아직 결제 중인 시간대 칸은
   * 세지 않는다(#308 ③④, ownerListedSlot)
   */
  slotCount: number;
};

const OWNER_ORDER: Record<UserSort, SQL[]> = {
  latest: [desc(owners.createdAt), desc(owners.id)],
  oldest: [asc(owners.createdAt), asc(owners.id)],
  name: [asc(owners.name), desc(owners.createdAt), desc(owners.id)],
};

/** 원장님 찾기: 이름·샵 이름·이메일은 일부만 맞아도, 휴대폰은 전체 번호가 맞으면 찾는다. 검색어가 없으면 모두 */
function matchesOwner(query: string): SQL | undefined {
  if (!query) return undefined;
  const pattern = containsPattern(query);
  const phone = normalizePhone(query);
  return or(
    ilike(owners.name, pattern),
    ilike(shops.name, pattern),
    ilike(profiles.email, pattern),
    phone ? eq(owners.phone, phone) : undefined,
  );
}

/** 원장님 목록 한 쪽(기본은 최근 가입 순) */
export async function selectOwners(
  db: DbReader,
  query: string,
  sort: UserSort = 'latest',
  requestedPage = 1,
): Promise<UserPage<OwnerRow>> {
  const where = matchesOwner(query);
  const [{ total, pickable }] = await db
    .select({ total: count(), pickable: activeCount(owners.withdrawnAt) })
    .from(owners)
    .innerJoin(profiles, eq(profiles.id, owners.userId))
    .leftJoin(shops, eq(shops.ownerId, owners.id))
    .where(where);
  const { page, pageCount, offset } = toPage(total, requestedPage);
  const rows = await db
    .select({
      ownerId: owners.id,
      name: owners.name,
      phone: owners.phone,
      createdAt: owners.createdAt,
      withdrawnAt: owners.withdrawnAt,
      shopId: shops.id,
      shopName: shops.name,
      shopStatus: shops.status,
      slotCount: count(slots.id),
    })
    .from(owners)
    .innerJoin(profiles, eq(profiles.id, owners.userId))
    .leftJoin(shops, eq(shops.ownerId, owners.id))
    .leftJoin(slots, and(eq(slots.shopId, shops.id), ownerListedSlot()))
    .where(where)
    .groupBy(owners.id, shops.id)
    .orderBy(...OWNER_ORDER[sort])
    .limit(ADMIN_PAGE_SIZE)
    .offset(offset);
  return {
    // DB의 check 제약이 정해 둔 상태만 허용한다
    rows: rows.map((row) => ({ ...row, shopStatus: row.shopStatus as ShopStatus })),
    total,
    pickable,
    page,
    pageCount,
  };
}

/** 알림을 받을 수 있는 회원 한 명. id는 고객이면 customers.id, 원장님이면 owners.id */
export type UserPick = { id: string; name: string };

/**
 * 검색에 맞는 회원 모두. 목록(selectCustomers·selectOwners)은 한 쪽씩 보여 주지만, 머리 줄 체크 칸은
 * 다른 쪽에 있는 사람까지 모두 고른다(A-109 ③, 12/23 nnoinn). 탈퇴한 회원은 알림을 받지 못해서 뺀다
 */
export async function selectUserPicks(
  db: DbReader,
  audience: TargetAudience,
  query: string,
): Promise<UserPick[]> {
  return audience === 'customer'
    ? db
        .select({ id: customers.id, name: customers.name })
        .from(customers)
        .innerJoin(profiles, eq(profiles.id, customers.userId))
        .where(and(isNull(customers.withdrawnAt), matchesCustomer(query)))
        .orderBy(...CUSTOMER_ORDER.latest)
    : db
        .select({ id: owners.id, name: owners.name })
        .from(owners)
        .innerJoin(profiles, eq(profiles.id, owners.userId))
        .leftJoin(shops, eq(shops.ownerId, owners.id))
        .where(and(isNull(owners.withdrawnAt), matchesOwner(query)))
        .orderBy(...OWNER_ORDER.latest);
}

export type CustomerReservationRow = {
  reservationId: string;
  code: string;
  status: ReservationStatus;
  visitResult: VisitResult | null;
  shopName: string;
  menuName: string;
  startAt: Date;
  amount: number;
};

export type CustomerDetail = {
  customerId: string;
  name: string;
  nickname: string;
  phone: string | null;
  /** 두 계정이 모두 탈퇴하고 30일이 지나 지웠으면 null(#154) */
  email: string | null;
  createdAt: Date;
  withdrawnAt: Date | null;
  /** 선택 동의 두 개(관심 동네·관심 샵 새 매물 알림, 이벤트·혜택, #267) */
  consents: OptionalConsents;
  reservationCount: number;
  cancelCount: number;
  noShowCount: number;
  /** 시작 시각이 늦은 순서로 최근 RECENT_RESERVATIONS건 */
  reservations: CustomerReservationRow[];
};

/** 고객 상세. 전체 번호와 이메일은 여기서만 읽는다. 없으면 null */
export async function selectCustomerDetail(
  db: DbReader,
  customerId: string,
): Promise<CustomerDetail | null> {
  const [customer] = await db
    .select({
      customerId: customers.id,
      userId: customers.userId,
      name: customers.name,
      nickname: customers.nickname,
      phone: customers.phone,
      email: profiles.email,
      createdAt: customers.createdAt,
      withdrawnAt: customers.withdrawnAt,
    })
    .from(customers)
    .innerJoin(profiles, eq(profiles.id, customers.userId))
    .where(eq(customers.id, customerId));
  if (!customer) return null;

  const { userId, ...info } = customer;
  const consents = await readOptionalConsents(db, userId, 'customer');
  const [counts] = await db
    .select(reservationCounts)
    .from(reservations)
    .where(eq(reservations.customerId, customerId));
  const rows = await db
    .select({
      reservationId: reservations.id,
      code: reservations.code,
      status: reservations.status,
      visitResult: reservations.visitResult,
      shopName: shops.name,
      menuName: slots.menuName,
      startAt: slots.startAt,
      amount: orders.amount,
    })
    .from(reservations)
    .innerJoin(slots, eq(slots.id, reservations.slotId))
    .innerJoin(shops, eq(shops.id, slots.shopId))
    .innerJoin(orders, eq(orders.id, reservations.orderId))
    .where(eq(reservations.customerId, customerId))
    .orderBy(desc(slots.startAt))
    .limit(RECENT_RESERVATIONS);

  return {
    ...info,
    consents,
    ...counts,
    // DB의 check 제약이 정해 둔 값만 허용한다
    reservations: rows.map((row) => ({
      ...row,
      status: row.status as ReservationStatus,
      visitResult: row.visitResult as VisitResult | null,
    })),
  };
}
