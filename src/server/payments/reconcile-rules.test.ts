// 포트원 결제와 우리 기록을 견주는 규칙 (#1088). 무엇을 놓친 결제로 보고, 무엇은 다른 작업에 맡기거나 사람에게 넘기는지 본다.

import { describe, expect, it } from 'vitest';

import {
  judgePayment,
  type PaymentRecord,
  reconcileDueSince,
  reconcileRange,
} from './reconcile-rules';

const kst = (dateTime: string) => new Date(`${dateTime}+09:00`);
const NOW = kst('2027-01-05T04:00:00');
const YESTERDAY = kst('2027-01-04T15:00:00');

const refund = (
  amount: number,
  more: Partial<PaymentRecord['refunds'][number]> = {},
): PaymentRecord['refunds'][number] => ({
  refundId: 'refund-1',
  status: 'done',
  amount,
  processedAt: YESTERDAY,
  reviewReason: null,
  ...more,
});
const record = (
  orderStatus: PaymentRecord['orderStatus'],
  reservationStatus: PaymentRecord['reservationStatus'] = null,
  refunds: PaymentRecord['refunds'] = [],
): PaymentRecord => ({ orderStatus, reservationStatus, refunds });
/** 포트원 결제. amounts는 끝난 취소들의 금액 */
const payment = (status: string, ...amounts: (number | null)[]) => ({
  status,
  cancellations: amounts.map((amount, i) => ({ id: `c-${i}`, amount, reason: null })),
  cancelInProgress: false,
});
const judge = (...[paid, ours]: [ReturnType<typeof payment>, PaymentRecord]) =>
  judgePayment(paid, ours, NOW);

describe('맞춰 볼 때와 기간', () => {
  it('새벽 4시부터 오늘 차례이고, 그 전에는 아직이다', () => {
    expect(reconcileDueSince(kst('2027-01-05T03:59:59'))).toBeNull();
    expect(reconcileDueSince(kst('2027-01-05T04:00:00'))).toEqual(kst('2027-01-05T04:00:00'));
    expect(reconcileDueSince(kst('2027-01-05T23:59:59'))).toEqual(kst('2027-01-05T04:00:00'));
    expect(reconcileDueSince(kst('2027-01-06T00:00:00'))).toBeNull();
  });

  it('지난 3일을 보고, 30분 안에 바뀐 결제는 웹훅과 정리 작업에 맡긴다', () => {
    expect(reconcileRange(NOW)).toEqual({
      from: kst('2027-01-02T04:00:00'),
      until: kst('2027-01-05T03:30:00'),
    });
  });
});

describe('놓친 결제와 취소', () => {
  it('결제됐는데 주문이 실패로 적혀 있으면 놓친 결제다', () => {
    expect(judge(payment('PAID'), record('failed'))).toEqual({ kind: 'missed' });
  });

  it('앱을 거치지 않은 취소가 있는데 예약이 예정 그대로면 놓친 취소다. 금액을 몰라도 같다', () => {
    const booked = record('confirmed', 'confirmed');
    expect(judge(payment('CANCELLED', 45_000), booked)).toEqual({ kind: 'missed' });
    expect(judge(payment('PARTIAL_CANCELLED', 10_000), booked)).toEqual({ kind: 'missed' });
    expect(judge(payment('CANCELLED', null), booked)).toEqual({ kind: 'missed' });
  });
});

describe('맞는 결제와, 다른 작업이 처리하는 중인 결제', () => {
  it.each([
    ['예약이 예정인 결제', payment('PAID'), record('confirmed', 'confirmed')],
    ['이용을 마친 결제', payment('PAID'), record('confirmed', 'completed')],
    ['실패한 주문의 돈이 모두 돌아감', payment('CANCELLED', 45_000), record('failed')],
    ['실패한 주문이고 포트원도 실패', payment('FAILED'), record('failed')],
    ['결제 대기 주문(정리 작업이 30분 뒤 본다)', payment('PAID'), record('pending')],
    ['취소를 다시 시도하는 주문', payment('PAID'), record('paid')],
    ['결제 대기 주문이 취소됨', payment('CANCELLED', 45_000), record('pending')],
    ['다시 시도한 취소를 아직 적지 않음', payment('CANCELLED', 45_000), record('paid')],
    [
      '자동 취소하고 모두 돌려줌',
      payment('CANCELLED', 45_000),
      record('auto_cancelled', null, [refund(45_000)]),
    ],
    [
      '고객 취소로 일부 돌려줌',
      payment('PARTIAL_CANCELLED', 31_500),
      record('confirmed', 'cancelled', [refund(31_500)]),
    ],
    [
      '나눠서 돌려준 환불의 합이 같음',
      payment('CANCELLED', 31_500, 13_500),
      record('confirmed', 'cancelled', [refund(31_500), refund(13_500, { refundId: 'refund-2' })]),
    ],
    [
      '6시간 안에 취소해서 돌려줄 돈이 없음',
      payment('PAID'),
      record('confirmed', 'cancelled', [refund(0)]),
    ],
    [
      '환불을 진행하는 중',
      payment('PAID'),
      record('confirmed', 'cancelled', [
        refund(45_000, { status: 'requested', processedAt: null }),
      ]),
    ],
  ])('%s → 그대로 둔다', (_, paid, ours) => {
    expect(judge(paid, ours)).toEqual({ kind: 'ok' });
  });

  it('결제사가 취소를 처리하는 중이면 기다린다', () => {
    const waiting = { ...payment('PAID'), cancelInProgress: true };
    expect(judgePayment(waiting, record('failed'), NOW)).toEqual({ kind: 'ok' });
  });

  it('30분 안에 끝난 환불은 목록을 읽은 뒤일 수 있어서 다음 날 본다', () => {
    const at = (processedAt: Date) =>
      judge(payment('PAID'), record('confirmed', 'cancelled', [refund(45_000, { processedAt })]))
        .kind;
    expect(at(kst('2027-01-05T03:30:00'))).toBe('refundDiffers');
    expect(at(kst('2027-01-05T03:30:01'))).toBe('ok');
  });
});

