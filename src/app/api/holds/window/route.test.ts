// 시간대 상세에서 빠져 있는 시각이 풀렸는지 묻는 주소(SHOW-41·SHOW-56). 주소의 번호들로 서버 함수(checkWindowHolds)를 부르고 그 답을
// 그대로 주는지, 기억해 두지 못하게 하는지 본다. 번호가 맞는 값인지와 답이 맞는지는 windows/[windowId]/actions.test.ts가 본다

import { NextRequest } from 'next/server';
import { expect, it, vi } from 'vitest';

import { ok } from '@/lib/result';

const checkWindowHolds = vi.hoisted(() => vi.fn());
vi.mock('@/app/(customer)/(tabs)/windows/[windowId]/actions', () => ({ checkWindowHolds }));

const { GET } = await import('./route');

const ask = (query: string) => new NextRequest(`https://toori.kr/api/holds/window${query}`);

it('시간대 번호와 쉼표로 이은 매물 번호들로 묻고 답을 그대로 준다. 답을 기억해 두지 못하게 한다', async () => {
  checkWindowHolds.mockResolvedValue(ok('over'));
  const query = new URLSearchParams({ windowId: 'w-1', payingSlotIds: ['s-1', 's-2'].join() });
  const response = await GET(ask(`?${query}`));
  expect(await response.json()).toEqual({ ok: true, data: 'over' });
  expect(response.headers.get('Cache-Control')).toBe('no-store');
  await GET(ask('?windowId=w-1&payingSlotIds=s-1'));
  await GET(ask(''));
  expect(checkWindowHolds.mock.calls).toEqual([
    [{ windowId: 'w-1', payingSlotIds: ['s-1', 's-2'] }],
    [{ windowId: 'w-1', payingSlotIds: ['s-1'] }],
    [{ windowId: null, payingSlotIds: undefined }],
  ]);
});
