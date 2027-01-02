import { describe, expect, it } from 'vitest';

import { kstToUtc } from '@/lib/time';

import {
  FEE_GRADE_LABELS,
  getPlatformFeeRate,
  isFeeLaunched,
  MIN_PLATFORM_FEE_RATE,
  NEW_CUSTOMER_FEE_SURCHARGE,
  NEW_CUSTOMER_FEE_SURCHARGE_ENABLED,
  PARTNER_PERIOD_MONTHS,
  partnerPeriodEndsAt,
  PAYMENT_FEE_RATE,
  PLATFORM_FEE_LAUNCH_DATE,
  platformFeeRateAt,
  standardFeeRangeLabel,
} from './fees';
import { DISCOUNT_RATE_OPTIONS } from './pricing';

describe('getPlatformFeeRate: 등급이 정하는 플랫폼 수수료율 (X-210, X-205)', () => {
  it('파트너와 우수는 할인율과 상관없이 0%다(settlement-examples 3장)', () => {
    for (const grade of ['partner', 'excellent'] as const) {
      expect(DISCOUNT_RATE_OPTIONS.map((rate) => getPlatformFeeRate(rate, grade))).toEqual([
        0, 0, 0, 0, 0,
      ]);
    }
  });

  it('일반은 할인율별 표를 쓴다(settlement-examples 4장)', () => {
    expect(DISCOUNT_RATE_OPTIONS.map((rate) => getPlatformFeeRate(rate, 'standard'))).toEqual([
      10, 9, 8, 7, 6,
    ]);
  });

  it('일반의 수수료율은 하한(6%) 밑으로 내려가지 않는다', () => {
    for (const rate of DISCOUNT_RATE_OPTIONS) {
      expect(getPlatformFeeRate(rate, 'standard')).toBeGreaterThanOrEqual(MIN_PLATFORM_FEE_RATE);
    }
  });

  it('일반인데 표에 없는 할인율이면 에러를 낸다', () => {
    expect(() => getPlatformFeeRate(15, 'standard')).toThrow(RangeError);
    expect(() =>
      getPlatformFeeRate(15, 'standard', { newCustomer: true, surcharge: true }),
    ).toThrow(RangeError);
  });

  it('신규 고객 가산(X-209)은 지금 꺼져 있어서 신규 고객이어도 표의 비율 그대로다', () => {
    expect(NEW_CUSTOMER_FEE_SURCHARGE_ENABLED).toBe(false);
    expect(
      DISCOUNT_RATE_OPTIONS.map((rate) =>
        getPlatformFeeRate(rate, 'standard', { newCustomer: true }),
      ),
    ).toEqual([10, 9, 8, 7, 6]);
  });

  it('신규 고객 가산을 켜면 일반의 첫 예약에만 5%p를 더한다(10% 할인 → 15%)', () => {
    expect(NEW_CUSTOMER_FEE_SURCHARGE).toBe(5);
    const surcharge = true;
    expect(
      DISCOUNT_RATE_OPTIONS.map((rate) =>
        getPlatformFeeRate(rate, 'standard', { newCustomer: true, surcharge }),
      ),
    ).toEqual([15, 14, 13, 12, 11]);
    expect(getPlatformFeeRate(10, 'standard', { newCustomer: false, surcharge })).toBe(10);
    expect(getPlatformFeeRate(10, 'standard', { surcharge })).toBe(10);
    // 수수료를 받지 않는 등급에는 더하지 않는다
    expect(getPlatformFeeRate(10, 'partner', { newCustomer: true, surcharge })).toBe(0);
    expect(getPlatformFeeRate(10, 'excellent', { newCustomer: true, surcharge })).toBe(0);
  });
});

