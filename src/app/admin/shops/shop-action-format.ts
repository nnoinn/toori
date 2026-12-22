// 운영자 샵 상세 '샵 작업 기록'(S-415, MEMBER-19)의 표시 모양과 주소. 계산만 한다.
// 기록에는 id와 요약만 있고(src/server/shop-actions) 이름은 읽을 때 붙인다. 모르는 작업 이름·요약은 그대로 보여 주거나 비운다

import { formatReservationCode } from '@/components/ui/reservation-code';
import type { ShopActorRole } from '@/db/schema/members';
import { formatWon } from '@/lib/format';
import { firstParam, type SearchValue } from '@/lib/search-params';
import { formatEndTime, formatKst } from '@/lib/time';
import type { ShopActionName, ShopActionTarget } from '@/server/shop-actions/names';

import { labelSlotCloseReason, slotDetailHref, windowDetailHref } from '../reservations/format';
import type { CancelStatsPeriod } from './cancel-stats-period';

const ACTION_LABELS: Record<ShopActionName, string> = {
  'slot.create': '매물 올리기',
  'slot.update': '매물 수정',
  'slot.close': '매물 마감',
  'window.create': '시간대 매물 올리기',
  'window.update': '시간대 매물 할인율 수정',
  'window.close': '시간대 매물 마감',
  'shop.partial_close': '부분 마감',
  'reservation.visit': '방문·노쇼 처리',
  'reservation.option_refund': '옵션 환불 신청에 답하기',
  'reservation.reopen': '취소된 시간 다시 열기',
  'menu.create': '메뉴 더하기',
  'menu.update': '메뉴 수정',
  'menu.hide': '메뉴 숨기기',
  'menu.show': '메뉴 다시 보이기',
  'designer.create': '디자이너 더하기',
  'designer.update': '디자이너 수정',
  'designer.hide': '디자이너 숨기기',
  'designer.show': '디자이너 다시 보이기',
  'shop.update': '샵 정보 수정',
  'member.invite': '초대 링크 만들기',
  'member.invite_cancel': '초대 링크 취소',
  'member.manager': '매니저 권한 변경',
  'member.remove': '내보내기',
  'member.leave': '샵에서 나가기',
};

export function labelShopAction(action: string): string {
  return ACTION_LABELS[action as ShopActionName] ?? action;
}

const ROLE_LABELS: Record<ShopActorRole, string> = {
  owner: '원장님',
  manager: '매니저',
  designer: '디자이너',
};

/** 그 일을 할 때의 역할. 지금 역할과 다를 수 있다 */
export function labelShopActorRole(role: string): string {
  return ROLE_LABELS[role as ShopActorRole] ?? role;
}

/** 대상 종류마다 읽어 온 값. 그 종류가 아니면 모두 null이다 */
export type ShopActionTargetValues = {
  slotMenuName: string | null;
  slotStartAt: Date | null;
  windowStartAt: Date | null;
  windowEndAt: Date | null;
  reservationCode: string | null;
  menuName: string | null;
  designerName: string | null;
  inviteId: string | null;
  inviteDesignerName: string | null;
  memberName: string | null;
};

/** 대상을 알아볼 이름. 샵 전체가 대상이거나 읽을 수 없으면 null */
export function shopActionTargetText(
  targetType: string,
  values: ShopActionTargetValues,
): string | null {
  switch (targetType as ShopActionTarget) {
    case 'slot':
      return values.slotMenuName && values.slotStartAt
        ? `${values.slotMenuName} ${formatKst(values.slotStartAt)}`
        : null;
    case 'slot_window':
      return values.windowStartAt && values.windowEndAt
        ? `${formatKst(values.windowStartAt)}~${formatEndTime(values.windowStartAt, values.windowEndAt)}`
        : null;
    case 'reservation':
      return values.reservationCode && formatReservationCode(values.reservationCode);
    case 'menu':
      return values.menuName;
    case 'designer':
      return values.designerName;
    case 'shop_invite':
      if (!values.inviteId) return null;
      return values.inviteDesignerName ? `디자이너 ${values.inviteDesignerName}` : '매니저';
    case 'shop_member':
      return values.memberName;
    default:
      return null;
  }
}

