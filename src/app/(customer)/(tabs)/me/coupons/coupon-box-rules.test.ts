import { existsSync } from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { couponExpiresAt } from '@/server/policy';

import {
  COUPON_BOX_PATH,
  COUPON_SOON_DAYS,
  couponDaysLeft,
  couponLastDayText,
  couponLeftText,
} from './coupon-box-rules';

// 쿠폰함(#480) 남은 날 계산과 문구. 시각은 한국 시간(UTC+9) 기준이다
describe('couponDaysLeft', () => {
  // 한국 11/20(금) 10:00
  const now = new Date('2026-11-20T01:00:00.000Z');

  it('마지막으로 쓸 수 있는 날까지 남은 날을 한국 날짜로 센다', () => {
    // 한국 11/26(목) 15:00에 끝남 → 6일
    expect(couponDaysLeft('2026-11-26T06:00:00.000Z', now)).toBe(6);
    // 한국 2027-01-15(금) 10:00 → 56일
    expect(couponDaysLeft('2027-01-15T01:00:00.000Z', now)).toBe(56);
  });

  it('오늘 안에 끝나면 0', () => {
    // 한국 11/20 23:00
    expect(couponDaysLeft('2026-11-20T14:00:00.000Z', now)).toBe(0);
  });

  it('자정(한국 00:00)에 끝나면 그 전날이 마지막 날이다', () => {
    // 한국 11/21 00:00에 끝남 → 마지막 날은 11/20(오늘) → 0
    expect(couponDaysLeft('2026-11-20T15:00:00.000Z', now)).toBe(0);
    // 한국 11/21 00:01에 끝남 → 11/21까지 쓸 수 있음 → 1
    expect(couponDaysLeft('2026-11-20T15:01:00.000Z', now)).toBe(1);
  });

  it('UTC 날짜가 아니라 한국 날짜로 나눈다', () => {
    // 한국 11/21 00:30(UTC로는 아직 11/20). 한국 11/21 20:00에 끝나면 오늘 → 0
    const justAfterMidnight = new Date('2026-11-20T15:30:00.000Z');
    expect(couponDaysLeft('2026-11-21T11:00:00.000Z', justAfterMidnight)).toBe(0);
  });
});

describe('쿠폰 기한은 날짜만 (12/19 회의)', () => {
  it('쓸 수 있는 마지막 날을 시각 없이 한국 날짜로 보여 준다', () => {
    // 한국 2027-02-07(일) 15:00에 끝나는 쿠폰(23:59:59로 바꾸기 전에 받은 쿠폰) → 그날
    expect(couponLastDayText('2027-02-07T06:00:00.000Z')).toBe('2/7(일)');
  });

  it('새 쿠폰은 받은 날부터 90일째 되는 날이 마지막 날로 보인다 (#937)', () => {
    // 한국 12/21 낮에 받음 → 2027-03-21(일) 23:59:59에 끝남
    const expiresAt = couponExpiresAt(new Date('2026-12-21T15:30:00+09:00')).toISOString();
    expect(couponLastDayText(expiresAt)).toBe('3/21(일)');
  });

  it('그날 23:59:59에 끝나면 그날이고, 자정(00:00)에 끝나면 그 전날이 마지막 날이다', () => {
    // 한국 2/7 23:59:59
    expect(couponLastDayText('2027-02-07T14:59:59.000Z')).toBe('2/7(일)');
    // 한국 2/8 00:00
    expect(couponLastDayText('2027-02-07T15:00:00.000Z')).toBe('2/7(일)');
    // 한국 2/8 00:01이면 2/8에도 쓸 수 있다
    expect(couponLastDayText('2027-02-07T15:01:00.000Z')).toBe('2/8(월)');
  });

  it('UTC 날짜가 아니라 한국 날짜다', () => {
    // 한국 2/8 08:00(UTC로는 아직 2/7)
    expect(couponLastDayText('2027-02-07T23:00:00.000Z')).toBe('2/8(월)');
  });

  it('남은 날 계산과 같은 날을 마지막 날로 본다(마지막 날 아침이면 "오늘까지")', () => {
    const expiresAt = '2027-02-07T15:00:00.000Z'; // 한국 2/8 00:00
    const lastDayMorning = new Date('2027-02-07T00:00:00.000Z'); // 한국 2/7 09:00
    expect(couponLastDayText(expiresAt)).toBe('2/7(일)');
    expect(couponDaysLeft(expiresAt, lastDayMorning)).toBe(0);
  });
});

describe('couponLeftText', () => {
  it(`${COUPON_SOON_DAYS}일 이하이면 강조하고, 넘으면 강조하지 않는다`, () => {
    expect(couponLeftText(COUPON_SOON_DAYS)).toEqual({
      text: `${COUPON_SOON_DAYS}일 남음`,
      soon: true,
    });
    expect(couponLeftText(COUPON_SOON_DAYS + 1)).toEqual({
      text: `${COUPON_SOON_DAYS + 1}일 남음`,
      soon: false,
    });
  });

  it('마지막 날이면 "오늘까지"(강조)', () => {
    expect(couponLeftText(0)).toEqual({ text: '오늘까지', soon: true });
  });
});

describe('쿠폰함 주소', () => {
  it('내 정보 쿠폰 줄이 여는 주소(/me/coupons)에 화면이 있다', () => {
    expect(COUPON_BOX_PATH).toBe('/me/coupons');
    const page = path.join(process.cwd(), 'src/app/(customer)/(tabs)', COUPON_BOX_PATH, 'page.tsx');
    expect(existsSync(page)).toBe(true);
  });
});
