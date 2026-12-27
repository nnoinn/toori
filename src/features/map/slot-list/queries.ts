// 홈 목록·지도 매물 조회 (J4, C-201·C-204·C-205·C-206, #19 D4·D8). 이 화면에서만 쓰는 서버 코드라 화면 폴더에 둔다.
// 지도는 지금 보이는 영역 안, 지도 없는 매물 목록(#215)은 고른 시·군·구 안의, 고객에게 보이는 게시중 매물만 본다.
// 조건 네 가지를 꼭 같이 넣는다:
//   승인 샵(customerVisibleShop, #50) · 게시중(slotStatusIs, 연결 #16) · 신규 고객 전용(newCustomerOnlyVisible, #49)
//   · 시간대 안에서 만든 매물이 아님(notWindowSlot, #308. 그 매물은 시간대 카드로만 보인다)
// 시간대 매물(#308)은 강규민님 listSlotWindows로 받아 같은 정렬로 섞는다(merge.ts). 지도의 핀·묶음과 매물 수에는 시간대를 1개씩 더한다.
// select…는 DB를 받아서 테스트(withRollback)에서도 같은 조회를 쓸 수 있게 했다.

import 'server-only';

import {
  and,
  asc,
  count,
  desc,
  eq,
  gt,
  gte,
  ilike,
  inArray,
  lt,
  lte,
  not,
  or,
  type SQL,
  sql,
  type SQLWrapper,
} from 'drizzle-orm';

import { getDb } from '@/db';
import { favorites, shopImages, shops, slots, slotWindows } from '@/db/schema';
import { slotStatusIs } from '@/features/slot-status/slot-status-sql';
import { KST_TIME_ZONE } from '@/lib/time';
import { newCustomerOnlyVisible } from '@/server/customers';
import { categoryLabel, type SearchTerm, TIME_FILTER_RANGES } from '@/server/policy';
import { customerVisibleShop } from '@/server/shops/visibility';
import { listSlotWindows, notWindowSlot, type SlotWindowCard } from '@/server/slot-windows';
import { sameTimeHeldSql } from '@/server/slots/same-time';

import { EMPTY_FILTERS, type HomeFilters } from '../filters';
import { MAP_PIN_LIMIT, mapStage } from '../map-config';
import { sumAreas } from '../region-groups';
import { containsPattern, SEARCH_SPACES, type SearchKeyword, searchTerms } from '../search';
import type { LatLng, MapArea, MapBounds, MapMarks, MapShop } from '../types';
import { slotBadges } from './badges';
import { encodeCursor, SLOT_PAGE_SIZE, type SlotCursor } from './cursor';
import { keepDesignerWindows } from './designer-windows';
import { shopImageUrl } from './image-url';
import {
  addWindowPins,
  compareKeys,
  type Keyed,
  mergePage,
  mergeRanked,
  type SortKey,
} from './merge';
import { type FavoriteShop, orderFavoriteShops } from './shop-groups';
import type { SlotSort } from './sort';
import type { ListItem, SlotListItem, SlotListPage, WindowListItem } from './types';

type DbReader = Pick<ReturnType<typeof getDb>, 'select'>;

/** 매물을 찾는 범위: 지도 영역, 시·군·구(지도 없는 매물 목록), 그 고객의 팔로우한 샵(#215, C-209) */
export type SlotArea = { bounds: MapBounds } | { sigunguCode: string } | { favoritesOf: string };

/** 범위 → 조건 */
function areaCondition(area: SlotArea): SQL {
  if ('bounds' in area) return inBounds(area.bounds);
  if ('sigunguCode' in area) return eq(shops.sigunguCode, area.sigunguCode);
  return sql`${slots.shopId} in (select ${favorites.shopId} from ${favorites} where ${favorites.customerId} = ${area.favoritesOf})`;
}

export type HomeSlotQuery = {
  bounds: MapBounds;
  filters: HomeFilters;
  /** 로그인한 고객 계정. 없으면(로그인 안 함, 원장님 모드) 신규 고객 전용 매물도 거르지 않는다(#49 3장) */
  customerId: string | null;
  /** 서버 시각. 상태·배지를 같은 시각으로 정한다 */
  now: Date;
  /** 검색어(C-210, 매물 목록 ?q=). 없으면 거르지 않는다 */
  keyword?: SearchKeyword | null;
};

const float = (value: number) => sql`${value}::float8`;

/**
 * 샵 위치가 지도 영역 안. 정확한 판단은 뒤의 ST_Intersects가 하고, 앞의 &&는 위치 색인(shops_location_idx)으로 둘레의 샵만 먼저 고른다.
 * 뒤의 것만 있으면 색인을 쓰지 못해 샵 표를 모두 읽는다
 */
