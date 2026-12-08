// 내 예약에 고른 추가 요금 옵션 보이기(S-111 ②, #662). 목록 카드와 예약 상세가 같이 쓴다.
// 고른 옵션은 주문에 복사된 줄(orders.extra_options, 고른 순간의 이름·금액, 원장님이 적은 순서)이고,
// 원장님이 방문 처리 때 하지 않았다고 뺀 옵션은 그 id 목록(reservations.skipped_option_ids)이다(#659, 0033)

import type { ExtraOption } from '@/db/schema/shops';

/** 예약 상세 결제 내역의 고른 옵션 묶음 이름과 옆의 작은 글자(12/6 시안 확인) */
export const RESERVATION_OPTIONS_TITLE = '고른 옵션';
export const RESERVATION_OPTIONS_NO_DISCOUNT = '할인 없이 정가';

/** 뺀 옵션 옆에 붙는 말. 금액은 줄을 긋는다. 하지 않은 옵션 환불이 끝났을 때만 '돌려받음'을 붙인다 */
export const OPTION_SKIPPED_NOTE = '하지 않음';
export const OPTION_SKIPPED_REFUNDED_NOTE = '하지 않음 · 돌려받음';

/** 목록 카드의 서비스 이름 아래 한 줄. 고른 옵션이 없으면 null(줄을 그리지 않는다) */
export function optionSummaryText(options: readonly ExtraOption[]): string | null {
  if (options.length === 0) return null;
  return `옵션 ${options.map((option) => option.name).join(', ')}`;
}

export type ReservationOptionLine = ExtraOption & {
  /** 방문 처리 때 원장님이 하지 않았다고 뺀 옵션이면 옆에 붙는 말. 뺀 옵션이 아니면 null */
  skippedNote: string | null;
};

/**
 * 예약 상세 결제 내역의 고른 옵션 줄. 고른 순서 그대로이고, 뺀 옵션에만 말을 붙인다.
 * refunded는 하지 않은 옵션 환불(option_skipped)이 끝났는지다. 그 환불은 아직 돌려주지 않은 결제액까지라(#659 3장)
 * 쿠폰으로 결제액이 작으면 돌려줄 돈이 없을 수 있고, 처리 중일 수도 있어서 끝난 환불이 있을 때만 '돌려받음'이라고 한다
 */
export function reservationOptionLines(
  options: readonly ExtraOption[],
  skippedIds: readonly string[],
  refunded: boolean,
): ReservationOptionLine[] {
  const skipped = new Set(skippedIds);
  const note = refunded ? OPTION_SKIPPED_REFUNDED_NOTE : OPTION_SKIPPED_NOTE;
  return options.map((option) => ({
    ...option,
    skippedNote: skipped.has(option.id) ? note : null,
  }));
}
