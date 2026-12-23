// 환불 계산 (X-202, 연결 #9, #15 W7). 경계값과 docs/settlement-examples.md 3장의 취소 예시를 기댓값으로 쓴다.

import { describe, expect, it } from 'vitest';

import { REFUND_BANDS_DB } from '@/db/schema/refunds';
import { REFUND_BANDS } from '@/server/policy';

import { calcRefund, getPenaltyBand } from './calc-refund';

const START = new Date('2026-11-01T06:00:00Z'); // 한국 시간 11/1 15:00
const HOUR = 60 * 60 * 1000;
const before = (ms: number) => new Date(START.getTime() - ms);

describe('getPenaltyBand: 남은 시간 구간', () => {
  it.each([
    ['48시간 넘게 남음', 50 * HOUR, 'over_24h', 30],
    ['딱 24시간 남음', 24 * HOUR, 'over_24h', 30],
    ['24시간에서 1ms 모자람', 24 * HOUR - 1, '6h_to_24h', 50],
    ['딱 6시간 남음', 6 * HOUR, '6h_to_24h', 50],
    ['6시간에서 1ms 모자람', 6 * HOUR - 1, 'under_6h', 100],
    ['시작 시각', 0, 'under_6h', 100],
    ['시작 뒤', -2 * HOUR, 'under_6h', 100],
  ] as const)('%s → %s %i%%', (_, msLeft, band, penaltyRate) => {
    expect(getPenaltyBand(START, before(msLeft))).toEqual({ band, penaltyRate });
  });

  describe('점검으로 취소할 수 없던 시간만큼 늦춘다(A-117, OPS-33, 12/23 nnoinn)', () => {
    /** 예약은 40시간 전에 했다 */
    const bookedAt = before(40 * HOUR);
    const pause = (fromHours: number, toHours: number) => ({
      startsAt: before(fromHours * HOUR),
      endsAt: before(toHours * HOUR),
    });
    const bandAt = (ms: number, periods: ReturnType<typeof pause>[], booked = bookedAt) =>
      getPenaltyBand(START, before(ms), { bookedAt: booked, periods }).band;

    it('2시간 점검이면 24시간·6시간 경계가 모두 2시간 늦게 바뀐다', () => {
      const periods = [pause(30, 28)];
      expect(bandAt(22 * HOUR, periods)).toBe('over_24h');
      expect(bandAt(22 * HOUR - 1, periods)).toBe('6h_to_24h');
      expect(bandAt(4 * HOUR, periods)).toBe('6h_to_24h');
      expect(bandAt(4 * HOUR - 1, periods)).toBe('under_6h');
    });

    it('점검 중에 경계가 지나면 남아 있던 시간만큼 점검이 끝난 뒤에 준다', () => {
      // 24시간 전까지 1시간 남았을 때 2시간 점검이 시작했다. 끝난 뒤(23시간 전) 1시간을 더 준다
      const periods = [pause(25, 23)];
      expect(bandAt(22 * HOUR, periods)).toBe('over_24h');
      expect(bandAt(22 * HOUR - 1, periods)).toBe('6h_to_24h');
    });

    it('예약하기 전의 점검과 경계가 지난 뒤의 점검은 늦추지 않는다', () => {
      expect(bandAt(24 * HOUR - 1, [pause(30, 28)], before(27 * HOUR))).toBe('6h_to_24h');
      expect(bandAt(20 * HOUR, [pause(23, 21)])).toBe('6h_to_24h');
    });

    it('점검이 길어도 서비스 시작을 넘겨 늦추지 않는다', () => {
      const periods = [pause(20, 8)];
      expect(bandAt(1, periods)).toBe('6h_to_24h');
      expect(bandAt(0, periods)).toBe('under_6h');
      expect(bandAt(-HOUR, periods)).toBe('under_6h');
    });

    it('점검이 없으면 원래 규칙과 같다', () => {
      for (const hours of [48, 24, 23, 6, 5, 0]) {
        expect(bandAt(hours * HOUR, [])).toBe(getPenaltyBand(START, before(hours * HOUR)).band);
      }
    });
  });

  it('정책값의 구간마다 DB 구간 이름이 있고, 순서대로 하나씩 맞는다', () => {
    expect(
      REFUND_BANDS.map((b) => getPenaltyBand(START, before(b.minHoursLeft * HOUR)).band),
    ).toEqual([...REFUND_BANDS_DB]);
  });
});

