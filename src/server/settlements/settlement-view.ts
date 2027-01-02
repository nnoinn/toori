// 원장님 정산 내역 한 줄과 합계 만들기 (S-501·S-502, #129). 계산만 한다. DB 읽기는 settlement-store.ts.
//
// - 아직 묶지 않은 거래는 정산 규칙(settle-rules.ts)으로 종류·기준 금액·지급 예정일을 그때그때 계산한다
// - 목요일에 묶인 거래(settlement_items)는 저장한 금액과 정산 묶음 상태를 그대로 쓴다
// - 결제 수수료율이 정해지기 전(null)에는 가격 미리보기(S-203)처럼 결제 수수료와 정산액을 비운다
// - 원장님 사정 취소는 정산 줄이 없어도 기준 금액 0원과 패널티로 남긴다(정산할 금액 없음, #129 nnoinn 요청)
// - 무효(A-108, #423)도 정산 줄 없이 "무효, 기준 금액 0원"으로 남긴다. 무효 전에 묶인 줄이 있으면(정산 묶기와 겹친 경우) 그 줄을 그대로 보여준다

import { z } from 'zod';

import type { FeeGrade } from '@/db/schema/fee-grades';
import type { SettlementItemKind, SettlementStatus } from '@/db/schema/settlements';
import { hoursUntil, kstToUtc } from '@/lib/time';
import { disputeDeadline } from '@/server/disputes/rules';
import { bookingAmountOf } from '@/server/payments/amount';
import { ADMIN_NOTICE_FALLBACK_CODE, type SettlementHoldCode } from '@/server/policy/admin-notice';

import { calcSettlementFees, settlementBaseAmount } from './calc-settlement';
import {
  type SettleSchedule,
  type SettleTarget,
  settlementKindOf,
  settlementSchedule,
} from './settle-rules';
import type { SettlementItemStatus, SettlementItemView, SettlementList } from './types';

/** 목요일에 묶인 정산 줄(settlement_items)과 그 정산 묶음 */
export type SettledItem = {
  kind: SettlementItemKind;
  baseAmount: number;
  feeRate: number;
  feeAmount: number;
  feeVat: number;
  paymentFeeRate: number;
  paymentFee: number;
  paymentFeeVat: number;
  payoutAmount: number;
  /** 정산 묶음의 상태와 지급일(period_end). 묶음이 없으면 null */
  settlement: { status: SettlementStatus; payoutDate: string } | null;
};

/** 정산 내역 한 줄을 만들 예약 값 */
export type SettlementRow = SettleTarget & {
  reservationId: string;
  reservationCode: string;
  menuName: string;
  listPrice: number;
  salePrice: number;
  /** 고른 옵션 금액(할인 없는 정가, S-111). 없으면 0 */
  optionsAmount: number;
  /** 방문 처리 때 뺀 옵션 금액. 없으면 0 */
  skippedOptionsAmount: number;
  /** 확정 때 예약에 남긴 플랫폼 수수료율(%, X-210). 이 칸 전 예약은 0 */
  platformFeeRate: number;
  /** 확정 때 예약에 남긴 샵의 수수료 등급(X-210). 이 칸 전 예약은 null */
  feeGrade: FeeGrade | null;
  discountRate: number;
  /** 쿠폰을 쓴 주문인지 */
  couponUsed: boolean;
  /** 확인 중 이의제기나 답을 기다리는 옵션 환불 신청(S-111 ③)이 있다 */
  hasOpenDispute: boolean;
  /** 확인 중 이의제기를 받은 시각이나 옵션 환불을 신청한 시각(둘 다면 이른 것). 없으면 null */
  openDisputeReceivedAt: Date | null;
  /** 그 거래나 그 샵에 풀리지 않은 운영자 정산 보류가 있다(#373 ②) */
  hasAdminHold: boolean;
  /** 그 보류에서 고른, 원장님에게 보여 줄 사유 코드(#489). 보류가 없으면 null */
  adminHoldCode: SettlementHoldCode | null;
  /** 원장님 귀책 취소 패널티(그 예약 것). 없으면 null */
  ownerPenalty: { amount: number; collectedAmount: number } | null;
  /** 이미 묶였으면 그 정산 줄 */
  item: SettledItem | null;
};

