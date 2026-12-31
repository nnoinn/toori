// 운영자 문의 화면(A-116)의 탭·주소·보낸 사람 이름표. 화면과 테스트가 같이 쓴다.

import type { InquiryCategory } from '@/db/schema/feedback';
import type { ShopActorRole } from '@/db/schema/members';
import { INQUIRY_CATEGORY_LABELS } from '@/server/inquiries/rules';

import { toDateRange } from '../list-filter';
import { pageValue, toListHref, valuesInHref } from '../list-href';
import { type SortRule, sortValue, toListSort } from '../list-sort';
import { toPageNumber, toSearchQuery } from '../lookup';
import { labelShopActorRole } from '../shops/shop-action-format';
import { ownerDetailHref } from '../users/format';

export const INQUIRIES_PATH = '/admin/inquiries';

/** 탭: 답변을 기다리는 문의(오래된 것부터) / 모든 문의(최근 것부터) */
export const INQUIRY_TABS = ['open', 'all'] as const;
export type InquiryTab = (typeof INQUIRY_TABS)[number];

export const INQUIRY_TAB_LABELS: Record<InquiryTab, string> = { open: '답변 대기', all: '모두' };

/** 눌러서 정렬하는 표 제목(#1075). 답변 대기는 오래된 것부터(받은 순서대로 답한다), 모두는 최근 것부터 */
export type InquirySortColumn = 'received';
export function inquirySortRule(tab: InquiryTab): SortRule<InquirySortColumn> {
  const received = tab === 'open' ? 'asc' : 'desc';
  return { columns: { received }, initial: { column: 'received', direction: received } };
}

/** 보낸 사람으로 거르기. 원장님 쪽은 원장님·매니저·디자이너와 샵이 없는 계정을 모두 넣는다 */
export type InquirySenderKind = 'customer' | 'owner';
export const INQUIRY_SENDER_LABELS: Record<InquirySenderKind, string> = {
  customer: '고객',
  owner: '원장님·매니저·디자이너',
};

/** 문의 목록의 주소 값 */
export type InquiryListParams = {
  tab: InquiryTab;
  /** 정렬(주소 값, 예: received_desc) */
  sort: string;
  query: string;
  /** 받은 날 */
  from: string | null;
  to: string | null;
  category: InquiryCategory | null;
  sender: InquirySenderKind | null;
  page: number;
};

/** 주소 값 읽기. 모르는 탭과 정렬은 기본값이고, 모르는 유형·보낸 사람과 틀린 날짜는 거르지 않으며, 틀린 쪽은 1쪽이다 */
export function toInquiryParams(
  raw: Partial<Record<string, string | undefined>>,
): InquiryListParams {
  const tab = raw.tab === 'all' ? 'all' : 'open';
  return {
    tab,
    sort: sortValue(toListSort(raw.sort, inquirySortRule(tab))),
    query: toSearchQuery(raw.q),
    ...toDateRange(raw.from, raw.to),
    category: Object.hasOwn(INQUIRY_CATEGORY_LABELS, raw.category ?? '')
      ? (raw.category as InquiryCategory)
      : null,
    sender: Object.hasOwn(INQUIRY_SENDER_LABELS, raw.sender ?? '')
      ? (raw.sender as InquirySenderKind)
      : null,
    page: toPageNumber(raw.page),
  };
}

/** 목록 주소. 기본값(답변 대기, 그 탭의 처음 정렬, 1쪽)과 빈 값은 주소에 넣지 않는다 */
export function inquiriesHref(input: Partial<InquiryListParams> = {}): string {
  const tab = input.tab ?? 'open';
  return toListHref(INQUIRIES_PATH, {
    tab: tab === 'open' ? null : tab,
    q: input.query,
    sort: input.sort === sortValue(inquirySortRule(tab).initial) ? null : input.sort,
    from: input.from,
    to: input.to,
    category: input.category,
    sender: input.sender,
    page: pageValue(input.page),
  });
}

/**
 * 다른 탭의 주소. 검색어와 거르기는 남고 그 탭의 처음 정렬로 본다.
 * 정렬할 열이 하나뿐이고 두 탭의 처음 순서가 반대라서, 거꾸로 고른 정렬은 옮겨 간 탭의 처음 정렬과 같다
 */
