// 원장님 예약 상세 규칙 (O11, S-403). 서버와 화면이 같이 쓴다.
// 샵에는 예약자 이름과 휴대폰 번호만 주고 닉네임은 주지 않는다(#375, 11/13 nnoinn).
// 예약자 연락처는 방문·노쇼를 처리했거나 취소된 예약이면 뒷자리만 보여준다(#21 Q11).
// 샵에 연락처를 주는 기간이 "예약한 서비스 이용이 끝날 때까지"라서다(동의 문구 3-1).
// 방문 완료·노쇼 처리(O14, S-405)는 누른 뒤 확인 창에서 한 번 더 눌러야 하고, 처리한 뒤에는 바꿀 수 없다(#130).
// 손님이 고른 추가 요금 옵션(S-111 ②)은 서비스 카드에 보여 주고, 방문 완료 창의 '옵션' 칸은 모두 체크된 채로 열어
// 서비스하지 않은 옵션의 체크를 풀게 한다(12/11 nnoinn, #827). 체크를 푼 옵션 금액은 손님에게 돌려주고 정산에서도
// 빠진다(강규민 recordVisit). 노쇼에는 옵션을 뺄 수 없다.

import { formatReservationCode } from '@/components/ui/reservation-code';
import type { CancelActor, ReservationStatus, VisitResult } from '@/db/schema';
import type { ExtraOption } from '@/db/schema/shops';
import { formatWon } from '@/lib/format';
import { formatKst } from '@/lib/time';
import { bookingAmountOf } from '@/server/payments/amount';
import type { VisitErrorCode } from '@/server/visits/errors';
import { canRecordVisit } from '@/server/visits/rules';

export type ReservationView = 'upcoming' | 'needsVisit' | 'visited' | 'noShow' | 'cancelled';

export const RESERVATION_VIEW_LABELS: Record<ReservationView, string> = {
  upcoming: '예정',
  needsVisit: '방문 처리 필요',
  visited: '방문 완료',
  noShow: '노쇼',
  cancelled: '취소',
};

export const CANCEL_ACTOR_LABELS: Record<CancelActor, string> = {
  customer: '고객 취소',
  owner_fault: '원장님 사정으로 취소',
  system: '자동 취소',
  admin: '운영자 취소',
  agreed: '합의 후 취소',
};

export type ReservationViewInput = {
  status: ReservationStatus;
  visitResult: VisitResult | null;
  /** 매물(서비스) 시작 시각 */
  startAt: Date;
};

/** 화면에 보여줄 예약 상태. 시작이 지났는데 처리하지 않았으면 방문 처리 필요(O14 버튼과 같은 기준) */
export function reservationView(reservation: ReservationViewInput, now: Date): ReservationView {
  if (reservation.status === 'cancelled') return 'cancelled';
  if (reservation.visitResult === 'no_show') return 'noShow';
  if (reservation.visitResult === 'visited' || reservation.status === 'completed') return 'visited';
  return canRecordVisit(reservation, now) ? 'needsVisit' : 'upcoming';
}

/**
 * 예약자 칸에 보여줄 이름. 앞뒤 공백을 빼고, 비어 있으면 null(화면에는 "없음").
 * DB가 이름을 비워 둘 수 없게 막지만(0015) 공백만 들어 있을 때를 대비한다. 닉네임으로 대신하지 않는다(#375)
 */
export function bookerName(name: string): string | null {
  const trimmed = name.trim();
  return trimmed === '' ? null : trimmed;
}

/** 연락처를 다 보여줄지: 취소되지 않았고 방문·노쇼를 아직 처리하지 않은 예약만 */
export function showsFullPhone(reservation: ReservationViewInput): boolean {
  return reservation.status === 'confirmed' && reservation.visitResult === null;
}

/** 방문 완료·노쇼 버튼과 확인 창 문구(10/29 nnoinn, #130) */
/**
 * 방문 완료·노쇼 확인 창에 보여줄 예약 한 줄. 예: "11/1(토) 14:00 커트 · 예약번호 1234-5678-9012".
 * 예약 상세와 대시보드 "처리 필요" 줄이 같은 문구를 써서, 어느 쪽에서 눌러도 같은 예약인지 맞춰 볼 수 있다
 */
export function visitSummary({
  startAt,
  menuName,
  code,
}: {
  startAt: Date;
  menuName: string;
  code: string;
}): string {
  return `${formatKst(startAt)} ${menuName} · 예약번호 ${formatReservationCode(code)}`;
}

export const VISIT_ACTIONS: Record<
  VisitResult,
  { button: string; title: string; consequence: string | null; confirm: string }
> = {
  visited: {
    button: '방문 완료',
    title: '방문 완료로 처리할까요?',
    consequence: null,
    confirm: '방문 완료로 처리',
  },
  no_show: {
    button: '노쇼',
    title: '노쇼로 처리할까요?',
    // 노쇼는 위약금 100%라 결제 금액이 정산에 들어간다(S-406)
    consequence: '결제 금액은 고객에게 환불되지 않고 정산에 들어가요.',
    confirm: '노쇼로 처리',
  },
};

