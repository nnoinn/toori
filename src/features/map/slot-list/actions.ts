'use server';

// 홈 지도·목록이 지도를 움직일 때마다 부르는 서버 함수 (J4, #19 D4·D8)와, 지도 없는 매물 목록(#215)의 서버 함수.
// 화면이 넘기는 값(영역·주소창 값·커서)은 믿지 않고 여기서 다시 확인한다.
// 고객 계정과 거리 기준점(내 위치·고른 동네)은 화면에서 받지 않고 서버가 쿠키로 정한다.

import { z } from 'zod';

import { getDb } from '@/db';
import { getRequestNow } from '@/lib/request-time';
import { fail, ok, type Result } from '@/lib/result';
import { getCurrentAccount } from '@/server/auth';

import { parseFilters } from '../filters';
import { resolveListArea } from '../list-area';
import { type CustomerLocation, getCustomerLocation, latLngSchema, locationKey } from '../location';
import { shopSurroundings } from '../map-place';
import { REGION_PARAM, withLinkedRegion } from '../region-link';
import { parseSearchKeyword, SEARCH_PARAM } from '../search';
import type { MapBounds, MapMarks } from '../types';
import { decodeCursor } from './cursor';
import {
  countListItems,
  type HomeSlotQuery,
  selectMapMarks,
  selectSimilarItems,
  selectSlotPage,
} from './queries';
import { parseSort } from './sort';
import type { ListItem, SlotListPage } from './types';

const LOAD_FAILED = '매물을 불러오지 못했어요. 잠시 후 다시 시도해 주세요';

/**
 * 주소창 ? 뒤 값(필터·정렬·검색어). 주소가 길어도 매물은 보여야 하므로(한글은 한 글자가 아홉 글자이고, 광고로 들어오면
 * 긴 꼬리표가 붙는다) 상한은 배포 서버가 여는 가장 긴 주소(14KB)보다 크게 둔다. 값은 화면과 같은 함수로 다듬어 읽는다
 */
const searchStringSchema = z.string().max(16_000);

const boundsSchema = z
  .object({ sw: latLngSchema, ne: latLngSchema })
  .refine(({ sw, ne }) => sw.lat <= ne.lat && sw.lng <= ne.lng);

const areaInputSchema = z.object({
  bounds: boundsSchema,
  search: searchStringSchema,
});

const mapInputSchema = areaInputSchema.extend({
  /** 확대 정도(카카오 레벨). 핀을 줄지 시·군·구마다 센 수를 줄지 정한다 */
  level: z.number(),
});

const pageInputSchema = areaInputSchema.extend({
  cursor: z.string().max(512).nullable(),
  /** 핀으로 고른 샵과 그 자리. 이 샵의 매물만 준다 */
  shop: latLngSchema.extend({ shopId: z.uuid() }).nullable(),
});

type SearchValue = string | string[] | undefined;

/** 주소창 값 → parseFilters·parseSort가 읽는 모양(같은 이름이 여러 번이면 배열) */
function searchToParams(search: string): Record<string, SearchValue> {
  const params: Record<string, SearchValue> = {};
  for (const [key, value] of new URLSearchParams(search)) {
    const prev = params[key];
    params[key] = prev === undefined ? value : [...(Array.isArray(prev) ? prev : [prev]), value];
  }
  return params;
}

/** 고객 모드로 로그인한 고객 계정만. 원장님 모드로 둘러보면 null(#49 3장) */
async function currentCustomerId(): Promise<string | null> {
  const account = await getCurrentAccount();
  return account?.mode === 'customer' ? account.customerId : null;
}

async function baseQuery(bounds: MapBounds, search: string): Promise<HomeSlotQuery> {
  return {
    bounds,
    filters: parseFilters(searchToParams(search)),
    customerId: await currentCustomerId(),
    now: await getRequestNow(),
  };
}