function inBounds({ sw, ne }: MapBounds): SQL {
  const area = sql`ST_MakeEnvelope(${float(sw.lng)}, ${float(sw.lat)}, ${float(ne.lng)}, ${float(ne.lat)}, 4326)`;
  return sql`(${shops.location} && ${area}::geography and ST_Intersects(${shops.location}::geometry, ${area}))`;
}

/** 샵 위치의 위도·경도 */
const shopLat = sql<number>`ST_Y(${shops.location}::geometry)`;
const shopLng = sql<number>`ST_X(${shops.location}::geometry)`;

/** 기준점에서 샵까지 거리(m) */
function distanceFrom({ lat, lng }: LatLng) {
  return sql<number>`ST_Distance(${shops.location}, ST_SetSRID(ST_MakePoint(${float(lng)}, ${float(lat)}), 4326)::geography)`.mapWith(
    Number,
  );
}

/** 시작 시각의 한국 시간 시(0~23) */
const startHourKst = sql<number>`extract(hour from ${slots.startAt} at time zone ${KST_TIME_ZONE})`;

type Range = { min: number | null; max: number | null };

/** 고른 구간 중 하나에 들면(min 이상 max 미만). 고른 구간이 없으면 조건 없음 */
function inAnyRange(value: SQL, ranges: readonly Range[]): SQL | undefined {
  if (ranges.length === 0) return undefined;
  return or(
    ...ranges.map(
      (range) =>
        and(
          range.min === null ? undefined : gte(value, range.min),
          range.max === null ? undefined : lt(value, range.max),
        ) ?? sql`true`,
    ),
  );
}

/** 필터(J5) → 조건 */
function filterConditions(filters: HomeFilters): (SQL | undefined)[] {
  return [
    filters.category ? eq(shops.category, filters.category) : undefined,
    filters.services.length > 0 ? inArray(slots.serviceType, filters.services) : undefined,
    // 적은 값도 포함한다(price-range.ts inPriceRange와 같은 규칙)
    filters.price.min === null ? undefined : gte(slots.salePrice, filters.price.min),
    filters.price.max === null ? undefined : lte(slots.salePrice, filters.price.max),
    inAnyRange(
      startHourKst,
      TIME_FILTER_RANGES.filter((range) => filters.times.includes(range.key)),
    ),
    filters.minDiscount === null ? undefined : gte(slots.discountRate, filters.minDiscount),
  ];
}

/** 그 칸에 넓힌 말이 들어 있는지. 칸의 띄어쓰기와 대소문자는 보지 않는다(search.ts includesTerm과 같은 규칙) */
function columnIncludesWord(column: SQLWrapper, word: string): SQL {
  return ilike(sql`translate(${column}, ${SEARCH_SPACES}, '')`, containsPattern(word));
}

/**
 * 낱말 하나가 딱 맞는 조건(search.ts wordMatches와 같은 규칙). 샵 이름·디자이너 이름(S-110)은 손님이 적은 말로,
 * 메뉴 이름은 공통 사전으로 넓힌 말로, 서비스 종류는 그 말이 뜻하는 종류로 본다. 디자이너 이름이 빈 매물은 디자이너 이름으로는
 * 맞지 않는다. 빈 칸(null)이 섞여도 참·거짓만 나오게 감싼다(not과 맞는 낱말 세기에 쓴다)
 */
function wordCondition(term: SearchTerm): SQL {
  const [typed] = term.names;
  const matched = or(
    columnIncludesWord(shops.name, typed),
    columnIncludesWord(slots.designerName, typed),
    ...term.names.map((name) => columnIncludesWord(slots.menuName, name)),
    term.types.length > 0 ? inArray(slots.serviceType, term.types) : undefined,
  );
  return sql`coalesce(${matched}, false)`;
}

/** 딱 맞는 낱말 수(비슷한 결과의 '낱말 하나라도'에서 많이 맞는 순으로 놓는다) */
function matchedWordCount(terms: readonly SearchTerm[]): SQL<number> {
  return sql<number>`(${sql.join(
    terms.map((term) => sql`(case when ${wordCondition(term)} then 1 else 0 end)`),
    sql` + `,
  )})`.mapWith(Number);
}

/**
 * 검색어(C-210) → 조건(search.ts matchesSearchKeyword와 같은 규칙). 낱말마다 공통 사전으로 넓혀(searchTermsOf) 모두 맞아야 한다.
 * 검색어에 match가 있으면 비슷한 결과를 찾는다. similar: 낱말마다 딱 맞거나 그 말이 들어가는 종류이고 딱 맞지는 않는 것,
 * atLeast: 딱 맞는 낱말이 N개 이상인 것
 */