type Options = {
  now: Date;
  paymentFeeRate: number | null;
  /**
   * 줄에 수수료 등급을 넣는다. 등급은 원장님과 운영자만 본다(S-506): 매니저·디자이너가 정산 내역을 보게 되면(#1197) 넘기지 않는다.
   * 넘기지 않으면 모든 줄의 feeGrade가 null이다
   */
  showFeeGrade?: boolean;
};

/**
 * 예약 하나의 정산 내역 줄. 예정 예약과, 원장님 사정 취소·무효가 아닌데 정산할 거래가 아닌 것
 * (운영자 취소, 자동 취소, 환불이 끝나지 않은 취소)은 null
 */
export function toSettlementItemView(
  row: SettlementRow,
  { now, paymentFeeRate, showFeeGrade = false }: Options,
): SettlementItemView | null {
  const occurredAt = row.status === 'completed' ? row.visitRecordedAt : row.cancelledAt;
  const deadline = disputeDeadline(row);
  if (row.status === 'confirmed' || !occurredAt || !deadline) return null;
  const common = {
    reservationId: row.reservationId,
    reservationCode: row.reservationCode,
    startAt: row.startAt.toISOString(),
    menuName: row.menuName,
    occurredAt: occurredAt.toISOString(),
    listPrice: row.listPrice,
    discountRate: row.discountRate,
    salePrice: row.salePrice,
    optionsAmount: row.optionsAmount,
    skippedOptionsAmount: row.skippedOptionsAmount,
    couponUsed: row.couponUsed,
    disputeDeadlineAt: deadline.toISOString(),
  };
  const feeGrade = showFeeGrade ? row.feeGrade : null;

  if (row.status === 'cancelled' && row.cancelActor === 'owner_fault') {
    const penalty = row.ownerPenalty;
    return {
      ...common,
      kind: 'owner_cancel',
      penaltyRate: null,
      // 이의제기로 시작한 뒤에 바꾼 취소(A-104)는 '몇 시간 전'이 없다
      hoursBeforeStart: occurredAt < row.startAt ? wholeHoursBefore(row.startAt, occurredAt) : null,
      baseAmount: 0,
      platformFeeRate: 0,
      feeGrade: null,
      platformFee: 0,
      platformFeeVat: 0,
      paymentFeeRate: null,
      paymentFee: 0,
      paymentFeeVat: 0,
      payoutAmount: 0,
      ownerPenalty: penalty
        ? { amount: penalty.amount, remaining: penalty.amount - penalty.collectedAmount }
        : null,
      hold: null,
      status: 'no_payout',
      payoutDate: null,
    };
  }

  if (row.item) {
    const { item } = row;
    return {
      ...common,
      kind: item.kind,
      penaltyRate: ratedKind(item.kind) ? row.cancelPenaltyRate : null,
      hoursBeforeStart: item.kind === 'penalty' ? wholeHoursBefore(row.startAt, occurredAt) : null,
      baseAmount: item.baseAmount,
      platformFeeRate: item.feeRate,
      feeGrade,
      platformFee: item.feeAmount,
      platformFeeVat: item.feeVat,
      paymentFeeRate: item.paymentFeeRate,
      paymentFee: item.paymentFee,
      paymentFeeVat: item.paymentFeeVat,
      payoutAmount: item.payoutAmount,
      ownerPenalty: null,
      // 묶인 거래는 이의제기 접수 기한이 지나 보류가 없다
      hold: null,
      // 줄은 묶음과 한 트랜잭션에서 만든다. 묶음이 없으면 지급 전으로 본다
      status: item.settlement?.status ?? 'pending',
      payoutDate: item.settlement?.payoutDate ?? null,
    };
  }

  if (row.voidedAt) {
    return {
      ...common,
      kind: 'void',
      penaltyRate: null,
      hoursBeforeStart: null,
      baseAmount: 0,
      platformFeeRate: 0,
      feeGrade: null,
      platformFee: 0,
      platformFeeVat: 0,
      paymentFeeRate: null,
      paymentFee: 0,
      paymentFeeVat: 0,
      payoutAmount: 0,
      ownerPenalty: null,
      hold: null,
      status: 'no_payout',
      payoutDate: null,
    };
  }

  const settle = settlementKindOf(row);
  if (!settle) return null;
  const baseAmount = settlementBaseAmount({ ...settle, bookingAmount: bookingAmountOf(row) });
  // 결제 수수료율을 모르면 플랫폼 수수료만 계산한다(0%를 넣어 계산하고 결제 수수료 칸은 비운다, preview.ts와 같다)
  const fees = calcSettlementFees({
    baseAmount,
    platformFeeRate: row.platformFeeRate,
    paymentFeeRate: paymentFeeRate ?? 0,
  });
  const known = paymentFeeRate !== null;
  const schedule = settlementSchedule(row, {
    hasOpenDispute: row.hasOpenDispute,
    hasAdminHold: row.hasAdminHold,
    now,
  });
  return {
    ...common,
    kind: settle.kind,
    penaltyRate: 'penaltyRate' in settle ? settle.penaltyRate : null,
    hoursBeforeStart: settle.kind === 'penalty' ? wholeHoursBefore(row.startAt, occurredAt) : null,
    baseAmount,
    platformFeeRate: fees.feeRate,
    feeGrade,
    platformFee: fees.feeAmount,
    platformFeeVat: fees.feeVat,
    paymentFeeRate: known ? fees.paymentFeeRate : null,
    paymentFee: known ? fees.paymentFee : null,
    paymentFeeVat: known ? fees.paymentFeeVat : null,
    payoutAmount: known ? fees.payoutAmount : null,
    ownerPenalty: null,
    hold: holdOf(schedule, row.openDisputeReceivedAt, row.adminHoldCode),
    status: schedule.status,
    payoutDate: schedule.status === 'scheduled' ? schedule.payoutDate : null,
  };
}

