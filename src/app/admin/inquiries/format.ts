// 운영자 문의 화면(A-116)의 탭·주소·보낸 사람 이름표. 화면과 테스트가 같이 쓴다.

import type { ShopActorRole } from '@/db/schema/members';

import { labelShopActorRole } from '../shops/shop-action-format';
import { ownerDetailHref } from '../users/format';

export const INQUIRIES_PATH = '/admin/inquiries';

/** 탭: 답변을 기다리는 문의(오래된 것부터) / 모든 문의(최근 것부터) */
export const INQUIRY_TABS = ['open', 'all'] as const;
export type InquiryTab = (typeof INQUIRY_TABS)[number];

export const INQUIRY_TAB_LABELS: Record<InquiryTab, string> = { open: '답변 대기', all: '모두' };

export function toInquiryTab(value: string | undefined): InquiryTab {
  return value === 'all' ? 'all' : 'open';
}

/** 목록 주소. 기본값(답변 대기, 검색어 없음, 1쪽)은 빼요 */
export function inquiriesHref(
  input: { tab?: InquiryTab; query?: string; page?: number } = {},
): string {
  const params = new URLSearchParams();
  if (input.tab && input.tab !== 'open') params.set('tab', input.tab);
  if (input.query) params.set('q', input.query);
  if (input.page && input.page > 1) params.set('page', String(input.page));
  const query = params.toString();
  return query ? `${INQUIRIES_PATH}?${query}` : INQUIRIES_PATH;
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

/** 보낸 계정의 운영자 화면 */
export function senderHref(sender: InquirySenderRef): string {
  return sender.kind === 'customer'
    ? `/admin/users/customers/${sender.customerId}`
    : ownerDetailHref(sender.ownerId);
}