function keywordCondition(keyword: SearchKeyword | null | undefined): SQL | undefined {
  if (!keyword) return undefined;
  const terms = searchTerms(keyword);
  const { match } = keyword;
  if (match?.kind === 'atLeast') return gte(matchedWordCount(terms), match.words);
  const exact = and(...terms.map(wordCondition))!;
  if (!match) return exact;
  return and(
    not(exact),
    ...terms.map((term) =>
      or(
        wordCondition(term),
        term.similarTypes.length > 0 ? inArray(slots.serviceType, term.similarTypes) : undefined,
      ),
    ),
  );
}

/** 범위(지도 영역 또는 시·군·구)와 필터·로그인·시각 */
export type VisibleSlotQuery = Omit<HomeSlotQuery, 'bounds'> & SlotArea;

/** 홈 목록·지도·매물 목록에 보이는 매물 조건 */
function visibleSlotConditions(query: VisibleSlotQuery): SQL {
  return and(
    customerVisibleShop(),
    slotStatusIs('published', query.now),
    newCustomerOnlyVisible(query.customerId),
    notWindowSlot(),
    areaCondition(query),
    ...filterConditions(query.filters),
    keywordCondition(query.keyword),
  )!;
}

/**
 * 범위 안 시간대 카드(#308). 매물과 같은 범위·필터·검색어·로그인·시각으로 부른다.
 * 검색어(C-210)는 listSlotWindows(강규민)가 서비스마다 매물과 같은 규칙으로 보고, 맞는 서비스로만 카드를 만든다(#628)
 */
async function visibleWindows(db: DbReader, query: VisibleSlotQuery): Promise<SlotWindowCard[]> {
  const { filters, customerId, now, keyword } = query;
  const area: SlotArea =
    'bounds' in query
      ? { bounds: query.bounds }
      : 'sigunguCode' in query
        ? { sigunguCode: query.sigunguCode }
        : { favoritesOf: query.favoritesOf };
  return listSlotWindows(db, { ...area, filters, keyword, customerId, now });
}

/** 시간대가 있는 샵의 시·군·구와 기준점에서의 거리(매물과 같은 계산). 기준점이 없으면 거리는 null */
async function selectWindowShops(
  db: DbReader,
  shopIds: string[],
  origin: LatLng | null,
): Promise<Map<string, { sigunguCode: string; distanceMeters: number | null }>> {
  if (shopIds.length === 0) return new Map();
  const rows = await db
    .select({
      shopId: shops.id,
      sigunguCode: shops.sigunguCode,
      distanceMeters: origin ? distanceFrom(origin) : sql<null>`null::float8`,
    })
    .from(shops)
    .where(inArray(shops.id, [...new Set(shopIds)]));
  return new Map(rows.map(({ shopId, ...rest }) => [shopId, rest]));
}

/** 시간대의 게시 시각(ms). 시간대 카드(listSlotWindows)에는 없어서 최신순일 때만 따로 읽는다 */
async function selectWindowPublishTimes(
  db: DbReader,
  windowIds: string[],
): Promise<Map<string, number>> {
  if (windowIds.length === 0) return new Map();
  const rows = await db
    .select({ windowId: slotWindows.id, publishAt: slotWindows.publishAt })
    .from(slotWindows)
    .where(inArray(slotWindows.id, windowIds));
  return new Map(rows.map((row) => [row.windowId, row.publishAt.getTime()]));
}

/** 범위 안 매물 수(매물 목록 제목, #215). 시간대는 1개씩 센다 */
export async function countListItems(db: DbReader, query: VisibleSlotQuery): Promise<number> {
  const [[row], windows] = await Promise.all([
    db
      .select({ total: count() })
      .from(slots)
      .innerJoin(shops, eq(shops.id, slots.shopId))
      .where(visibleSlotConditions(query)),
    visibleWindows(db, query),
  ]);
  return (row?.total ?? 0) + windows.length;
}

/** 영역 안 샵마다 매물 수(핀). 매물 많은 순. pinLimit을 넘는지 알 수 있게 하나 더 읽는다 */
async function selectPins(
  db: DbReader,
  query: HomeSlotQuery,
  pinLimit: number,
): Promise<MapShop[]> {
  const slotCount = count();
  const rows = await db
    .select({
      shopId: shops.id,
      name: shops.name,
      lat: shopLat.mapWith(Number),
      lng: shopLng.mapWith(Number),
      slotCount,
      category: shops.category,
      sigunguCode: shops.sigunguCode,
    })
    .from(slots)
    .innerJoin(shops, eq(shops.id, slots.shopId))
    .where(visibleSlotConditions(query))
    .groupBy(shops.id)
    .orderBy(desc(slotCount), asc(shops.id))
    .limit(pinLimit + 1);
  // 업종은 DB 검사 조건(shops_category_check)으로 두 값만 들어 있다
  return rows.map((row) => ({ ...row, category: row.category as MapShop['category'] }));
}

