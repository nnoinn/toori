// 시간대 매물 쿼리 조건 (#308). 서버에서 쓴다.
// notWindowSlot(): 지금 매물 목록·지도·관심 샵 목록에서 시간대 안에서 만든 매물을 빼는 조건(정찬형 queries.ts가 넣는다).
// staleWindowHold(): 결제 없이 홀딩이 끝난 시간대 칸(시간을 막지 않고 닫아도 된다, ③).
//   시간대 안 매물은 손님이 [예약하기]를 눌러 만든 칸이라 목록에는 시간대 카드로만 보인다
// hasServiceMatching(): 목록 필터 중 DB에서 거를 수 있는 것(서비스 종류·가격·할인율)에 맞는 서비스가 든 시간대
// occupyingSlot(): 시간대의 시작 시각을 막는 매물(예약됨, 결제 중, 원장님 사정으로 취소돼 [다시 열기] 전, S-110 2-2)

import {
  and,
  eq,
  exists,
  gt,
  gte,
  inArray,
  isNotNull,
  isNull,
  lte,
  not,
  or,
  type SQL,
  sql,
} from 'drizzle-orm';
import { QueryBuilder } from 'drizzle-orm/pg-core';

import {
  favorites,
  orders,
  reservations,
  shops,
  slots,
  slotWindowMenus,
  slotWindows,
} from '@/db/schema';
import type { HomeFilters } from '@/features/map/filters';
import type { MapBounds } from '@/features/map/types';

/** 시간대 안에서 만든 매물이 아님(한 시술 매물만) */
export function notWindowSlot(): SQL {
  return isNull(slots.windowId);
}

/** 시간대를 찾는 범위: 지도 영역, 시·군·구, 그 고객의 관심 샵(지금 매물 목록 SlotArea와 같다) */
export type WindowArea = { bounds: MapBounds } | { sigunguCode: string } | { favoritesOf: string };

const float = (value: number) => sql`${value}::float8`;

/**
 * 샵이 그 범위 안. 지금 매물 목록의 범위 조건(features/map/slot-list/queries.ts의 inBounds)과 같은 계산이다.
 * 지도 영역의 정확한 판단은 뒤의 ST_Intersects가 하고, 앞의 &&는 위치 색인(shops_location_idx)으로 둘레의 샵만 먼저 고른다.
 * 뒤의 것만 있으면 색인을 쓰지 못해 샵 표를 모두 읽는다(#1127)
 */
export function shopInArea(area: WindowArea): SQL {
  if ('bounds' in area) {
    const { sw, ne } = area.bounds;
    const box = sql`ST_MakeEnvelope(${float(sw.lng)}, ${float(sw.lat)}, ${float(ne.lng)}, ${float(ne.lat)}, 4326)`;
    return sql`(${shops.location} && ${box}::geography and ST_Intersects(${shops.location}::geometry, ${box}))`;
  }
  if ('sigunguCode' in area) return eq(shops.sigunguCode, area.sigunguCode);
  return sql`${shops.id} in (select ${favorites.shopId} from ${favorites} where ${favorites.customerId} = ${area.favoritesOf})`;
}

// DB 연결 없이 조건 안의 하위 쿼리만 만든다. 실행할 때 바깥 쿼리와 같은 이름 규칙(snake_case)으로 바뀐다
const queryBuilder = new QueryBuilder({ casing: 'snake_case' });

/**
 * 서비스 종류·가격·할인율 필터에 맞는 서비스가 하나라도 든 시간대. 바깥 쿼리의 slot_windows를 가리킨다. 고른 것이 없으면 조건 없음.
 * 한 서비스가 고른 것에 모두 맞아야 한다(menusMatchingFilters와 같은 규칙). 시작 시각 필터는 남은 시간을 계산해야 알 수 있어
 * 여기서 보지 않는다. 이 조건은 읽을 시간대를 줄일 뿐이고, 카드에 셀 서비스는 부른 쪽이 다시 고른다(windowCardSummary)
 */
