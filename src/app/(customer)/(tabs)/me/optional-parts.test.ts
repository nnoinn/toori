import { notFound } from 'next/navigation';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { readOptionalParts } from './optional-parts';

// 내 정보의 쿠폰·관심 동네·조건 알림 읽기(#1012 점검 표 계23). 값 자체는 각 서버 함수의 테스트가 보고,
// 여기서는 한 칸을 읽지 못해도 나머지 칸은 그대로 오는지(내 정보 전체가 오류 화면이 되지 않는지) 본다
const { getMyCoupons, getInterestAreas, getAlertConditions } = vi.hoisted(() => ({
  getMyCoupons: vi.fn(),
  getInterestAreas: vi.fn(),
  getAlertConditions: vi.fn(),
}));
vi.mock('@/server/coupons/coupons', () => ({ getMyCoupons }));
vi.mock('@/server/notifications/interest-areas', () => ({ getInterestAreas }));
vi.mock('@/server/notifications/alert-conditions', () => ({ getAlertConditions }));

const coupon = { couponId: 'coupon-1' };
const all = { coupons: [coupon], interestCodes: ['41273'], alertConditionCount: 2 };

beforeEach(() => {
  getMyCoupons.mockResolvedValue({ ok: true, data: { coupons: [coupon] } });
  getInterestAreas.mockResolvedValue({ ok: true, data: { sigunguCodes: ['41273'] } });
  getAlertConditions.mockResolvedValue({
    ok: true,
    data: { conditions: [{ id: 'a' }, { id: 'b' }], maxCount: 5 },
  });
});

afterEach(() => {
  vi.restoreAllMocks();
  for (const read of [getMyCoupons, getInterestAreas, getAlertConditions]) read.mockReset();
});

describe('내 정보에서 빠져도 되는 칸 (쿠폰·관심 동네·조건 알림)', () => {
  it('모두 읽으면 받은 값을 그대로 준다', async () => {
    await expect(readOptionalParts()).resolves.toEqual(all);
  });

  it.each([
    ['쿠폰', getMyCoupons, { ...all, coupons: null }],
    ['관심 동네', getInterestAreas, { ...all, interestCodes: null }],
    ['조건 알림', getAlertConditions, { ...all, alertConditionCount: null }],
  ])(
    '%s 칸을 읽다가 오류가 나면 그 칸만 비우고 나머지는 그대로 준다',
    async (part, read, expected) => {
      const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
      read.mockRejectedValue(new TypeError('연결 실패'));
      await expect(readOptionalParts()).resolves.toEqual(expected);
      // 기록에는 오류 종류만 남긴다(오류 글에 든 값이 서버 기록에 남지 않게)
      expect(log).toHaveBeenCalledWith(`[me] ${part} 조회 실패:`, 'TypeError');
    },
  );

  it('서버 함수가 실패로 답해도 그 칸만 비운다', async () => {
    getMyCoupons.mockResolvedValue({ ok: false, error: { code: 'X', message: '실패' } });
    await expect(readOptionalParts()).resolves.toEqual({ ...all, coupons: null });
  });

  it('하나도 없는 것(0개)과 읽지 못한 것(null)을 나눈다', async () => {
    getMyCoupons.mockResolvedValue({ ok: true, data: { coupons: [] } });
    getInterestAreas.mockResolvedValue({ ok: true, data: { sigunguCodes: [] } });
    getAlertConditions.mockResolvedValue({ ok: true, data: { conditions: [], maxCount: 5 } });
    await expect(readOptionalParts()).resolves.toEqual({
      coupons: [],
      interestCodes: [],
      alertConditionCount: 0,
    });
  });

  it('Next가 화면 흐름에 쓰는 신호(찾을 수 없음 등)는 삼키지 않고 다시 던진다', async () => {
    const signal = (() => {
      try {
        notFound();
      } catch (error) {
        return error;
      }
    })();
    getInterestAreas.mockRejectedValue(signal);
    await expect(readOptionalParts()).rejects.toBe(signal);
  });
});
