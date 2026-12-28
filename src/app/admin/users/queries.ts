// 회원 조회 (A-102, W18). 운영자 화면에서만 쓰는 서버 코드라 화면 폴더에 둔다.
// 화면(page)이 ensureAdminPage()로 관리자를 확인한 뒤 부른다. db를 받아서 테스트(withRollback)에서 tx를 넘길 수 있다.
// 조회만 한다. 정산 계좌는 읽지 않는다.

import 'server-only';

import {
  and,
  asc,
  count,
  desc,
  eq,
  isNotNull,
  isNull,
  type SQL,
  sql,
  type SQLWrapper,
} from 'drizzle-orm';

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
import { type OptionalConsents, readOptionalConsents } from '@/server/auth/account-store';
import { ownerListedSlot } from '@/server/slots/visibility';
import type { TargetAudience } from '@/server/target-notify/rules';

import { isInRegion, isWithin, sortedBy } from '../filter-condition';
import type { ListSort } from '../list-sort';
import { ADMIN_PAGE_SIZE, type PageResult, toPage } from '../lookup';
import { phoneMatches, searchCondition, textMatches } from '../search-condition';
import {
  CUSTOMER_SORT,
  type CustomerSortColumn,
  OWNER_SORT,
  type OwnerSortColumn,
  type UserSearch,
} from './format';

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

/** 목록을 읽을 조건. 검색어 말고는 안 주면 거르지 않는다 */
type UserListInput<Column extends string> = Partial<UserSearch> & {
  query: string;
  sort?: ListSort<Column>;
  page?: number;
};

/** 가입한 날과 이용 상태로 거르기(#1075). 고객과 원장님이 같다 */
function matchesAccount(
  table: typeof customers | typeof owners,
  { from, to, account }: Partial<UserSearch>,
): SQL | undefined {
  return and(
    isWithin(table.createdAt, { from, to }),
    account === 'active' ? isNull(table.withdrawnAt) : undefined,
    account === 'withdrawn' ? isNotNull(table.withdrawnAt) : undefined,
  );
}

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

/** 고객 목록의 표 제목마다 정렬하는 칸(#1075) */
const CUSTOMER_SORT_BY: Record<CustomerSortColumn, SQLWrapper> = {
  name: customers.name,
  joined: customers.createdAt,
  reservations: reservationCounts.reservationCount,
  cancels: reservationCounts.cancelCount,
  noShows: reservationCounts.noShowCount,
};
/** 정렬한 값이 같으면 최근 가입부터. 가입 시각까지 같아도 쪽을 넘길 때 겹치거나 빠지지 않게 아이디까지 본다 */
const LATEST_CUSTOMERS = [desc(customers.createdAt), desc(customers.id)];

/**
 * 고객 찾기: 이름·닉네임·이메일은 일부만 맞아도, 휴대폰은 전체 번호가 맞으면 찾는다. 검색어가 없으면 모두.
 * 가입한 날과 이용 상태로도 거른다. 목록과 '모두 고르기'가 이 조건을 같이 써야 화면에 없는 사람에게 알림이 가지 않는다
 */
function matchesCustomer(search: Partial<UserSearch> & { query: string }): SQL | undefined {
  return and(
    matchesAccount(customers, search),
    searchCondition(search.query, {
      word: (term) => textMatches(term, customers.name, customers.nickname, profiles.email),
      number: phoneMatches(customers.phone),
    }),
  );
}

