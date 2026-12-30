// 결제 중 칩·알약이 지금 내 홀딩을 묻는 주소(SHOW-56, #363). 서버 함수(getMyActiveHold)의 답을 그대로 주고, 기억해 두지 못하게 하는지 본다.
// 내 홀딩만 주는지는 src/server/payments/checkout.test.ts가 본다

import { expect, it, vi } from 'vitest';

import { ok } from '@/lib/result';

const getMyActiveHold = vi.hoisted(() => vi.fn());
vi.mock('@/server/payments/checkout', () => ({ getMyActiveHold }));

const { GET } = await import('./route');

it('지금 내 홀딩을 주고, 없으면 null이다. 답을 기억해 두지 못하게 한다', async () => {
  const hold = { slotId: 's-1', holdExpiresAt: '2026-12-29T03:10:00.000Z', shopName: '투리 헤어' };
  for (const data of [hold, null]) {
    getMyActiveHold.mockResolvedValueOnce(ok(data));
    const response = await GET();
    expect(await response.json()).toEqual({ ok: true, data });
    expect(response.headers.get('Cache-Control')).toBe('no-store');
  }
});