/** 처리가 막혔을 때 화면을 지금 상태로 다시 받을지: 그 사이 다른 곳에서 처리했거나 예약이 취소된 경우 */
export function visitFailShowsNewState(code: string): boolean {
  const stale: VisitErrorCode[] = ['ALREADY_RECORDED', 'NOT_RESERVED'];
  return (stale as string[]).includes(code);
}

/** 손님이 고른 추가 요금 옵션 한 줄(S-111 ②). 결제할 때 주문에 복사한 이름·금액 그대로다 */
export type ChosenOption = Pick<ExtraOption, 'id' | 'name' | 'amount'>;

/** 주문에 복사된 옵션 줄을 화면에 넘길 값으로. 묶음 이름(group)은 고를 때만 쓰여서 뺀다. 순서는 그대로 */
export function toChosenOptions(options: readonly ExtraOption[]): ChosenOption[] {
  return options.map(({ id, name, amount }) => ({ id, name, amount }));
}

/** 예약 상세 서비스 카드의 옵션 줄. 방문 처리 때 뺀 옵션이면 skipped */
export type ChosenOptionLine = ChosenOption & { skipped: boolean };

export function chosenOptionLines(
  options: readonly ChosenOption[],
  skippedOptionIds: readonly string[],
): ChosenOptionLine[] {
  const skipped = new Set(skippedOptionIds);
  return options.map((option) => ({ ...option, skipped: skipped.has(option.id) }));
}

/** 옵션 칸과 방문 완료 창의 '옵션' 칸 문구 */
export const OPTION_TEXTS = {
  heading: '고른 옵션',
  noDiscount: '할인 없이 정가',
  skipped: '하지 않음',
  visitLegend: '옵션',
  visitHint: '서비스하지 않은 옵션이 있으면 체크를 풀어 주세요.',
} as const;

/**
 * 하지 않은 옵션 목록에 한 줄을 넣거나 뺐을 때 새 목록(방문 완료 창에서 체크를 풀면 넣고, 다시 체크하면 뺀다).
 * 늘 옵션 순서대로 둔다(서버에 보내는 순서가 화면과 같게)
 */
export function toggleSkippedOption(
  options: readonly ChosenOption[],
  skippedOptionIds: readonly string[],
  optionId: string,
  skip: boolean,
): string[] {
  return options
    .filter((option) => (option.id === optionId ? skip : skippedOptionIds.includes(option.id)))
    .map((option) => option.id);
}

/** 체크를 푼(하지 않은) 옵션이 있을 때 창에 보여 줄 결과. 모두 체크돼 있으면 null */
export function skippedOptionsNotice(
  options: readonly ChosenOption[],
  skippedOptionIds: readonly string[],
): string | null {
  const skipped = new Set(skippedOptionIds);
  const amount = options
    .filter((option) => skipped.has(option.id))
    .reduce((sum, option) => sum + option.amount, 0);
  if (amount === 0) return null;
  return `체크를 푼 옵션 ${formatWon(amount)}은 처리하면 손님에게 돌려주고, 정산에서도 빠져요.`;
}

/**
 * 방문 처리 확인 버튼을 결제 점검 때문에 잠글 때 그 자리에 보일 문구. 잠그지 않으면 null.
 * 하지 않은 옵션을 빼서(체크를 풀어) 손님에게 돌려줄 돈이 생기는 방문 완료만 막는다. 옵션을 그대로 두는 방문 완료와 노쇼는
 * 점검 중에도 처리한다(A-117, #920). 점검 문구(paymentPause)는 서버 화면이 getPaymentPauseLabel로 읽어 넘긴다
 */
export function visitPauseNote(input: {
  result: VisitResult;
  skippedOptionIds: readonly string[];
  paymentPause: string | null;
}): string | null {
  if (input.result !== 'visited' || input.skippedOptionIds.length === 0) return null;
  return input.paymentPause;
}

/**
 * 서비스 카드 아래 금액 칸. 옵션을 고르지 않은 예약은 지금처럼 결제 금액 = 판매가다(S-111 끝 기준).
 * 옵션을 고른 예약은 예약 금액(판매가 + 고른 옵션 − 방문 처리 때 뺀 옵션)이고, 정산도 이 금액 기준이다
 */
export function serviceAmount(input: {
  salePrice: number;
  optionsAmount: number;
  skippedOptionsAmount: number;
}): { label: string; amount: number; note: string } {
  const coupon = '고객이 쿠폰을 써도 정산은 이 금액을 기준으로 계산해요.';
  if (input.optionsAmount === 0) {
    return { label: '결제 금액', amount: input.salePrice, note: `판매가 기준이에요. ${coupon}` };
  }
  const amount = bookingAmountOf(input);
  const note =
    input.skippedOptionsAmount > 0
      ? `판매가와 고른 옵션을 더하고, 하지 않은 옵션 ${formatWon(input.skippedOptionsAmount)}을 뺀 금액이에요. 뺀 옵션 금액은 손님에게 돌려줘요. ${coupon}`
      : `판매가와 고른 옵션(할인 없이 정가)을 더한 금액이에요. ${coupon}`;
  return { label: '예약 금액', amount, note };
}