export function inquiryTabHref(params: InquiryListParams, tab: InquiryTab): string {
  return inquiriesHref({ ...params, tab, sort: undefined, page: 1 });
}

/** 거르기 줄에서 고른 조건이 있는지. 탭과 검색어는 따로 보여서 세지 않는다 */
export function hasInquiryFilter({ from, to, category, sender }: InquiryListParams): boolean {
  return Boolean(from || to || category || sender);
}

/** 거르기 줄의 조건만 지운 주소. 탭·검색어·정렬은 그대로 둔다 */
export function clearedInquiriesHref({ tab, sort, query }: InquiryListParams): string {
  return inquiriesHref({ tab, sort, query });
}

/** 검색하거나 거르기를 바꿔도 그대로 보낼 값(탭·정렬). 기본값은 넣지 않는다 */
export function keptInquiryValues({ tab, sort }: InquiryListParams): Record<string, string> {
  return valuesInHref(inquiriesHref({ tab, sort }));
}

/** 한 주에 받은 문의 수(유형마다) */
export type InquiryCounts = readonly { category: InquiryCategory; count: number }[];

/** 한 주의 유형별 문의 수 한 줄(#703). 많은 유형부터, 같으면 유형 목록 순서. 예: "3건 (예약·결제·환불 2, 오류 신고 1)" */
export function weeklyCountText(counts: InquiryCounts): string {
  const order = Object.keys(INQUIRY_CATEGORY_LABELS);
  const received = counts
    .filter((item) => item.count > 0)
    .toSorted((a, b) => b.count - a.count || order.indexOf(a.category) - order.indexOf(b.category));
  if (received.length === 0) return '0건';
  const total = received.reduce((sum, item) => sum + item.count, 0);
  const items = received.map(
    (item) => `${INQUIRY_CATEGORY_LABELS[item.category]} ${item.count.toLocaleString('ko-KR')}`,
  );
  return `${total.toLocaleString('ko-KR')}건 (${items.join(', ')})`;
}

export function inquiryHref(inquiryId: string): string {
  return `${INQUIRIES_PATH}/${inquiryId}`;
}

/** 보낸 계정. 원장님 쪽 계정(원장님·매니저·디자이너)은 지금 연결된 샵과 그 샵에서의 역할. 연결된 샵이 없으면 shop이 null */
export type InquirySenderRef =
  | { kind: 'customer'; customerId: string; name: string | null }
  | {
      kind: 'owner';
      ownerId: string;
      name: string | null;
      shop: { name: string; role: ShopActorRole } | null;
    };

/** 보낸 계정의 종류: 고객, 원장님·매니저·디자이너(지금 역할), 샵 없는 계정(연결이 끝났거나 아직 없음) */
export function senderKindLabel(sender: InquirySenderRef): string {
  if (sender.kind === 'customer') return '고객';
  return sender.shop ? labelShopActorRole(sender.shop.role) : '샵 없는 계정';
}

/** 보낸 사람 이름. 샵에 연결된 계정은 샵 이름, 아니면 사람 이름. 탈퇴 뒤 30일이 지나 이름을 지운 계정은 '(이름 없음)' */
export function senderLabel(sender: InquirySenderRef): string {
  const name = sender.kind === 'owner' && sender.shop ? sender.shop.name : sender.name;
  return name?.trim() ? name : '(이름 없음)';
}

/** 붙은 사진 가운데 열지 못한 사진이 있으면 그 안내, 모두 열리면 null. 못 연 사진이 말없이 빠지지 않게 한다 */
export function missingPhotoText(attached: number, opened: number): string | null {
  if (opened >= attached) return null;
  if (opened === 0) return '사진을 불러오지 못했어요';
  return `사진 ${attached}장 중 ${attached - opened}장을 불러오지 못했어요`;
}

/** 보낸 계정의 운영자 화면 */
export function senderHref(sender: InquirySenderRef): string {
  return sender.kind === 'customer'
    ? `/admin/users/customers/${sender.customerId}`
    : ownerDetailHref(sender.ownerId);
}
