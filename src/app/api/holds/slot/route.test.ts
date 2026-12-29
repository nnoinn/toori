// 매물 상세가 풀렸는지 묻는 주소(SHOW-41·SHOW-56). 주소의 매물 번호로 서버 함수(checkSlotHold)를 부르고 그 답을 그대로 주는지,
// 기억해 두지 못하게 하는지 본다. 번호가 맞는 값인지와 답이 맞는지는 slots/[slotId]/actions.test.ts가 본다

import { NextRequest } from 'next/server';
import { expect, it, vi } from 'vitest';

import { ok } from '@/lib/result';

const checkSlotHold = vi.hoisted(() => vi.fn());
vi.mock('@/app/(customer)/(tabs)/slots/[slotId]/actions', () => ({ checkSlotHold }));

const { GET } = await import('./route');

it('주소의 매물 번호로 묻고 답을 그대로 준다. 답을 기억해 두지 못하게 한다', async () => {
  checkSlotHold.mockResolvedValue(ok('waiting'));
  const response = await GET(new NextRequest('https://toori.kr/api/holds/slot?slotId=s-1'));
  expect(await response.json()).toEqual({ ok: true, data: 'waiting' });
  expect(response.headers.get('Cache-Control')).toBe('no-store');
  await GET(new NextRequest('https://toori.kr/api/holds/slot'));
  expect(checkSlotHold.mock.calls).toEqual([['s-1'], [null]]);
});