describe('platformFeeRateAt: 확정되는 때의 플랫폼 수수료율 (X-210)', () => {
  const LAUNCH = '2027-04-01';
  const midnight = kstToUtc({ year: 2027, month: 4, day: 1, hour: 0, minute: 0 });
  const justBefore = new Date(midnight.getTime() - 1);

  it('지금은 런칭일이 비어 있어서 일반이어도 0%다', () => {
    expect(PLATFORM_FEE_LAUNCH_DATE).toBeNull();
    expect(PARTNER_PERIOD_MONTHS).toBe(6);
    for (const discountRate of DISCOUNT_RATE_OPTIONS) {
      expect(platformFeeRateAt({ at: midnight, grade: 'standard', discountRate })).toBe(0);
    }
  });

  it('런칭일 0시(한국 시간) 직전까지는 0%이고, 0시부터 등급의 비율이다', () => {
    const rateAt = (at: Date, grade: 'partner' | 'standard' | 'excellent') =>
      platformFeeRateAt({ at, grade, discountRate: 20 }, { launchDate: LAUNCH });
    expect(rateAt(justBefore, 'standard')).toBe(0);
    expect(rateAt(midnight, 'standard')).toBe(9);
    expect(rateAt(midnight, 'partner')).toBe(0);
    expect(rateAt(midnight, 'excellent')).toBe(0);
  });

  it('신규 고객인지는 가산을 켰을 때만 비율을 바꾼다: 꺼져 있으면 같고, 켜면 신규 고객만 5%p를 더한다', () => {
    const rateOf = (newCustomer: boolean, surcharge?: boolean) =>
      platformFeeRateAt(
        { at: midnight, grade: 'standard', discountRate: 10, newCustomer },
        { launchDate: LAUNCH, surcharge },
      );
    expect([rateOf(true), rateOf(false)]).toEqual([10, 10]);
    expect([rateOf(true, true), rateOf(false, true)]).toEqual([15, 10]);
  });
});

describe('화면과 알림에 쓰는 등급 이름과 수수료율 범위 (X-210, A-118)', () => {
  it('등급은 파트너·일반·우수이고, 일반의 비율은 표의 가장 낮은 값부터 가장 높은 값까지다', () => {
    expect(FEE_GRADE_LABELS).toEqual({ partner: '파트너', standard: '일반', excellent: '우수' });
    expect(standardFeeRangeLabel()).toBe('6~10%');
  });

  it('런칭은 한국 시간 런칭일 0시부터이고, 날짜가 비어 있으면 아직이다', () => {
    const midnight = kstToUtc({ year: 2027, month: 4, day: 1, hour: 0, minute: 0 });
    expect(isFeeLaunched(new Date(midnight.getTime() - 1), '2027-04-01')).toBe(false);
    expect(isFeeLaunched(midnight, '2027-04-01')).toBe(true);
    expect(isFeeLaunched(midnight)).toBe(false);
  });
});

describe('partnerPeriodEndsAt: 파트너를 받는 기간의 끝 (X-210, SETTLE-24)', () => {
  const kst = (text: string) => new Date(`${text}+09:00`);

  it('런칭일부터 6개월이다. 4월 1일에 런칭하면 9월 30일까지라서 10월 1일 0시(한국 시간)에 끝난다', () => {
    expect(partnerPeriodEndsAt('2027-04-01')).toEqual(kst('2027-10-01T00:00:00'));
    expect(partnerPeriodEndsAt('2027-04-15')).toEqual(kst('2027-10-15T00:00:00'));
    // 해를 넘어가도 같다
    expect(partnerPeriodEndsAt('2027-10-01')).toEqual(kst('2028-04-01T00:00:00'));
  });

  it('6개월 뒤 달에 같은 날짜가 없으면 그 달 마지막 날까지다', () => {
    expect(partnerPeriodEndsAt('2027-08-31')).toEqual(kst('2028-03-01T00:00:00'));
    expect(partnerPeriodEndsAt('2026-08-31')).toEqual(kst('2027-03-01T00:00:00'));
    expect(partnerPeriodEndsAt('2027-03-31')).toEqual(kst('2027-10-01T00:00:00'));
    // 그 달에 있는 날짜는 그대로다
    expect(partnerPeriodEndsAt('2027-08-29')).toEqual(kst('2028-02-29T00:00:00'));
  });

  it('지금은 런칭일이 비어 있어서 끝을 모른다', () => {
    expect(partnerPeriodEndsAt()).toBeNull();
    expect(partnerPeriodEndsAt(null)).toBeNull();
  });
});

describe('결제 수수료율', () => {
  it('PG 계약 전이라 비어 있다(임의 숫자를 넣지 않는다)', () => {
    expect(PAYMENT_FEE_RATE).toBeNull();
  });
});