/** 영역 안 시·군·구마다 매물 수와 그 매물들의 가운데. 시·군·구는 전국에 250곳쯤이라 자르지 않는다 */
function selectAreas(db: DbReader, query: HomeSlotQuery): Promise<MapArea[]> {
  return db
    .select({
      sigunguCode: shops.sigunguCode,
      slotCount: count(),
      lat: sql<number>`avg(${shopLat})`.mapWith(Number),
      lng: sql<number>`avg(${shopLng})`.mapWith(Number),
    })
    .from(slots)
    .innerJoin(shops, eq(shops.id, slots.shopId))
    .where(visibleSlotConditions(query))
    .groupBy(shops.sigunguCode);
}

/** 영역 안 시간대를 매물 1개로. 시·군·구는 시간대 카드에 없어서 같이 찾는다 */
async function selectWindowPins(db: DbReader, query: HomeSlotQuery) {
  const windows = await visibleWindows(db, query);
  const places = await selectWindowShops(
    db,
    windows.map((window) => window.shopId),
    null,
  );
  return windows.flatMap(({ shopId, shopName, lat, lng, category }) => {
    const place = places.get(shopId);
    if (!place) return [];
    return [{ shopId, shopName, lat, lng, category, sigunguCode: place.sigunguCode, slotCount: 1 }];
  });
}

/**
 * 지도에 찍을 것(#204, #1012 손-3). 가까이서는 영역 안 샵마다 핀을, 멀리서는 시·군·구마다 매물 수를 준다.
 * 가까이서도 샵이 pinLimit곳을 넘으면 잘라내지 않고 시·군·구마다 센 수로 준다. 그래서 더하면 늘 목록의 매물 수(countListItems)와 같다
 */
export async function selectMapMarks(
  db: DbReader,
  query: HomeSlotQuery & { level: number },
  pinLimit = MAP_PIN_LIMIT,
): Promise<MapMarks> {
  const windowPins = selectWindowPins(db, query);
  if (mapStage(query.level) === 'dong') {
    const [pins, windows] = await Promise.all([selectPins(db, query, pinLimit), windowPins]);
    const items = addWindowPins(pins, windows);
    if (items.length <= pinLimit) return { kind: 'shops', items };
  }
  const [areas, windows] = await Promise.all([selectAreas(db, query), windowPins]);
  return { kind: 'areas', level: query.level, items: sumAreas([...areas, ...windows]) };
}

export type SlotPageQuery = VisibleSlotQuery & {
  /** 거리순 기준점: 내 위치, 없으면 고른 동네 중심(D4) */
  origin: LatLng;
  sort: SlotSort;
  cursor: SlotCursor | null;
  /** 마커를 눌러 고른 샵. 없으면 영역 안 전체 */
  shopId: string | null;
  /** 그 디자이너 매물만(C-312 샵 프로필 칩·디자이너 창). 없으면 모든 디자이너 */
  designerId?: string | null;
};

/** 최신순의 게시 시각. DB의 시각은 백만분의 1초까지, 커서(ISO)는 천분의 1초까지라 같은 자리로 잘라 비교한다 */
const publishedAtMs = sql`date_trunc('milliseconds', ${slots.publishAt})`;

/**
 * 매물 정렬 순서. 같은 정렬 값끼리는 매물 ID 순이다(merge.ts compareKeys와 같은 순서).
 * 거리순만은 거리가 같으면 샵 → 시작 시각 → 매물 ID 순이다(같은 샵 매물을 붙여 시작이 빠른 순으로, 11/18 정찬형).
 * 최신순·낮은 가격순은 값이 같으면 시작 시각 → 매물 ID 순이다(한 번에 올린 매물은 게시 시각과 가격이 같다, merge.ts)
 */
function sortOrder(sort: SlotSort, distance: SQL<number>): SQL[] {
  switch (sort) {
    case 'near':
      return [asc(distance), asc(slots.shopId), asc(slots.startAt), asc(slots.id)];
    case 'discount':
      return [desc(slots.discountRate), asc(slots.id)];
    case 'imminent':
      return [asc(slots.startAt), asc(slots.id)];
    case 'newest':
      return [desc(publishedAtMs), asc(slots.startAt), asc(slots.id)];
    case 'cheapest':
      return [asc(slots.salePrice), asc(slots.startAt), asc(slots.id)];
  }
}