/** 지도에 찍을 것: 가까이서는 샵마다 핀, 멀리서나 샵이 너무 많으면 시·군·구마다 매물 수 */
export async function loadHomeMap(input: unknown): Promise<Result<MapMarks>> {
  const parsed = mapInputSchema.safeParse(input);
  if (!parsed.success) return fail('INVALID_INPUT', LOAD_FAILED);
  const { bounds, level, search } = parsed.data;
  try {
    return ok(await selectMapMarks(getDb(), { ...(await baseQuery(bounds, search)), level }));
  } catch (error) {
    console.error('[loadHomeMap]', error);
    return fail('LOAD_FAILED', LOAD_FAILED);
  }
}

/** 목록 한 쪽(20개). serverNow는 카드 남은 시간 기준 */
export async function loadHomeSlots(
  input: unknown,
): Promise<Result<SlotListPage & { serverNow: string }>> {
  const parsed = pageInputSchema.safeParse(input);
  if (!parsed.success) return fail('INVALID_INPUT', LOAD_FAILED);
  const { bounds, search, cursor, shop } = parsed.data;
  try {
    const params = searchToParams(search);
    // 고른 샵의 매물은 그 자리에서 찾는다. 목록이 올라와 지도가 줄어 그 핀이 보이는 영역 밖으로 나가도 찾는다
    const area = shop ? shopSurroundings(shop) : bounds;
    const [query, saved] = await Promise.all([baseQuery(area, search), getCustomerLocation()]);
    // 가까운 순 기준점: 동네 링크(?region=)로 보는 중이면 그 동네 가운데(지도 화면과 같은 규칙), 아니면 고른 동네·내 위치
    const location = withLinkedRegion(saved, params[REGION_PARAM]);
    const sort = parseSort(params.sort);
    // 위치 쿠키도 링크도 없으면(쿠키를 지운 직후 등) 지도 가운데를 기준점으로 쓴다
    const origin = location?.point ?? {
      lat: (bounds.sw.lat + bounds.ne.lat) / 2,
      lng: (bounds.sw.lng + bounds.ne.lng) / 2,
    };
    const page = await selectSlotPage(getDb(), {
      ...query,
      origin,
      sort,
      cursor: decodeCursor(cursor, sort),
      shopId: shop?.shopId ?? null,
    });
    return ok({ ...page, serverNow: query.now.toISOString() });
  } catch (error) {
    console.error('[loadHomeSlots]', error);
    return fail('LOAD_FAILED', LOAD_FAILED);
  }
}

const regionInputSchema = z.object({
  search: searchStringSchema,
  cursor: z.string().max(512).nullable(),
  /** 화면에 적힌 동네·내 위치(locationKey). 범위를 정하는 데 쓰지 않고, 서버가 아는 위치와 같은지만 본다 */
  location: z.string().max(100),
});

/**
 * 화면에 적힌 동네와 서버가 아는 동네가 다를 때. 떠난 화면은 남아 있다가 돌아오면 매물만 다시 부르는데, 그사이 다른 탭에서 동네를
 * 바꾸거나 내 위치를 기억하는 하루가 지나면 제목은 앞 동네인데 매물은 새 동네 것이 된다. 화면은 이 답을 받으면 통째로 새로 읽는다
 */
const LOCATION_CHANGED = '동네가 바뀌어서 매물을 다시 불러올게요';

/** 매물 목록의 동네를 정하지 못했을 때(위치 쿠키 없음, 내 위치의 시·군·구를 찾지 못함). 화면은 동네를 고르게 한다 */
const NO_LIST_AREA = '동네를 정하지 못했어요. 동네를 골라 주세요';

/** 지도 없는 매물 목록의 위치. 동네 링크(?region=)로 보는 중이면 그 동네, 아니면 고른 동네·내 위치(목록 화면과 같은 규칙) */
async function listLocation(params: Record<string, SearchValue>) {
  return withLinkedRegion(await getCustomerLocation(), params[REGION_PARAM]);
}

/** 지도 없는 매물 목록의 조회 조건과 거리 기준점. 동네를 정하지 못하면 null */
async function regionQuery(location: CustomerLocation | null, params: Record<string, SearchValue>) {
  const area = location ? await resolveListArea(location) : null;
  if (!area) return null;
  const [customerId, now] = await Promise.all([currentCustomerId(), getRequestNow()]);
  return {
    origin: area.origin,
    query: {
      sigunguCode: area.sigunguCode,
      filters: parseFilters(params),
      keyword: parseSearchKeyword(params[SEARCH_PARAM]),
      customerId,
      now,
    },
  };
}

