// 내 예약에 고른 추가 요금 옵션 보이기(S-111 ②, #662). 목록 카드와 예약 상세가 같이 쓴다.
// 고른 옵션은 주문에 복사된 줄(orders.extra_options, 고른 순간의 이름·금액, 원장님이 적은 순서)이고,
// 원장님이 방문 처리 때 하지 않았다고 뺀 옵션은 그 id 목록(reservations.skipped_option_ids)이다(#659 강규민 제안)

import type { ExtraOption } from '@/db/schema/shops';

/** 예약 상세 결제 내역에서 뺀 옵션 옆에 붙는 말(12/6 시안 확인). 금액은 줄을 긋는다 */
export const OPTION_SKIPPED_NOTE = '하지 않음 · 돌려받음';

/** 목록 카드의 서비스 이름 아래 한 줄. 고른 옵션이 없으면 null(줄을 그리지 않는다) */
export function optionSummaryText(options: readonly ExtraOption[]): string | null {
  if (options.length === 0) return null;
  return `옵션 ${options.map((option) => option.name).join(', ')}`;
}

export type ReservationOptionLine = ExtraOption & {
  /** 방문 처리 때 원장님이 하지 않았다고 뺀 옵션 */
  skipped: boolean;
};

/** 예약 상세 결제 내역의 고른 옵션 줄. 고른 순서 그대로이고, 뺀 옵션은 skipped다 */
export function reservationOptionLines(
  options: readonly ExtraOption[],
  skippedIds: readonly string[],
): ReservationOptionLine[] {
  const skipped = new Set(skippedIds);
  return options.map((option) => ({ ...option, skipped: skipped.has(option.id) }));
}