/** 커서(마지막으로 본 줄) 다음부터 가져오는 조건(sortOrder 순서로 커서보다 뒤인 줄). 커서 모양이 모자라면 조건 없음 */
function afterCursor(sort: SlotSort, distance: SQL<number>, cursor: SlotCursor): SQL | undefined {
  switch (sort) {
    case 'near':
      if (!cursor.shopId || !cursor.startAt) return undefined;
      // (거리, 샵, 시작 시각, ID)가 커서의 값보다 뒤인 줄. 행 비교는 왼쪽 값부터 차례로 비교한다
      return sql`(${distance}, ${slots.shopId}, ${slots.startAt}, ${slots.id}) > (${float(Number(cursor.value))}, ${cursor.shopId}::uuid, ${cursor.startAt}::timestamptz, ${cursor.id}::uuid)`;
    case 'discount': {
      const value = Number(cursor.value);
      return or(
        lt(slots.discountRate, value),
        and(eq(slots.discountRate, value), gt(slots.id, cursor.id)),
      );
    }
    case 'imminent': {
      const value = new Date(cursor.value);
      return or(gt(slots.startAt, value), and(eq(slots.startAt, value), gt(slots.id, cursor.id)));
    }
    case 'newest': {
      if (!cursor.startAt) return undefined;
      const value = sql`${cursor.value}::timestamptz`;
      return or(
        lt(publishedAtMs, value),
        and(
          eq(publishedAtMs, value),
          sql`(${slots.startAt}, ${slots.id}) > (${cursor.startAt}::timestamptz, ${cursor.id}::uuid)`,
        ),
      );
    }
    case 'cheapest':
      if (!cursor.startAt) return undefined;
      return sql`(${slots.salePrice}, ${slots.startAt}, ${slots.id}) > (${Number(cursor.value)}::int, ${cursor.startAt}::timestamptz, ${cursor.id}::uuid)`;
  }
}

/**
 * 목록 한 쪽(20개, D8). 매물 정렬은 DB에서 하고(sortOrder), 범위 안 시간대(#308)는 같은 정렬 값으로 끼워 넣는다(merge.ts).
 * 커서는 매물이든 시간대든 마지막 줄을 가리킨다
 */
export async function selectSlotPage(db: DbReader, query: SlotPageQuery): Promise<SlotListPage> {
  const distance = distanceFrom(query.origin);
  const { cursor } = query;
  const [rows, areaWindows] = await Promise.all([
    db
      .select(listColumns(distance, query))
      .from(slots)
      .innerJoin(shops, eq(shops.id, slots.shopId))
      .where(
        and(
          visibleSlotConditions(query),
          query.designerId ? eq(slots.designerId, query.designerId) : undefined,
          query.shopId ? eq(slots.shopId, query.shopId) : undefined,
          cursor ? afterCursor(query.sort, distance, cursor) : undefined,
        ),
      )
      .orderBy(...sortOrder(query.sort, distance))
      .limit(SLOT_PAGE_SIZE + 1),
    visibleWindows(db, query).then((found) => keepDesignerWindows(db, found, query.designerId)),
  ]);
  const windows = query.shopId
    ? areaWindows.filter((window) => window.shopId === query.shopId)
    : areaWindows;
  const page = mergePage<ListItem>({
    sort: query.sort,
    ...(await keyedEntries(db, query, rows, windows)),
    cursor,
    size: SLOT_PAGE_SIZE,
  });
  return {
    items: page.items,
    nextCursor: page.nextCursor ? encodeCursor(page.nextCursor) : null,
  };
}

/** 매물 줄과 시간대 카드 → 정렬 값을 붙인 목록 줄. 시간대의 게시 시각은 최신순일 때만 읽는다 */
async function keyedEntries(
  db: DbReader,
  query: Pick<SlotPageQuery, 'sort' | 'origin' | 'customerId' | 'now'>,
  rows: SlotRow[],
  windows: SlotWindowCard[],
): Promise<{ slots: Keyed<ListItem>[]; windows: Keyed<ListItem>[] }> {
  const [windowItems, publishTimes] = await Promise.all([
    toWindowItems(db, windows, query.origin),
    query.sort === 'newest'
      ? selectWindowPublishTimes(
          db,
          windows.map((window) => window.windowId),
        )
      : undefined,
  ]);
  return {
    slots: rows.map((row) => ({ key: slotSortKey(query.sort, row), item: toListItem(row, query) })),
    windows: windowItems.map(({ item, card }) => ({
      key: windowSortKey(query.sort, item, card, publishTimes?.get(card.windowId)),
      item,
    })),
  };
}

