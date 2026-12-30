// 끝날 즈음 별점 창이 물어볼 예약을 묻는 주소(SHOW-56, C-508). 서버 함수(getRatingPrompt)의 답을 그대로 주고, 기억해 두지 못하게 하는지 본다.
// 내 예약만 주는지는 src/server/ratings/actions.test.ts가 본다

import { expect, it, vi } from 'vitest';

const getRatingPrompt = vi.hoisted(() => vi.fn());
vi.mock('@/server/ratings/actions', () => ({ getRatingPrompt }));

const { GET } = await import('./route');

it('물어볼 예약을 주고(마감 시각은 ISO 글자), 없으면 null이다. 답을 기억해 두지 못하게 한다', async () => {
  const closesAt = new Date('2026-12-30T03:00:00.000Z');
  getRatingPrompt.mockResolvedValueOnce({ reservationId: 'r-1', closesAt });
  const response = await GET();
  expect(await response.json()).toEqual({ reservationId: 'r-1', closesAt: closesAt.toISOString() });
  expect(response.headers.get('Cache-Control')).toBe('no-store');

  getRatingPrompt.mockResolvedValueOnce(null);
  expect(await (await GET()).json()).toBeNull();
});