/**
 * 보류 이유. 운영자 보류는 운영자가 쓴 사유를 숨기고, 목록에서 고른 사유 코드만 준다(11/15 nnoinn, #489).
 * 코드가 없으면 기타(other)로 준다
 */
function holdOf(
  schedule: SettleSchedule,
  openDisputeReceivedAt: Date | null,
  adminHoldCode: SettlementHoldCode | null,
): SettlementItemView['hold'] {
  if (schedule.status !== 'held') return null;
  if (schedule.reason === 'admin') {
    return { reason: 'admin', code: adminHoldCode ?? ADMIN_NOTICE_FALLBACK_CODE };
  }
  return openDisputeReceivedAt
    ? { reason: 'dispute', receivedAt: openDisputeReceivedAt.toISOString() }
    : null;
}

function ratedKind(kind: SettlementItemKind): boolean {
  return kind === 'penalty' || kind === 'agreed_cancel';
}

/** 서비스 시작 몇 시간 전에 취소했는지(시간 단위, 버림). 위약금 구간과 같은 셈이라 23시간 59분 전은 23이다 */
function wholeHoursBefore(startAt: Date, cancelledAt: Date): number {
  return Math.max(0, Math.floor(hoursUntil(startAt, cancelledAt)));
}

/** 합계. 하나라도 null이면 null */
export function sumOrNull(values: readonly (number | null)[]): number | null {
  let total = 0;
  for (const value of values) {
    if (value === null) return null;
    total += value;
  }
  return total;
}

/** 예약들의 정산 내역 줄. 정산 내역에 없는 예약은 빼고, 처리·취소가 늦은 것부터 */
export function toSettlementItemViews(
  rows: readonly SettlementRow[],
  options: Options,
): SettlementItemView[] {
  return rows
    .map((row) => toSettlementItemView(row, options))
    .filter((item) => item !== null)
    .sort((a, b) => b.occurredAt.localeCompare(a.occurredAt));
}