/** 비슷한 결과(C-210)를 보여 주는 수 상한(🟡 20개). 매물 개수에는 세지 않고 광고 카드도 넣지 않는다 */
export const SIMILAR_LIMIT = 20;

export type SimilarQuery = VisibleSlotQuery & {
  keyword: SearchKeyword;
  origin: LatLng;
  sort: SlotSort;
  /** 딱 맞는 결과가 하나도 없었는지. 없을 때만 낱말 하나라도 맞는 매물까지 찾는다 */
  exactEmpty: boolean;
};

/**
 * 비슷한 결과(C-210, 12/22 nnoinn). 딱 맞는 결과를 다 보여 준 뒤 그 아래에 나눠 보여 준다. 범위·필터·로그인 조건은 딱 맞는 결과와 같다.
 * 1. 그 말이 들어가는 종류의 다른 매물(search.ts similar, 예: "뿌염" → 염색). 고른 정렬 순서이고, 딱 맞는 결과에 나온 시간대는 뺀다
 * 2. 딱 맞는 매물도 1도 없으면 낱말 가운데 하나라도 딱 맞는 매물(낱말이 둘 이상일 때). 🟡 맞는 낱말이 많은 순, 같으면 고른 정렬 순서다
 * 둘 다 SIMILAR_LIMIT개까지다
 */
export async function selectSimilarItems(db: DbReader, query: SimilarQuery): Promise<ListItem[]> {
  const similar = await selectSimilarByType(db, query);
  if (similar.length > 0 || !query.exactEmpty || query.keyword.words.length < 2) return similar;
  return selectPartialMatches(db, query);
}

async function selectSimilarByType(db: DbReader, query: SimilarQuery): Promise<ListItem[]> {
  // 비슷한 종류가 있는 낱말이 없으면 모든 낱말이 딱 맞아야 해서 딱 맞는 결과 말고는 없다
  if (searchTerms(query.keyword).every((term) => term.similarTypes.length === 0)) return [];
  const distance = distanceFrom(query.origin);
  const similar = { ...query, keyword: { ...query.keyword, match: { kind: 'similar' as const } } };
  const [rows, windows, exactWindows] = await Promise.all([
    db
      .select(listColumns(distance, query))
      .from(slots)
      .innerJoin(shops, eq(shops.id, slots.shopId))
      .where(visibleSlotConditions(similar))
      .orderBy(...sortOrder(query.sort, distance))
      .limit(SIMILAR_LIMIT),
    visibleWindows(db, similar),
    // 딱 맞는 결과가 비었으면 거기 나온 시간대도 없다
    query.exactEmpty ? [] : visibleWindows(db, query),
  ]);
  // 딱 맞는 서비스가 있는 시간대는 딱 맞는 결과에 이미 나왔다
  const shown = new Set(exactWindows.map((window) => window.windowId));
  const keyed = await keyedEntries(
    db,
    query,
    rows,
    windows.filter((window) => !shown.has(window.windowId)),
  );
  return mergeRanked(query.sort, [...keyed.slots, ...keyed.windows], SIMILAR_LIMIT);
}

async function selectPartialMatches(db: DbReader, query: SimilarQuery): Promise<ListItem[]> {
  const distance = distanceFrom(query.origin);
  const matched = matchedWordCount(searchTerms(query.keyword));
  const [rows, windows] = await Promise.all([
    db
      .select({ ...listColumns(distance, query), matched })
      .from(slots)
      .innerJoin(shops, eq(shops.id, slots.shopId))
      .where(and(visibleSlotConditions({ ...query, keyword: null }), gte(matched, 1)))
      .orderBy(desc(matched), ...sortOrder(query.sort, distance))
      .limit(SIMILAR_LIMIT),
    windowsByMatchedWords(db, query),
  ]);
  const matchedById = new Map<string, number>([
    ...rows.map((row) => [row.slotId, row.matched] as const),
    ...windows.map(({ card, words }) => [card.windowId, words] as const),
  ]);
  const keyed = await keyedEntries(
    db,
    query,
    rows,
    windows.map(({ card }) => card),
  );
  return mergeRanked(
    query.sort,
    [...keyed.slots, ...keyed.windows].map((entry) => ({
      ...entry,
      rank: matchedById.get(entry.key.id) ?? 0,
    })),
    SIMILAR_LIMIT,
  );
}