/**
 * 지도 없는 매물 목록 한 쪽(20개, #215). 범위는 화면에서 받지 않고 서버가 위치 쿠키로 정한다:
 * 고른 동네면 그 시·군·구, 내 위치면 내 위치가 속한 시·군·구(11/3 결정). 첫 쪽에는 범위 안 매물 수도 준다.
 * 화면에 적힌 동네(location)와 다르면 매물을 주지 않는다(LOCATION_CHANGED).
 * 검색(C-210)은 이 목록에서만 한다. 주소창 ?q= 를 다듬어(search.ts) 같은 범위·필터 안에서 거른다.
 * 딱 맞는 결과의 마지막 쪽에는 그 아래에 보여 줄 비슷한 결과(similar)를 같이 준다. 그 밖에는 빈 목록이다
 */
export async function loadRegionSlots(
  input: unknown,
): Promise<
  Result<SlotListPage & { serverNow: string; total: number | null; similar: ListItem[] }>
> {
  const parsed = regionInputSchema.safeParse(input);
  if (!parsed.success) return fail('INVALID_INPUT', LOAD_FAILED);
  const { search, cursor } = parsed.data;
  const params = searchToParams(search);
  try {
    const location = await listLocation(params);
    if (!location || locationKey(location) !== parsed.data.location) {
      return fail('LOCATION_CHANGED', LOCATION_CHANGED);
    }
    const region = await regionQuery(location, params);
    if (!region) return fail('NO_LIST_AREA', NO_LIST_AREA);
    const { origin, query } = region;
    const sort = parseSort(params.sort);
    const db = getDb();
    const [page, total] = await Promise.all([
      selectSlotPage(db, {
        ...query,
        origin,
        sort,
        cursor: decodeCursor(cursor, sort),
        shopId: null,
      }),
      cursor ? null : countListItems(db, query),
    ]);
    const { keyword } = query;
    // 비슷한 결과는 덧붙여 보여 주는 것이라, 찾다 실패해도 딱 맞는 결과는 그대로 준다
    const similar =
      keyword && !page.nextCursor
        ? await selectSimilarItems(db, {
            ...query,
            keyword,
            origin,
            sort,
            exactEmpty: !cursor && page.items.length === 0,
          }).catch((error: unknown) => {
            console.error('[loadRegionSlots] 비슷한 결과', error);
            return [];
          })
        : [];
    return ok({ ...page, serverNow: query.now.toISOString(), total, similar });
  } catch (error) {
    console.error('[loadRegionSlots]', error);
    return fail('LOAD_FAILED', LOAD_FAILED);
  }
}

const countInputSchema = z.object({
  /** 지도에 보이는 영역. 지도 없는 매물 목록이면 null */
  bounds: boundsSchema.nullable(),
  /** 필터를 적용하면 될 주소창 ? 뒤 값 */
  search: searchStringSchema,
});

/**
 * 필터 창의 [매물 N개 보기] 숫자(C-206, 12/19 회의). 고른 필터를 적용하기 전에, 적용하면 보일 매물 수를 센다.
 * 지도는 보이는 영역(loadHomeMap), 목록은 동네와 검색어(loadRegionSlots)로 그 화면과 같은 조건을 쓴다
 */
export async function countFilteredSlots(input: unknown): Promise<Result<{ count: number }>> {
  const parsed = countInputSchema.safeParse(input);
  if (!parsed.success) return fail('INVALID_INPUT', LOAD_FAILED);
  const { bounds, search } = parsed.data;
  try {
    const params = searchToParams(search);
    const query = bounds
      ? await baseQuery(bounds, search)
      : (await regionQuery(await listLocation(params), params))?.query;
    if (!query) return fail('NO_LIST_AREA', NO_LIST_AREA);
    return ok({ count: await countListItems(getDb(), query) });
  } catch (error) {
    console.error('[countFilteredSlots]', error);
    return fail('LOAD_FAILED', LOAD_FAILED);
  }
}
