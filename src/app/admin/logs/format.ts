// 운영자 기록 화면 표시 모양 (#372 5장, 점검 8-2). 화면 코드에서만 쓰는 이름 바꾸기·주소 만들기라 이 폴더에 둔다.

import { z } from 'zod';

import { formatKst } from '@/lib/time';

import { toDateRange } from '../list-filter';
import { pageValue, toListHref } from '../list-href';
import { type SortRule, sortValue, toListSort } from '../list-sort';
import { toPageNumber } from '../lookup';
import { slotDetailHref, windowDetailHref } from '../reservations/format';
import { PRICE_RAISES_PATH } from '../shops/price-raises/format';
import { ownerDetailHref } from '../users/format';

/** 탭: 처리 기록(admin_actions) / 열람 기록(admin_access_logs). 주소 ?tab= 값 */
export const LOG_TABS = ['actions', 'access'] as const;
export type LogTab = (typeof LOG_TABS)[number];

export const LOG_TAB_LABELS: Record<LogTab, string> = {
  actions: '처리 기록',
  access: '열람 기록',
};

/** 눌러서 정렬하는 표 제목(#1075). 처음에는 최근 기록부터 */
export type LogSortColumn = 'time';
export const LOG_SORT: SortRule<LogSortColumn> = {
  columns: { time: 'desc' },
  initial: { column: 'time', direction: 'desc' },
};

/** 처리한 사람 칸에 보일 이름(A-115). 처리한 운영자가 없는 기록(AI 자동 승인)은 'AI 자동', 이름이 없으면 기본 이름 */
export const AUTO_ACTOR_NAME = 'AI 자동';

export function actorName(
  row: { adminId: string | null; adminName: string | null },
  fallback: string,
): string {
  if (row.adminId === null) return AUTO_ACTOR_NAME;
  return row.adminName ?? fallback;
}

/** 처리 기록의 한 일(admin_actions.action). 모르는 값은 그대로 보여준다 */
export const ACTION_LABELS: Record<string, string> = {
  'shop.approve': '입점 승인',
  // AI 입점 심사의 자동 승인(A-115). 처리한 운영자가 비어 있다
  'shop.auto_approve': 'AI 자동 승인',
  'shop.reject': '입점 반려',
  'shop.business_update': '사업자 정보 수정',
  // 원장님 상세의 [등급 바꾸기](A-118). 무엇에서 무엇으로 바꿨는지는 메모에 있다
  'shop.fee_grade': '수수료 등급 바꿈',
  // 반려하면서 등록증 파일도 지움(주민등록번호 뒷자리가 보이는 등록증, #723)
  'shop.business_doc_delete': '등록증 파일 지움',
  'dispute.register': '이의제기 등록(카카오톡 채널)',
  'dispute.resolve': '이의제기 결론',
  // 시작한 뒤에 확인된 원장님 사정 취소(A-104). 메모는 결론 메모다
  'dispute.owner_fault_cancel': '원장님 사정 취소로 바꿈',
  'visit.override': '방문으로 바꿈(노쇼 취소)',
  'visit.record': '방문·노쇼 대신 처리',
  // 운영자 확인으로 넘어온 옵션 환불 신청에 대신 답함(S-111 ③)
  'option_refund.answer': '옵션 환불 신청 답하기(대신)',
  'reservation.owner_fault_cancel': '원장님 사정 취소(대신)',
  'refund.exception': '환불 예외',
  'reservation.void': '예약 무효',
  'settlement.payout_request': '지급 요청',
  'settlement.payout_retry': '지급 다시 요청',
  'settlement.hold': '정산 보류',
  'settlement.release': '정산 보류 풀기',
  // 손님이 문의로 요청한 이름으로 고침(#1248). 지울 수 없는 기록이라 메모에 이름을 남기지 않는다
  'customer.name_update': '고객 이름 고침',
  'shop.publish_pause': '게시 멈춤',
  'shop.publish_resume': '게시 다시 열기',
  // 활동이 줄어든 샵에 운영자가 연락한 표시(A-112). 메모는 선택이다
  'shop.contacted': '연락함',
  // 신고·분쟁 때 디자이너·매니저의 샵 연결을 끊음(S-415, MEMBER-19)
  'shop_member.disconnect': '계정 연결 끊기',
  // 정가를 올린 직후 매물을 올린 메뉴를 운영자가 확인한 표시(A-113). 메모는 선택이다
  'menu.price_raise_check': '정가 확인함',
  'slot.force_close': '운영자 마감',
  'notification.resend': '알림 다시 보내기',
  'notification.target_send': '대상 알림 보내기',
  'payment.retry': '결제 다시 시도',
  'refund.retry': '환불 다시 시도',
  'refund.review_check': '환불 금액 확인함',
  'report.action': '신고 조치함',
  'report.dismiss': '신고 문제 없음',
  'notice.create': '공지 쓰기',
  'notice.end': '공지 띠 내리기',
  'inquiry.answer': '문의 답변',
  'ad.create': '광고 등록',
  'ad.update': '광고 고치기',
  'ad.enable': '광고 켜기',
  'ad.disable': '광고 끄기',
  // 서비스 점검(A-117). 메모는 점검 종류와 시각이다
  'maintenance.schedule': '점검 예약',
  'maintenance.start': '점검 지금 시작',
  'maintenance.end': '점검 지금 끝내기',
  'maintenance.cancel': '점검 예약 취소',
  'maintenance.change_end': '점검 끝 시각 바꾸기',
};

