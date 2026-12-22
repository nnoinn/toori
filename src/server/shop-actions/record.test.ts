// 샵 작업 기록 한 줄의 값(S-415, MEMBER-18). DB 없이 넣는 값만 본다. 실제 저장과 같은 트랜잭션인지는 shop-actions.db.test.ts가 본다

import { expect, it, vi } from 'vitest';

import { shopActions } from '@/db/schema';

import { recordShopActions } from './record';

function fakeTx() {
  const values = vi.fn(async () => {});
  const insert = vi.fn(() => ({ values }));
  return { tx: { insert } as unknown as Parameters<typeof recordShopActions>[0], insert, values };
}

const MANAGER = { shopId: 'shop-1', ownerId: 'owner-2', role: 'manager' } as const;

it('한 사람과 그때 역할, 작업 이름으로 정해지는 대상 종류를 대상마다 한 줄씩 넣는다. 요약이 없으면 빈 객체다', async () => {
  const { tx, insert, values } = fakeTx();
  await recordShopActions(tx, MANAGER, [
    { action: 'window.close', targetId: 'window-1', detail: { reason: 'mistake' } },
    { action: 'member.leave', targetId: 'member-1' },
  ]);
  expect(insert).toHaveBeenCalledWith(shopActions);
  const actor = { shopId: 'shop-1', actorOwnerId: 'owner-2', actorRole: 'manager' };
  expect(values.mock.calls).toEqual([
    [
      [
        {
          ...actor,
          action: 'window.close',
          targetType: 'slot_window',
          targetId: 'window-1',
          detail: { reason: 'mistake' },
        },
        {
          ...actor,
          action: 'member.leave',
          targetType: 'shop_member',
          targetId: 'member-1',
          detail: {},
        },
      ],
    ],
  ]);
});

it('한 일이 없으면 아무것도 넣지 않는다', async () => {
  const { tx, insert } = fakeTx();
  await recordShopActions(tx, MANAGER, []);
  expect(insert).not.toHaveBeenCalled();
});
