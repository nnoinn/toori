// 신규 고객 판별 (X-104, C-306, 연결 #7, Issue #49). 서버에서만 부른다.
// 고객 id를 그대로 받으므로 'use server'로 만들지 않는다(화면에서 남의 이력을 물어볼 수 없게). 쿼리·서버 함수 파일에서 부른다.
//
// 이력 있음: 그 샵 예약 중 확정 또는 이용 완료(노쇼 포함)가 하나라도 있음. 취소된 예약은 위약금을 냈어도 뺀다(#13 Q12).
// 같은 사람의 고객 계정 모두를 본다(#154 본문 4장, 탈퇴·재가입으로 신규 고객 전용 혜택을 다시 받지 못하게):
//  ① 같은 로그인의 다른 고객 계정(탈퇴한 계정 포함)
//  ② 같은 사람 표시(profiles.identity_hash, 로그인 이메일의 HMAC)가 같은 로그인의 고객 계정(로그인 정보까지 지운 뒤 다시 가입한 경우).
//     표시가 비어 있으면(키가 없던 환경) ②로는 잇지 않는다.
// 고객 계정만 보므로 같은 사람의 원장님 계정과는 상관없다.

import 'server-only';

import { type AnyColumn, and, eq, exists, inArray, not, or, type SQL, sql } from 'drizzle-orm';
import { alias, QueryBuilder } from 'drizzle-orm/pg-core';

import { getDb } from '@/db';
import { customers, profiles, reservations, slots } from '@/db/schema';
import type { ReservationStatus } from '@/db/schema/payments';

type Db = Pick<ReturnType<typeof getDb>, 'selectDistinct'>;

/** 이력으로 보는 예약 상태 */
export const VISITED_RESERVATION_STATUSES = [
  'confirmed',
  'completed',
] as const satisfies readonly ReservationStatus[];

// 바깥 쿼리의 slots·customers와 섞이지 않게 이력 조회에는 별칭을 쓴다
const visitedReservation = alias(reservations, 'visited_reservation');
const visitedSlot = alias(slots, 'visited_slot');
const joinVisitedSlot = eq(visitedSlot.id, visitedReservation.slotId);
const me = alias(customers, 'me_customer');
const myProfile = alias(profiles, 'me_profile');
const sameCustomer = alias(customers, 'same_customer');
const sameProfile = alias(profiles, 'same_profile');

// DB 연결 없이 조건 안의 하위 쿼리만 만든다. 실행할 때 바깥 쿼리와 같은 이름 규칙(snake_case)으로 바뀐다
const queryBuilder = new QueryBuilder({ casing: 'snake_case' });

/** 같은 사람이면 같은 값(①②와 같은 기준) */
function personKeyOf(profile: { id: AnyColumn; identityHash: AnyColumn }): SQL<string> {
  return sql<string>`coalesce(${profile.identityHash}, ${profile.id}::text)`;
}

/**
 * 사람 수를 셀 때 묶는 값이다(핵심 지표의 신규·재방문, A-106·S-504).
 * profiles를 조인한 쿼리에서 쓴다. 화면이나 응답에 내보내지 않는다
 */
export const samePersonKey = personKeyOf(profiles);

/** 이 고객과 같은 사람의 고객 계정 id(이 계정 포함, 탈퇴한 계정 포함) */
function samePersonCustomerIds(customerId: string) {
  return queryBuilder
    .select({ id: sameCustomer.id })
    .from(me)
    .innerJoin(myProfile, eq(myProfile.id, me.userId))
    .innerJoin(sameProfile, sql`true`)
    .innerJoin(sameCustomer, eq(sameCustomer.userId, sameProfile.id))
    .where(
      and(
        eq(me.id, customerId),
        // ② 표시가 비어 있으면 같지 않다(null = null은 참이 아니다)
        or(eq(sameProfile.id, myProfile.id), eq(sameProfile.identityHash, myProfile.identityHash)),
      ),
    );
}

function isVisitedBy(customerId: string): SQL {
  return and(
    inArray(visitedReservation.customerId, samePersonCustomerIds(customerId)),
    inArray(visitedReservation.status, [...VISITED_RESERVATION_STATUSES]),
  )!;
}