/** 열람 기록의 한 일(admin_access_logs.action) */
export const ACCESS_ACTION_LABELS: Record<string, string> = {
  view: '상세 보기',
  search: '목록·검색',
  contact_reveal: '연락처 보기',
};

/** 대상 종류(target_type). 모르는 값은 그대로 보여준다 */
export const TARGET_TYPE_LABELS: Record<string, string> = {
  shop: '샵',
  reservation: '예약',
  dispute: '이의제기',
  customer: '고객',
  owner: '원장님',
  shop_member: '연결된 계정',
  settlement: '정산',
  slot: '매물',
  slot_window: '시간대 매물',
  menu: '메뉴',
  notification: '알림',
  target_notification: '대상 알림',
  order: '주문',
  refund: '환불',
  notice: '공지',
  inquiry: '문의',
  ad: '광고',
  maintenance: '서비스 점검',
  list: '목록',
};

/** 이름표. 모르는 값이면 값 그대로 */
export function labelOf(labels: Record<string, string>, value: string): string {
  return Object.hasOwn(labels, value) ? labels[value] : value;
}

/** 대상 이름을 고르는 데 쓰는 값. 대상 종류에 맞는 것만 채워진다 */
export type TargetNames = {
  shopName: string | null;
  reservationCode: string | null;
  disputeReservationCode: string | null;
  customerName: string | null;
  ownerName: string | null;
  settlementShopName: string | null;
  settlementPayoutDate: string | null;
  /** 매물(slot)·시간대 매물(slot_window) 대상(#373 ④ 운영자 마감). 처리 기록만 채운다 */
  slotShopName?: string | null;
  slotMenuName?: string | null;
  slotStartAt?: Date | null;
  windowShopName?: string | null;
  windowStartAt?: Date | null;
  /** 샵에 연결된 계정(shop_member) 대상(S-415 연결 끊기). 처리 기록만 채운다 */
  memberShopName?: string | null;
  memberName?: string | null;
  /** 메뉴(menu) 대상(A-113 정가 확인함). 처리 기록만 채운다 */
  menuShopName?: string | null;
  menuName?: string | null;
};

/** 대상 이름. 예: 샵 이름, 예약번호, 회원 이름, "샵 이름 11/19 정산". 없으면(목록·지운 대상) null */
export function targetLabel(targetType: string, names: TargetNames): string | null {
  switch (targetType) {
    case 'shop':
      return names.shopName;
    case 'reservation':
      return names.reservationCode;
    case 'dispute':
      return names.disputeReservationCode;
    case 'customer':
      return names.customerName;
    case 'owner':
      return names.ownerName;
    case 'shop_member':
      return names.memberShopName && names.memberName
        ? `${names.memberShopName} · ${names.memberName}`
        : null;
    case 'settlement':
      return names.settlementShopName && names.settlementPayoutDate
        ? `${names.settlementShopName} ${names.settlementPayoutDate} 정산`
        : null;
    case 'slot':
      return names.slotShopName && names.slotMenuName && names.slotStartAt
        ? `${names.slotShopName} ${names.slotMenuName} ${formatKst(names.slotStartAt)}`
        : null;
    case 'slot_window':
      return names.windowShopName && names.windowStartAt
        ? `${names.windowShopName} ${formatKst(names.windowStartAt)} 시간대`
        : null;
    case 'menu':
      return names.menuShopName && names.menuName
        ? `${names.menuShopName} ${names.menuName}`
        : null;
    default:
      return null;
  }
}

