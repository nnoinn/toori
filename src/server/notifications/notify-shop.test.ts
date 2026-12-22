// 샵 알림을 받는 사람마다 한 번씩 보내기 (S-415, 연결 35). 고르기와 보내기는 가짜다.
// 누구를 고르는지와 받는 계정마다 한 줄씩 남는지는 shop-recipients.db.test.ts가 실제 DB로 본다.

import { beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({
  recipients: [] as { userId: string; isOwner: boolean }[],
  targets: [] as unknown[],
  tried: [] as string[],
  sent: [] as unknown[],
  failFor: [] as string[],
}));

vi.mock('./shop-recipients', () => ({
  readShopRecipients: async (_db: unknown, target: unknown) => {
    state.targets.push(target);
    return state.recipients;
  },
}));
vi.mock('./notify', () => ({
  notify: async (_db: unknown, input: { userId: string }) => {
    state.tried.push(input.userId);
    if (state.failFor.includes(input.userId)) throw new Error(`${input.userId} 실패`);
    state.sent.push(input);
  },
}));

const { notifyShop } = await import('./notify-shop');

const db = 'db' as never;
const TARGET = { shopId: 'shop-1', designerIds: ['designer-1'] };
const MESSAGE = {
  event: 'reservation.confirmed',
  dedupeKey: 'reservation.confirmed:owner:r-1',
  title: '새 예약이 들어왔어요',
  body: '커트 · 정산에서 빠져요',
  url: '/owner/reservations/r-1',
};

beforeEach(() => {
  state.recipients = [
    { userId: 'manager', isOwner: false },
    { userId: 'owner', isOwner: true },
    { userId: 'designer', isOwner: false },
  ];
  state.targets = [];
  state.tried = [];
  state.sent = [];
  state.failFor = [];
});

describe('notifyShop', () => {
  it('고른 사람 모두의 원장님 쪽 계정에 같은 알림 키로 한 번씩 보낸다', async () => {
    await notifyShop(db, TARGET, MESSAGE);
    expect(state.targets).toEqual([TARGET]);
    expect(state.sent).toEqual(
      ['manager', 'owner', 'designer'].map((userId) => ({
        userId,
        accountType: 'owner',
        ...MESSAGE,
      })),
    );
  });

  it('서브관리자 문구가 따로 있으면 원장님이 아닌 사람에게만 그 문구로 보낸다', async () => {
    await notifyShop(db, TARGET, { ...MESSAGE, staff: { body: '커트' } });
    const staffMessage = { ...MESSAGE, accountType: 'owner', body: '커트' };
    expect(state.sent).toEqual([
      { ...staffMessage, userId: 'manager' },
      { ...MESSAGE, accountType: 'owner', userId: 'owner' },
      { ...staffMessage, userId: 'designer' },
    ]);
  });

  it('한 사람에게 보내지 못해도 나머지에게 보내고, 부른 쪽이 알게 던진다', async () => {
    state.failFor = ['manager'];
    await expect(notifyShop(db, TARGET, MESSAGE)).rejects.toThrow('manager 실패');
    expect(state.tried).toEqual(['manager', 'owner', 'designer']);
    expect(state.sent).toMatchObject([{ userId: 'owner' }, { userId: 'designer' }]);
  });

  it('받을 사람이 없으면(없는 샵) 보내지 않는다', async () => {
    state.recipients = [];
    await notifyShop(db, TARGET, MESSAGE);
    expect(state.tried).toEqual([]);
  });
});