describe('돌려준 돈이 기록과 다르면 사람에게 넘긴다', () => {
  it('환불했다고 적었는데 포트원에 취소가 없다', () => {
    expect(judge(payment('PAID'), record('confirmed', 'cancelled', [refund(45_000)]))).toEqual({
      kind: 'refundDiffers',
      refundId: 'refund-1',
      reason: '포트원이 돌려준 돈은 0원인데, 기록한 환불은 45000원이에요',
    });
  });

  it('자동 취소했다고 적었는데 돈이 돌아가지 않았다', () => {
    expect(judge(payment('PAID'), record('auto_cancelled', null, [refund(45_000)]))).toMatchObject({
      kind: 'refundDiffers',
      refundId: 'refund-1',
    });
  });

  it('기록보다 더 돌아갔고 환불 기록이 여럿이면, 가장 나중에 끝난 기록에 적는다', () => {
    expect(
      judge(
        payment('CANCELLED', 31_500, 5_000, 8_500),
        record('confirmed', 'completed', [
          refund(31_500),
          refund(5_000, { refundId: 'refund-2', processedAt: kst('2027-01-04T18:00:00') }),
          refund(0, { refundId: 'refund-3', processedAt: kst('2027-01-03T18:00:00') }),
        ]),
      ),
    ).toEqual({
      kind: 'refundDiffers',
      refundId: 'refund-2',
      reason: '포트원이 돌려준 돈은 45000원인데, 기록한 환불은 36500원이에요',
    });
  });

  it('이용을 마친 예약의 돈이 돌아갔는데 환불 기록이 없으면 적을 곳이 없다', () => {
    expect(judge(payment('CANCELLED', 45_000), record('confirmed', 'completed'))).toEqual({
      kind: 'refundDiffers',
      refundId: null,
      reason: '포트원이 돌려준 돈은 45000원인데, 기록한 환불은 0원이에요',
    });
  });

  it('실패한 주문의 돈이 일부만 돌아갔다', () => {
    expect(judge(payment('PARTIAL_CANCELLED', 10_000), record('failed'))).toMatchObject({
      kind: 'refundDiffers',
      refundId: null,
    });
  });

  it('포트원이 금액을 알려주지 않으면 모른다고 적는다', () => {
    expect(
      judge(
        payment('PARTIAL_CANCELLED', 10_000, null),
        record('confirmed', 'cancelled', [refund(10_000)]),
      ),
    ).toMatchObject({
      reason: '포트원이 돌려준 금액을 알 수 없고, 기록한 환불은 10000원이에요',
    });
  });

  it('예정 예약에 환불을 적었는데 포트원에 취소가 없으면 놓친 취소가 아니라 금액이 다른 것이다', () => {
    expect(judge(payment('PAID'), record('confirmed', 'confirmed', [refund(5_000)])).kind).toBe(
      'refundDiffers',
    );
  });
});

describe('운영자에게 이미 보인 환불', () => {
  const REASON = '포트원이 돌려준 돈은 0원인데, 기록한 환불은 45000원이에요';

  it('어제 올린 것은 다시 올리지 않는다', () => {
    const marked = [refund(45_000, { reviewReason: REASON })];
    expect(judge(payment('PAID'), record('confirmed', 'cancelled', marked)).kind).toBe('ok');
  });

  it('다른 이유로 이미 확인한 기록은 두고, 이유가 없는 기록에 적는다', () => {
    const reviewed = refund(40_000, { reviewReason: '다른 이유' });
    const later = refund(5_000, { refundId: 'refund-2', processedAt: kst('2027-01-03T15:00:00') });
    expect(
      judge(payment('PAID'), record('confirmed', 'cancelled', [reviewed, later])),
    ).toMatchObject({ refundId: 'refund-2' });
    expect(judge(payment('PAID'), record('confirmed', 'cancelled', [reviewed]))).toMatchObject({
      kind: 'refundDiffers',
      refundId: null,
    });
  });
});