export function hasServiceMatching(
  filters: Pick<HomeFilters, 'services' | 'price' | 'minDiscount'>,
): SQL | undefined {
  const { services, price, minDiscount } = filters;
  const picked = and(
    services.length > 0 ? inArray(slotWindowMenus.serviceType, services) : undefined,
    // 적은 값도 포함한다(price-range.ts inPriceRange와 같은 규칙)
    price.min === null ? undefined : gte(slotWindowMenus.salePrice, price.min),
    price.max === null ? undefined : lte(slotWindowMenus.salePrice, price.max),
    minDiscount === null ? undefined : gte(slotWindowMenus.discountRate, minDiscount),
  );
  if (!picked) return undefined;
  return exists(
    queryBuilder
      .select({ one: sql`1` })
      .from(slotWindowMenus)
      .where(and(eq(slotWindowMenus.windowId, slotWindows.id), picked)),
  );
}

/** 이 매물에 결제 대기 주문이 있다(결제창을 연 뒤 결과가 아직 정해지지 않음). 바깥 쿼리의 slots를 가리킨다 */
export function hasPendingOrder(): SQL {
  return exists(
    queryBuilder
      .select({ one: sql`1` })
      .from(orders)
      .where(and(eq(orders.slotId, slots.id), eq(orders.status, 'pending'))),
  );
}

/**
 * 결제 없이 홀딩이 끝난 시간대 칸(#308 ③): 시간대 안에서 만든 게시중 매물인데 홀딩이 없거나 끝났고 결제 대기 주문도 없다.
 * 이 칸은 시간을 막지 않고(고객 시작 시각 계산), 마감(hold_released)으로 닫아도 된다. 결제 대기 주문이 있으면
 * (결제는 했는데 확인이 늦는 경우) 결과가 나올 때까지 시간을 막는다. 닫으면 늦게 확인된 정상 결제가 자동 취소되기 때문이다
 */
export function staleWindowHold(now: Date): SQL {
  return and(
    isNotNull(slots.windowId),
    eq(slots.status, 'published'),
    // lte()로 비교해야 시각이 컬럼 형식으로 바뀐다(sql``에 Date를 바로 넣으면 드라이버가 받지 못한다)
    or(isNull(slots.holdExpiresAt), lte(slots.holdExpiresAt, now)),
    not(hasPendingOrder()),
  )!;
}

/**
 * 원장님 사정으로 취소한 예약의 매물이고, 원장님이 아직 [다시 열기]를 누르지 않았다(S-110, #615 6번). 바깥 쿼리의 slots를 가리킨다.
 * 원장님이 그 시간에 못 해서 취소했을 수 있어서, 그 시간은 같은 묶음 디자이너의 시간대에서 [다시 열기] 전까지 막아 둔다
 */
export function ownerFaultTimeHeld(): SQL {
  return exists(
    queryBuilder
      .select({ one: sql`1` })
      .from(reservations)
      .where(
        and(
          eq(reservations.slotId, slots.id),
          eq(reservations.cancelActor, 'owner_fault'),
          isNull(reservations.sameTimeReopenedAt),
        ),
      ),
  );
}

/**
 * 시간대의 시작 시각을 막는 매물(S-110 2-2). 막는 시간은 부른 쪽이 그 매물의 디자이너와 같은 묶음 서비스에만 쓴다.
 * - 예약됨
 * - 결제 중: 홀딩이 남은 매물. 시간대 칸은 홀딩이 끝났어도 결제 대기 주문이 있으면 막는다(staleWindowHold의 반대, #308 ③)
 * - 원장님 사정으로 취소돼 [다시 열기] 전(ownerFaultTimeHeld)
 * 그냥 올려 둔 한 시술 매물(결제 중이 아닌 게시예정·게시중)은 막지 않는다. 겹쳐 올리고 예약할 때 연동한다(S-110)
 */
export function occupyingSlot(now: Date): SQL {
  return or(
    eq(slots.status, 'reserved'),
    // 미리 올린 한 시술 매물은 게시 시각이 지나도 DB 상태가 scheduled라 둘 다 본다(#764·#765). 홀딩은 지금 게시중인 매물에만 걸린다
    and(inArray(slots.status, ['scheduled', 'published']), gt(slots.holdExpiresAt, now)),
    // 시간대에서 만든 칸은 처음부터 published다(hold-store의 insert)
    and(eq(slots.status, 'published'), isNotNull(slots.windowId), hasPendingOrder()),
    and(eq(slots.status, 'cancelled'), ownerFaultTimeHeld()),
  )!;
}