/** 대상의 운영자 화면 주소. 따로 화면이 없으면 null */
export function shopActionTargetHref(targetType: string, targetId: string): string | null {
  switch (targetType as ShopActionTarget) {
    case 'slot':
      return slotDetailHref(targetId);
    case 'slot_window':
      return windowDetailHref(targetId);
    case 'reservation':
      return `/admin/reservations/${targetId}`;
    default:
      return null;
  }
}

const countOf = (value: unknown): number =>
  Array.isArray(value) ? value.length : typeof value === 'number' ? value : 0;

/** 요약(detail)을 한 줄로. 예: "방문 완료 · 뺀 옵션 1개", "사유: 다른 곳 예약". 보여 줄 것이 없으면 null */
export function shopActionDetailText(
  action: string,
  detail: Record<string, unknown>,
): string | null {
  const parts: (string | false)[] = [];
  const count = (key: string, text: string) => {
    const n = countOf(detail[key]);
    return n > 0 && `${text} ${n}개`;
  };
  switch (action as ShopActionName) {
    case 'window.create':
      parts.push(count('menuCount', '서비스'));
      break;
    case 'slot.close':
    case 'window.close':
      parts.push(
        typeof detail.reason === 'string' && `사유: ${labelSlotCloseReason(detail.reason)}`,
        count('keptSlotCount', '결제 중이라 남긴 칸'),
      );
      break;
    case 'reservation.visit':
      parts.push(
        detail.result === 'visited' && '방문 완료',
        detail.result === 'no_show' && '노쇼',
        count('skippedOptionIds', '뺀 옵션'),
        count('rejectedOptionCount', '옵션 환불 거절'),
        detail.escalated === true && '옵션 환불 신청은 운영자 확인으로 넘어감',
      );
      break;
    case 'reservation.option_refund':
      parts.push(
        countOf(detail.refundOptionIds) > 0 &&
          `환불 ${countOf(detail.refundOptionIds)}개(${formatWon(countOf(detail.refundAmount))})`,
        count('rejectedOptionCount', '거절'),
      );
      break;
    case 'member.invite':
      // 디자이너 없이 초대하면 대상이 이미 '매니저'다
      parts.push(detail.grantManager === true && detail.designerId !== null && '매니저 권한 포함');
      break;
    case 'member.manager':
      parts.push(detail.isManager === true ? '켬' : '끔');
      break;
  }
  return parts.filter(Boolean).join(' · ') || null;
}

/** 샵 상세 안에서 이 칸의 자리. 쪽을 넘겨도 이 칸이 보인다 */
export const SHOP_ACTIONS_ANCHOR = 'shop-actions';

export type ShopActionsSearch = { actionsPage?: SearchValue };

/** 주소의 쪽(1부터). 모양이 틀리면 1쪽 */
export function readShopActionsPage(params: ShopActionsSearch): number {
  const text = firstParam(params.actionsPage) ?? '';
  return /^[1-9]\d{0,5}$/.test(text) ? Number(text) : 1;
}

/** 그 쪽을 여는 주소. 취소 기록에서 고른 기간은 그대로 둔다 */
export function shopActionsHref(shopId: string, page: number, period: CancelStatsPeriod): string {
  const params = new URLSearchParams();
  if (period.from) params.set('cancelFrom', period.from);
  if (period.to) params.set('cancelTo', period.to);
  if (page > 1) params.set('actionsPage', String(page));
  const search = params.toString();
  return `/admin/shops/${shopId}${search ? `?${search}` : ''}#${SHOP_ACTIONS_ANCHOR}`;
}
