// 회원 조회 화면 표시 모양 (A-102, W18).

/** 목록 탭. 주소 ?tab= 값 */
export const USER_TABS = ['customers', 'owners'] as const;
export type UserTab = (typeof USER_TABS)[number];

export function toUserTab(value: string | undefined): UserTab {
  return USER_TABS.find((tab) => tab === value) ?? 'customers';
}

/** 회원 목록 정렬. 주소 ?sort= 값(#360 1번). 기본은 최근 가입부터 */
export const USER_SORTS = ['latest', 'oldest', 'name'] as const;
export type UserSort = (typeof USER_SORTS)[number];

export const USER_SORT_LABELS: Record<UserSort, string> = {
  latest: '최신 가입 순',
  oldest: '오래된 가입 순',
  name: '가나다 순',
};

export function toUserSort(value: string | undefined): UserSort {
  return USER_SORTS.find((sort) => sort === value) ?? 'latest';
}

/** 회원 목록 주소. 검색어와 정렬(기본 정렬은 빼고)을 지킨다. 1쪽은 적지 않는다 */
export function usersHref(input: {
  tab: UserTab;
  query?: string;
  sort?: UserSort;
  page?: number;
}): string {
  const params = new URLSearchParams({ tab: input.tab });
  if (input.query) params.set('q', input.query);
  if (input.sort && input.sort !== 'latest') params.set('sort', input.sort);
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