/** 고객 목록 한 쪽(기본은 최근 가입 순, sort로 바꾼다) */
export async function selectCustomers(
  db: DbReader,
  input: UserListInput<CustomerSortColumn>,
): Promise<UserPage<CustomerRow>> {
  const { column, direction } = input.sort ?? CUSTOMER_SORT.initial;
  const where = matchesCustomer(input);
  const [{ total, pickable }] = await db
    .select({ total: count(), pickable: activeCount(customers.withdrawnAt) })
    .from(customers)
    .innerJoin(profiles, eq(profiles.id, customers.userId))
    .where(where);
  const { page, pageCount, offset } = toPage(total, input.page ?? 1);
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
    .orderBy(sortedBy(CUSTOMER_SORT_BY[column], direction), ...LATEST_CUSTOMERS)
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

/** 원장님 목록의 표 제목마다 정렬하는 칸(#1075) */
const OWNER_SORT_BY: Record<OwnerSortColumn, SQLWrapper> = {
  name: owners.name,
  shop: shops.name,
  slots: count(slots.id),
  joined: owners.createdAt,
};
const LATEST_OWNERS = [desc(owners.createdAt), desc(owners.id)];

/**
 * 원장님 찾기: 이름·샵 이름·이메일은 일부만 맞아도, 휴대폰은 전체 번호가 맞으면 찾는다. 검색어가 없으면 모두.
 * 가입한 날, 이용 상태, 입점 상태, 샵의 지역으로도 거른다(샵이 없는 계정은 입점 상태나 지역을 고르면 나오지 않는다).
 * 목록과 '모두 고르기'가 이 조건을 같이 쓴다
 */
function matchesOwner(search: Partial<UserSearch> & { query: string }): SQL | undefined {
  return and(
    matchesAccount(owners, search),
    search.shop ? eq(shops.status, search.shop) : undefined,
    isInRegion(search.region),
    searchCondition(search.query, {
      word: (term) => textMatches(term, owners.name, shops.name, profiles.email),
      number: phoneMatches(owners.phone),
    }),
  );
}

/** 원장님 목록 한 쪽(기본은 최근 가입 순, sort로 바꾼다) */
export async function selectOwners(
  db: DbReader,
  input: UserListInput<OwnerSortColumn>,
): Promise<UserPage<OwnerRow>> {
  const { column, direction } = input.sort ?? OWNER_SORT.initial;
  const where = matchesOwner(input);
  const [{ total, pickable }] = await db
    .select({ total: count(), pickable: activeCount(owners.withdrawnAt) })
    .from(owners)
    .innerJoin(profiles, eq(profiles.id, owners.userId))
    .leftJoin(shops, eq(shops.ownerId, owners.id))
    .where(where);
  const { page, pageCount, offset } = toPage(total, input.page ?? 1);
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
    .orderBy(
      // 샵이 없는 계정(디자이너·매니저 등)은 어느 순서로 봐도 맨 뒤에 둔다
      ...(column === 'shop' ? [asc(isNull(shops.id))] : []),
      sortedBy(OWNER_SORT_BY[column], direction),
      ...LATEST_OWNERS,
    )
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
 * 검색어와 거르기에 맞는 회원 모두. 목록(selectCustomers·selectOwners)은 한 쪽씩 보여 주지만, 머리 줄 체크 칸은
 * 다른 쪽에 있는 사람까지 모두 고른다(A-109 ③, 12/23 nnoinn). 탈퇴한 회원은 알림을 받지 못해서 뺀다
 */
export async function selectUserPicks(
  db: DbReader,
  audience: TargetAudience,
  search: Partial<UserSearch> & { query: string },
): Promise<UserPick[]> {
  return audience === 'customer'
    ? db
        .select({ id: customers.id, name: customers.name })
        .from(customers)
        .innerJoin(profiles, eq(profiles.id, customers.userId))
        .where(and(isNull(customers.withdrawnAt), matchesCustomer(search)))
        .orderBy(...LATEST_CUSTOMERS)
    : db
        .select({ id: owners.id, name: owners.name })
        .from(owners)
        .innerJoin(profiles, eq(profiles.id, owners.userId))
        .leftJoin(shops, eq(shops.ownerId, owners.id))
        .where(and(isNull(owners.withdrawnAt), matchesOwner(search)))
        .orderBy(...LATEST_OWNERS);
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