/**
 * 낱말 하나라도 딱 맞는 시간대와 맞는 낱말 수. 시간대 카드는 서비스마다 맞춰 본 것이라 수를 같이 받지 못해서,
 * (낱말 수 - 1)개 이상부터 1개 이상까지 내려가며 부르고 처음 나온 수를 그 시간대의 수로 둔다(모두 맞는 것은 딱 맞는 결과라 없다).
 * 카드 요약도 그때 맞은 서비스로 만든 것이다
 */
async function windowsByMatchedWords(
  db: DbReader,
  query: SimilarQuery,
): Promise<{ card: SlotWindowCard; words: number }[]> {
  const found = new Map<string, { card: SlotWindowCard; words: number }>();
  for (let words = query.keyword.words.length - 1; words >= 1; words -= 1) {
    const cards = await visibleWindows(db, {
      ...query,
      keyword: { ...query.keyword, match: { kind: 'atLeast', words } },
    });
    for (const card of cards) {
      if (!found.has(card.windowId)) found.set(card.windowId, { card, words });
    }
  }
  return [...found.values()];
}

type SlotRow = {
  slotId: string;
  shopId: string;
  shopName: string;
  category: string;
  menuName: string;
  designerName: string | null;
  startAt: Date;
  publishAt: Date;
  listPrice: number;
  salePrice: number;
  discountRate: number;
  newCustomerOnly: boolean;
  holdCustomerId: string | null;
  holdExpiresAt: Date | null;
  sameTimeHeld: boolean;
  /** 기준점이 없으면(팔로우한 샵 매물, 위치를 아직 안 고름) null */
  distanceMeters: number | null;
  imagePath: string | null;
};

/** 목록 카드에 쓰는 칸(샵 대표 사진 하나 포함). 같은 묶음 결제 중(S-110)은 보는 손님 본인의 홀딩을 빼고 본다 */
function listColumns<Distance extends number | null>(
  distance: SQL<Distance>,
  query: Pick<HomeSlotQuery, 'customerId' | 'now'>,
) {
  return {
    slotId: slots.id,
    shopId: slots.shopId,
    shopName: shops.name,
    category: shops.category,
    menuName: slots.menuName,
    designerName: slots.designerName,
    startAt: slots.startAt,
    publishAt: slots.publishAt,
    listPrice: slots.listPrice,
    salePrice: slots.salePrice,
    discountRate: slots.discountRate,
    newCustomerOnly: slots.newCustomerOnly,
    holdCustomerId: slots.holdCustomerId,
    holdExpiresAt: slots.holdExpiresAt,
    sameTimeHeld: sql<boolean>`${sameTimeHeldSql(query.now, query.customerId)}`,
    distanceMeters: distance,
    imagePath: sql<
      string | null
    >`(select ${shopImages.storagePath} from ${shopImages} where ${shopImages.shopId} = ${shops.id} and ${shopImages.kind} = 'main' order by ${shopImages.sortOrder} limit 1)`,
  };
}

/** 배지는 서버 시각으로 정한다(공통 UI SlotCard 규칙, badges.ts) */
function toListItem(row: SlotRow, query: Pick<HomeSlotQuery, 'customerId' | 'now'>): SlotListItem {
  return {
    kind: 'slot',
    slotId: row.slotId,
    shopId: row.shopId,
    shopName: row.shopName,
    category: categoryLabel(row.category),
    menuName: row.menuName,
    designerName: row.designerName,
    startAt: row.startAt.toISOString(),
    listPrice: row.listPrice,
    salePrice: row.salePrice,
    discountRate: row.discountRate,
    imageUrl: shopImageUrl(row.imagePath),
    distanceMeters: row.distanceMeters,
    badges: slotBadges(row, query.customerId, query.now),
  };
}

/** 매물의 정렬 값(DB 정렬과 같은 값). 거리순에는 기준점이 늘 있어 거리가 있다 */
function slotSortKey(sort: SlotSort, row: SlotRow): SortKey {
  const time = row.startAt.getTime();
  const values: Record<SlotSort, number> = {
    near: row.distanceMeters ?? 0,
    discount: row.discountRate,
    imminent: time,
    newest: row.publishAt.getTime(),
    cheapest: row.salePrice,
  };
  return { value: values[sort], id: row.slotId, shop: row.shopId, time };
}

/**
 * 시간대의 정렬 값: 샵 거리, 서비스 중 가장 큰 할인율, 가장 빠른 시작 시각, 시간대의 게시 시각, 서비스 중 가장 낮은 할인가.
 * 게시 시각(publishedAt)은 최신순일 때만 읽어 넘긴다(selectWindowPublishTimes)
 */