/** 대상의 운영자 화면 주소. 화면이 없는 종류(원장님·목록 등)는 null */
export function targetHref(
  targetType: string,
  targetId: string | null,
  /** 연결된 계정(shop_member)이 있던 샵. 계정 화면이 따로 없어서 그 샵 상세를 연다 */
  memberShopId: string | null = null,
): string | null {
  if (!targetId) return null;
  switch (targetType) {
    case 'shop':
      return `/admin/shops/${targetId}`;
    case 'shop_member':
      return memberShopId ? `/admin/shops/${memberShopId}` : null;
    case 'reservation':
      return `/admin/reservations/${targetId}`;
    case 'dispute':
      return `/admin/disputes/${targetId}`;
    case 'customer':
      return `/admin/users/customers/${targetId}`;
    case 'owner':
      return ownerDetailHref(targetId);
    case 'notification':
      return `/admin/notifications/${targetId}`;
    case 'target_notification':
      return '/admin/notify';
    case 'settlement':
      return `/admin/settlements/${targetId}`;
    case 'slot':
      return slotDetailHref(targetId);
    case 'slot_window':
      return windowDetailHref(targetId);
    case 'menu':
      return PRICE_RAISES_PATH;
    case 'notice':
      return '/admin/notices';
    case 'inquiry':
      return `/admin/inquiries/${targetId}`;
    case 'ad':
      return '/admin/ads';
    case 'maintenance':
      return '/admin/maintenance';
    default:
      return null;
  }
}

export type LogParams = {
  tab: LogTab;
  /** 정렬(주소 값, 예: time_asc) */
  sort: string;
  /** 운영자(profiles.id). 없으면 모두 */
  admin: string | null;
  /** 한 일(action). 없으면 모두 */
  kind: string | null;
  /** 대상 종류(target_type). 없으면 모두 */
  target: string | null;
  /** 기간(한국 날짜, 둘 다 포함). 없으면 거르지 않는다 */
  from: string | null;
  to: string | null;
  /** 쪽(1부터, 한 쪽 20줄) */
  page: number;
};

const uuidSchema = z.uuid();
/** 한 일·대상 종류 값 모양(소문자·점·밑줄). 이상한 값은 거르지 않는다 */
const codeSchema = z.string().regex(/^[a-z_.]{1,40}$/);

const parseOr = <T>(schema: z.ZodType<T>, value: string | undefined): T | null => {
  const parsed = schema.safeParse(value);
  return parsed.success ? parsed.data : null;
};

/** 주소 값 읽기. 모르는 탭은 처리 기록, 모르는 정렬은 최근 순, 모양이 틀린 값은 거르지 않고, 틀린 쪽은 1쪽 */
export function toLogParams(input: {
  tab?: string;
  sort?: string;
  admin?: string;
  kind?: string;
  target?: string;
  from?: string;
  to?: string;
  page?: string;
}): LogParams {
  return {
    tab: LOG_TABS.find((tab) => tab === input.tab) ?? 'actions',
    sort: sortValue(toListSort(input.sort, LOG_SORT)),
    admin: parseOr(uuidSchema, input.admin),
    kind: parseOr(codeSchema, input.kind),
    target: parseOr(codeSchema, input.target),
    ...toDateRange(input.from, input.to),
    page: toPageNumber(input.page),
  };
}

/** 기록 화면 주소. 기본값(처리 기록, 최근 순, 1쪽)과 빈 값은 주소에 넣지 않는다 */
export function logsHref(params: Partial<LogParams> & { tab: LogTab }): string {
  return toListHref('/admin/logs', {
    tab: params.tab === 'actions' ? null : params.tab,
    sort: params.sort === sortValue(LOG_SORT.initial) ? null : params.sort,
    admin: params.admin,
    kind: params.kind,
    target: params.target,
    from: params.from,
    to: params.to,
    page: pageValue(params.page),
  });
}

/** 거르기 줄에서 고른 조건이 있는지 */
export function hasLogFilter({ admin, kind, target, from, to }: LogParams): boolean {
  return Boolean(admin || kind || target || from || to);
}

/** 거르기 줄의 조건만 지운 주소. 탭과 정렬은 그대로 둔다 */
export function clearedLogsHref({ tab, sort }: LogParams): string {
  return logsHref({ tab, sort });
}
