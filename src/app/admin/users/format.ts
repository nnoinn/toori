// 회원 조회 화면 표시 모양 (A-102, W18).

import { SHOP_STATUSES, type ShopStatus } from '@/db/schema/shops';

import { toDateRange, toRegionCode } from '../list-filter';
import { type SortRule, sortValue, toListSort } from '../list-sort';
import { toPageNumber, toSearchQuery } from '../lookup';

/** 목록 탭. 주소 ?tab= 값 */
export const USER_TABS = ['customers', 'owners'] as const;
export type UserTab = (typeof USER_TABS)[number];

export function toUserTab(value: string | undefined): UserTab {
  return USER_TABS.find((tab) => tab === value) ?? 'customers';
}

/** 고객 목록에서 눌러서 정렬하는 표 제목(#1075). 처음에는 최근에 가입한 것부터다 */
export const CUSTOMER_SORT = {
  columns: { name: 'asc', joined: 'desc', reservations: 'desc', cancels: 'desc', noShows: 'desc' },
  initial: { column: 'joined', direction: 'desc' },
} satisfies SortRule<'name' | 'joined' | 'reservations' | 'cancels' | 'noShows'>;
export type CustomerSortColumn = keyof typeof CUSTOMER_SORT.columns;

/** 원장님 목록에서 눌러서 정렬하는 표 제목. 처음에는 최근에 가입한 것부터다 */
export const OWNER_SORT = {
  columns: { name: 'asc', shop: 'asc', slots: 'desc', joined: 'desc' },
  initial: { column: 'joined', direction: 'desc' },
} satisfies SortRule<'name' | 'shop' | 'slots' | 'joined'>;
export type OwnerSortColumn = keyof typeof OWNER_SORT.columns;

const USER_SORTS: Record<UserTab, SortRule> = { customers: CUSTOMER_SORT, owners: OWNER_SORT };

/** 이용 상태 거르기. 주소 ?account= 값 */
export const ACCOUNT_FILTERS = ['active', 'withdrawn'] as const;
export type AccountFilter = (typeof ACCOUNT_FILTERS)[number];

export const ACCOUNT_LABELS: Record<AccountFilter, string> = {
  active: '이용 중',
  withdrawn: '탈퇴',
};

/** 누구를 보여 줄지: 검색어와 거르기 줄(#1075). 목록과 머리 줄 '모두 고르기'가 같은 값을 쓴다. null이면 거르지 않는다 */
export type UserSearch = {
  query: string;
  /** 가입한 날(한국 날짜) */
  from: string | null;
  to: string | null;
  account: AccountFilter | null;
  /** 입점 상태. 원장님만 */
  shop: ShopStatus | null;
  /** 샵이 있는 시·군·구 코드. 원장님만(고객은 관심 동네밖에 없어서 지역으로 거르지 않는다) */
  region: string | null;
};

/** 회원 목록의 주소 값 */
export type UserListParams = UserSearch & {
  tab: UserTab;
  /** 정렬(주소 값, 예: name_asc) */
  sort: string;
  /** 주소에 적힌 쪽. 실제로 보여 준 쪽은 조회 결과에서 받는다 */
  page: number;
};

/** 검색어와 거르기 읽기. 모양이 틀린 값과 그 탭에 없는 거르기는 거르지 않는다 */
export function toUserSearch(
  tab: UserTab,
  raw: Partial<Record<'q' | 'from' | 'to' | 'account' | 'shop' | 'region', string | undefined>>,
): UserSearch {
  const owners = tab === 'owners';
  return {
    query: toSearchQuery(raw.q),
    ...toDateRange(raw.from, raw.to),
    account: ACCOUNT_FILTERS.find((value) => value === raw.account) ?? null,
    shop: (owners && SHOP_STATUSES.find((value) => value === raw.shop)) || null,
    region: owners ? toRegionCode(raw.region) : null,
  };
}

/** 주소 값 읽기. 모르는 탭과 정렬은 기본값이고, 틀린 쪽은 1쪽이다 */
export function toUserParams(
  raw: Parameters<typeof toUserSearch>[1] &
    Partial<Record<'tab' | 'sort' | 'page', string | undefined>>,
): UserListParams {
  const tab = toUserTab(raw.tab);
  return {
    tab,
    ...toUserSearch(tab, raw),
    sort: sortValue(toListSort(raw.sort, USER_SORTS[tab])),
    page: toPageNumber(raw.page),
  };
}

/** 거르기 줄에서 고른 조건이 있는지. 검색어는 따로 보여서 세지 않는다 */
export function hasUserFilter({ from, to, account, shop, region }: UserSearch): boolean {
  return Boolean(from || to || account || shop || region);
}

/** 거르기 줄의 조건만 지운 주소. 탭·검색어·정렬은 그대로 두고 1쪽부터 본다 */
export function clearedUsersHref({ tab, query, sort }: UserListParams): string {
  return usersHref({ tab, query, sort });
}

/** 검색하거나 거르기를 바꿔도 그대로 보낼 값(탭·정렬). 기본 정렬은 넣지 않는다 */
export function keptUserValues({ tab, sort }: UserListParams): Record<string, string> {
  const [, search] = usersHref({ tab, sort }).split('?');
  return Object.fromEntries(new URLSearchParams(search));
}

/** 회원 목록 주소. 검색어와 거르기, 정렬을 지킨다. 기본 정렬과 1쪽은 적지 않는다 */
export function usersHref(input: Partial<UserListParams> & { tab: UserTab }): string {
  const params = new URLSearchParams({ tab: input.tab });
  if (input.query) params.set('q', input.query);
  if (input.sort && input.sort !== sortValue(USER_SORTS[input.tab].initial)) {
    params.set('sort', input.sort);
  }
  for (const key of ['from', 'to', 'account', 'shop', 'region'] as const) {
    const value = input[key];
    if (value) params.set(key, value);
  }
  if (input.page && input.page > 1) params.set('page', String(input.page));
  return `/admin/users?${params.toString()}`;
}

/** 원장님 회원 상세 주소(owners.id). 디자이너·매니저와 샵이 없는 계정도 이 화면이다 */
export function ownerDetailHref(ownerId: string): string {
  return `/admin/users/owners/${ownerId}`;
}

/** [번호 보기] 옆 안내(#360 4번). 표처럼 버튼이 여럿이면 표 위에 한 번만 적는다 */
export const REVEAL_HINT =
  '번호 보기를 누르면 가린 연락처가 보이고 운영자 열람 기록에 남아요. 화면을 떠나면 다시 가려져요.';