describe('calcRefund: 고객 취소', () => {
  it('정산 예시 3장: 45,000원 결제, 30시간 전 취소 → 70% 환불, 원장님 기준 30%', () => {
    expect(
      calcRefund({
        paidAmount: 45_000,
        bookingAmount: 45_000,
        startAt: START,
        now: before(30 * HOUR),
      }),
    ).toEqual({
      band: 'over_24h',
      penaltyRate: 30,
      refundAmount: 31_500,
      penaltyAmount: 13_500,
      ownerBaseAmount: 13_500,
      refundable: true,
    });
  });

  it('정산 예시 3장: 쿠폰 3,000원을 쓴 결제(42,000원)는 결제액 기준 환불, 원장님 기준은 예약 금액 그대로', () => {
    expect(
      calcRefund({
        paidAmount: 42_000,
        bookingAmount: 45_000,
        startAt: START,
        now: before(30 * HOUR),
      }),
    ).toMatchObject({ refundAmount: 29_400, penaltyAmount: 12_600, ownerBaseAmount: 13_500 });
  });

  it('정산 예시 3장 옵션 표: 옵션 5,000원을 고른 50,000원 결제, 30시간 전 취소 → 결제액(옵션 포함) × 70% 환불, 원장님 기준은 예약 금액 × 30%', () => {
    expect(
      calcRefund({
        paidAmount: 50_000,
        bookingAmount: 50_000,
        startAt: START,
        now: before(30 * HOUR),
      }),
    ).toMatchObject({ refundAmount: 35_000, penaltyAmount: 15_000, ownerBaseAmount: 15_000 });
    // 쿠폰 3,000원도 썼으면 환불은 실제 결제액(47,000원) 기준, 원장님 기준은 그대로
    expect(
      calcRefund({
        paidAmount: 47_000,
        bookingAmount: 50_000,
        startAt: START,
        now: before(30 * HOUR),
      }),
    ).toMatchObject({ refundAmount: 32_900, penaltyAmount: 14_100, ownerBaseAmount: 15_000 });
  });

  it('6~24시간 전이면 50%', () => {
    expect(
      calcRefund({
        paidAmount: 23_450,
        bookingAmount: 23_450,
        startAt: START,
        now: before(10 * HOUR),
      }),
    ).toMatchObject({ band: '6h_to_24h', refundAmount: 11_725, ownerBaseAmount: 11_725 });
  });

  it('6시간 미만이나 시작 뒤면 환불 없음(취소 화면은 버튼 대신 안내)', () => {
    for (const now of [before(HOUR), before(-HOUR)]) {
      expect(
        calcRefund({ paidAmount: 23_450, bookingAmount: 23_450, startAt: START, now }),
      ).toEqual({
        band: 'under_6h',
        penaltyRate: 100,
        refundAmount: 0,
        penaltyAmount: 23_450,
        ownerBaseAmount: 23_450,
        refundable: false,
      });
    }
  });

  it('원 미만이 생기면 위약금을 버려서 고객 환불이 표시한 비율보다 적어지지 않는다', () => {
    // 23,457 × 30% = 7,037.1 → 위약금 7,037, 환불 16,420(= 70%인 16,419.9보다 많음)
    expect(
      calcRefund({
        paidAmount: 23_457,
        bookingAmount: 23_457,
        startAt: START,
        now: before(30 * HOUR),
      }),
    ).toMatchObject({ penaltyAmount: 7_037, refundAmount: 16_420, ownerBaseAmount: 7_037 });
  });

  it('쿠폰으로 결제액이 0원이어도 계산된다', () => {
    expect(
      calcRefund({ paidAmount: 0, bookingAmount: 3_000, startAt: START, now: before(30 * HOUR) }),
    ).toMatchObject({ refundAmount: 0, penaltyAmount: 0, ownerBaseAmount: 900, refundable: false });
  });
});

describe('calcRefund: 점검으로 늦춘 취소 (A-117)', () => {
  it('환불과 원장님 기준 금액을 같은 구간으로 계산한다', () => {
    const input = {
      paidAmount: 45_000,
      bookingAmount: 45_000,
      startAt: START,
      now: before(23 * HOUR),
    };
    expect(calcRefund(input)).toMatchObject({ penaltyRate: 50, ownerBaseAmount: 22_500 });
    const periods = [{ startsAt: before(30 * HOUR), endsAt: before(28 * HOUR) }];
    expect(
      calcRefund({ ...input, pauses: { bookedAt: before(40 * HOUR), periods } }),
    ).toMatchObject({ penaltyRate: 30, refundAmount: 31_500, ownerBaseAmount: 13_500 });
  });
});

describe('calcRefund: 원장님 귀책 취소', () => {
  it('남은 시간과 상관없이 결제액 전액 환불, 원장님 기준 금액 0, 구간 없음', () => {
    for (const now of [before(30 * HOUR), before(HOUR)]) {
      expect(
        calcRefund({
          paidAmount: 42_000,
          bookingAmount: 45_000,
          startAt: START,
          now,
          reason: 'owner_fault',
        }),
      ).toEqual({
        band: null,
        penaltyRate: 0,
        refundAmount: 42_000,
        penaltyAmount: 0,
        ownerBaseAmount: 0,
        refundable: true,
      });
    }
  });

  it('옵션을 고른 예약은 옵션까지 포함한 결제액을 모두 돌려준다(정산 예시 3장 옵션 표 아래)', () => {
    expect(
      calcRefund({
        paidAmount: 50_000,
        bookingAmount: 50_000,
        startAt: START,
        now: before(30 * HOUR),
        reason: 'owner_fault',
      }),
    ).toMatchObject({ refundAmount: 50_000, ownerBaseAmount: 0 });
  });

  it('결제액이 0원이면(쿠폰으로 다 냈으면) 돌려줄 돈이 없고(refundable false), 1원이면 있다', () => {
    const owner = (paidAmount: number) =>
      calcRefund({
        paidAmount,
        bookingAmount: 45_000,
        startAt: START,
        now: before(HOUR),
        reason: 'owner_fault',
      });
    expect(owner(0)).toMatchObject({ refundAmount: 0, refundable: false });
    expect(owner(1)).toMatchObject({ refundAmount: 1, refundable: true });
  });
});

describe('calcRefund: 잘못된 금액', () => {
  it.each([
    ['결제액이 음수', { paidAmount: -1, bookingAmount: 1_000 }],
    ['결제액이 소수', { paidAmount: 100.5, bookingAmount: 1_000 }],
    ['예약 금액이 0', { paidAmount: 0, bookingAmount: 0 }],
    ['결제액이 예약 금액보다 큼', { paidAmount: 2_000, bookingAmount: 1_000 }],
  ])('%s → 에러', (_, amounts) => {
    expect(() => calcRefund({ ...amounts, startAt: START, now: before(30 * HOUR) })).toThrow(
      RangeError,
    );
  });
});