/**
 * 목록·지도 조회의 where에 넣는 조건: 신규 고객 전용이 아니거나, 이 고객이 그 샵 이력이 없는 매물만.
 * 바깥 쿼리의 slots(별칭 없이)를 참조한다. 매물 상태 조건(slotStatusIs, 연결 #16)·customerVisibleShop()과 나란히 넣는다.
 * customerId가 null(로그인 안 함, 원장님 모드로 둘러보기, 고객 계정 없음)이면 아무것도 거르지 않는다(#49 3장).
 * 매물이 아닌 표(시간대 slot_windows, #308)는 target으로 그 표의 샵·신규 고객 전용 컬럼을 넘긴다
 */
export function newCustomerOnlyVisible(
  customerId: string | null,
  target: { shopId: AnyColumn; newCustomerOnly: AnyColumn } = {
    shopId: slots.shopId,
    newCustomerOnly: slots.newCustomerOnly,
  },
): SQL {
  if (customerId === null) return sql`true`;
  const visitedThisShop = queryBuilder
    .select({ one: sql`1` })
    .from(visitedReservation)
    .innerJoin(visitedSlot, joinVisitedSlot)
    .where(and(isVisitedBy(customerId), eq(visitedSlot.shopId, target.shopId)));
  return or(eq(target.newCustomerOnly, false), not(exists(visitedThisShop)))!;
}

/** 여러 샵 중 이 고객이 이력이 있는 샵 id(지도 마커 묶음). 트랜잭션 안에서 확인하려면 tx를 넘긴다 */
export async function getVisitedShopIds(
  customerId: string,
  shopIds: readonly string[],
  db: Db = getDb(),
): Promise<Set<string>> {
  const ids = [...new Set(shopIds)];
  if (ids.length === 0) return new Set();
  const rows = await db
    .selectDistinct({ shopId: visitedSlot.shopId })
    .from(visitedReservation)
    .innerJoin(visitedSlot, joinVisitedSlot)
    .where(and(isVisitedBy(customerId), inArray(visitedSlot.shopId, ids)));
  return new Set(rows.map((row) => row.shopId));
}

/**
 * 여러 고객이 저마다 이력이 있는 샵 id. 고객이 많은 알림(새 매물 알림)에서 한 명씩 조회하지 않으려고 쓴다.
 * 기준은 getVisitedShopIds와 같다. 이력이 하나도 없는 고객은 결과에 없다
 */
export async function getVisitedShopIdsOf(
  customerIds: readonly string[],
  shopIds: readonly string[],
  db: Db = getDb(),
): Promise<Map<string, Set<string>>> {
  const visited = new Map<string, Set<string>>();
  if (customerIds.length === 0 || shopIds.length === 0) return visited;
  const rows = await db
    .selectDistinct({ customerId: me.id, shopId: visitedSlot.shopId })
    .from(me)
    .innerJoin(myProfile, eq(myProfile.id, me.userId))
    .innerJoin(sameProfile, eq(personKeyOf(sameProfile), personKeyOf(myProfile)))
    .innerJoin(sameCustomer, eq(sameCustomer.userId, sameProfile.id))
    .innerJoin(visitedReservation, eq(visitedReservation.customerId, sameCustomer.id))
    .innerJoin(visitedSlot, joinVisitedSlot)
    .where(
      and(
        inArray(me.id, [...new Set(customerIds)]),
        inArray(visitedSlot.shopId, [...new Set(shopIds)]),
        inArray(visitedReservation.status, [...VISITED_RESERVATION_STATUSES]),
      ),
    );
  for (const { customerId, shopId } of rows) {
    const shops = visited.get(customerId);
    if (shops) shops.add(shopId);
    else visited.set(customerId, new Set([shopId]));
  }
  return visited;
}

/** 이 샵에 이력이 없으면 true(상세 화면, 결제 직전 재검증 W11). 트랜잭션 안에서 확인하려면 tx를 넘긴다 */
export async function isNewCustomer(
  customerId: string,
  shopId: string,
  db: Db = getDb(),
): Promise<boolean> {
  return !(await getVisitedShopIds(customerId, [shopId], db)).has(shopId);
}