function windowSortKey(
  sort: SlotSort,
  item: WindowListItem,
  card: SlotWindowCard,
  publishedAt = 0,
): SortKey {
  const time = new Date(card.earliestStartAt).getTime();
  const values: Record<SlotSort, number> = {
    near: item.distanceMeters ?? 0,
    discount: card.maxDiscountRate,
    imminent: time,
    newest: publishedAt,
    cheapest: card.minSalePrice,
  };
  return { value: values[sort], id: card.windowId, shop: card.shopId, time };
}

/** 시간대 카드 → 목록 한 줄. 거리는 매물과 같은 계산으로 DB에서 구한다(같은 샵 매물과 거리가 같다) */
async function toWindowItems(
  db: DbReader,
  cards: SlotWindowCard[],
  origin: LatLng | null,
): Promise<{ item: WindowListItem; card: SlotWindowCard }[]> {
  const places = await selectWindowShops(
    db,
    cards.map((card) => card.shopId),
    origin,
  );
  return cards.flatMap((card) => {
    const place = places.get(card.shopId);
    if (!place) return [];
    const item: WindowListItem = {
      kind: 'window',
      windowId: card.windowId,
      shopId: card.shopId,
      shopName: card.shopName,
      category: categoryLabel(card.category),
      firstMenuName: card.firstMenuName,
      menuCount: card.menuCount,
      designerNames: card.designerNames,
      startAt: card.startAt,
      endAt: card.endAt,
      maxDiscountRate: card.maxDiscountRate,
      minSalePrice: card.minSalePrice,
      imageUrl: card.imageUrl,
      distanceMeters: place.distanceMeters,
    };
    return [{ item, card }];
  });
}

type FavoriteQuery = { customerId: string; now: Date };

/** 팔로우한 샵의 지금 예약할 수 있는 매물(#215 2장, C-209). 목록·지도와 같은 조건(승인 샵·게시중·신규 고객 전용)이다 */
function favoriteSlotQuery({ customerId, now }: FavoriteQuery): VisibleSlotQuery {
  return { favoritesOf: customerId, filters: EMPTY_FILTERS, customerId, now };
}

/**
 * 지금 예약할 수 있는 매물이 있는 팔로우한 샵 전부와 매물 수. 가장 빠른 매물 순이고 시간대(#308)는 1개로 센다.
 * 관심 화면 [샵 보기]의 순서와 홈 상자의 수에 쓴다. 자르지 않는다(#1012 손-4)
 */
export async function selectFavoriteShops(
  db: DbReader,
  query: FavoriteQuery,
): Promise<FavoriteShop[]> {
  const visible = favoriteSlotQuery(query);
  const [rows, windows] = await Promise.all([
    db
      .select({
        shopId: slots.shopId,
        itemCount: count(),
        firstStartAt: sql<Date>`min(${slots.startAt})`.mapWith(slots.startAt),
      })
      .from(slots)
      .innerJoin(shops, eq(shops.id, slots.shopId))
      .where(visibleSlotConditions(visible))
      .groupBy(slots.shopId),
    visibleWindows(db, visible),
  ]);
  return orderFavoriteShops(rows, windows);
}

/**
 * 팔로우한 샵 가운데 shopIds의 지금 예약할 수 있는 매물 전부. 시작이 가까운 순이고, 시간대는 가장 빠른 시작으로 섞는다.
 * origin(내 위치·고른 동네)이 있으면 거리를 같이 준다. 팔로우하지 않은 샵이 섞여 있으면 그 샵은 빠진다
 */
export async function selectFavoriteSlots(
  db: DbReader,
  query: FavoriteQuery & { origin: LatLng | null; shopIds: readonly string[] },
): Promise<ListItem[]> {
  if (query.shopIds.length === 0) return [];
  const visible = favoriteSlotQuery(query);
  const [rows, windows] = await Promise.all([
    db
      .select(
        listColumns(query.origin ? distanceFrom(query.origin) : sql<null>`null::float8`, query),
      )
      .from(slots)
      .innerJoin(shops, eq(shops.id, slots.shopId))
      .where(and(visibleSlotConditions(visible), inArray(slots.shopId, [...query.shopIds]))),
    visibleWindows(db, visible),
  ]);
  const cards = windows.filter((window) => query.shopIds.includes(window.shopId));
  const windowItems = await toWindowItems(db, cards, query.origin);
  const entries: Keyed<ListItem>[] = [
    ...rows.map((row) => ({ key: slotSortKey('imminent', row), item: toListItem(row, query) })),
    ...windowItems.map(({ item, card }) => ({ key: windowSortKey('imminent', item, card), item })),
  ];
  return entries.sort((a, b) => compareKeys('imminent', a.key, b.key)).map((entry) => entry.item);
}