/** 다음에 지급될 상태: 지급 예정, 지급 전, 지급 요청 */
const UPCOMING: ReadonlySet<SettlementItemStatus> = new Set(['scheduled', 'pending', 'requested']);

/**
 * 정산 내역 결과. rows는 기간 안의 예약, unpaidRows는 기간과 상관없이 아직 지급하지 않은 예약(다음 지급 묶음 계산용)
 */
export function buildSettlementList(input: {
  rows: readonly SettlementRow[];
  unpaidRows: readonly SettlementRow[];
  outstandingPenalty: number;
  now: Date;
  paymentFeeRate: number | null;
  /** 줄에 수수료 등급을 넣는다(원장님만, Options 설명). 넘기지 않으면 비운다 */
  showFeeGrade?: boolean;
}): SettlementList {
  const { now, paymentFeeRate, showFeeGrade } = input;
  const options = { now, paymentFeeRate, showFeeGrade };
  const items = toSettlementItemViews(input.rows, options);

  const upcoming = input.unpaidRows
    .map((row) => toSettlementItemView(row, options))
    .filter((item) => item !== null)
    .filter((item) => UPCOMING.has(item.status) && item.payoutDate !== null);
  const nextDate = upcoming.map((item) => item.payoutDate as string).sort()[0];
  const next = upcoming.filter((item) => item.payoutDate === nextDate);

  // 정산할 금액이 없는 줄(원장님 사정 취소)은 내역에만 보이고 합계에는 넣지 않는다
  const payable = items.filter((item) => item.status !== 'no_payout');
  return {
    items,
    summary: {
      count: payable.length,
      baseAmount: payable.reduce((total, item) => total + item.baseAmount, 0),
      feeAmount: sumOrNull(
        payable.map((item) =>
          item.paymentFee === null || item.paymentFeeVat === null
            ? null
            : item.platformFee + item.platformFeeVat + item.paymentFee + item.paymentFeeVat,
        ),
      ),
      payoutAmount: sumOrNull(payable.map((item) => item.payoutAmount)),
      heldCount: payable.filter((item) => item.status === 'held').length,
    },
    nextPayout: nextDate
      ? {
          date: nextDate,
          count: next.length,
          payoutAmount: sumOrNull(next.map((item) => item.payoutAmount)),
        }
      : null,
    outstandingPenalty: input.outstandingPenalty,
    serverNow: input.now.toISOString(),
  };
}

const DAY_MS = 24 * 60 * 60 * 1000;
/** 정산 내역을 한 번에 볼 수 있는 가장 긴 기간(일) */
export const SETTLEMENT_PERIOD_MAX_DAYS = 366;
const dateSchema = z.iso.date();

/**
 * 주소에서 받은 지급일(한국 날짜 'YYYY-MM-DD'). DB의 날짜 칸과 바로 견준다.
 * DB(Postgres)에는 0년이 없어서 '0000-01-01'로 조회하면 오류 화면이 나오므로 틀린 날짜로 본다
 */
export const payoutDateSchema = dateSchema.refine((date) => !date.startsWith('0000'));

/** 한국 날짜 'YYYY-MM-DD'의 0시 */
function kstDayStart(date: string): Date {
  const [year, month, day] = date.split('-').map(Number);
  return kstToUtc({ year, month, day, hour: 0, minute: 0 });
}

/**
 * 화면이 고른 기간(한국 날짜, 시작일·끝일 포함) → [시작일 0시, 끝일 다음 날 0시).
 * 날짜 모양이 틀렸거나, 시작일이 끝일보다 늦거나, 366일보다 길면 null
 */
export function parseSettlementPeriod(from: unknown, to: unknown): { from: Date; to: Date } | null {
  const start = dateSchema.safeParse(from);
  const end = dateSchema.safeParse(to);
  if (!start.success || !end.success) return null;
  const period = {
    from: kstDayStart(start.data),
    to: new Date(kstDayStart(end.data).getTime() + DAY_MS),
  };
  const days = (period.to.getTime() - period.from.getTime()) / DAY_MS;
  if (days < 1 || days > SETTLEMENT_PERIOD_MAX_DAYS) return null;
  return period;
}
