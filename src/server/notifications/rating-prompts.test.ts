// 이용 만족도 별점 묻기 (C-508, #691). 문구·주소, 예약마다 한 번(dedupe_key), 실패해도 나머지는 보내는지 본다.
// 고르기와 보내기는 가짜다. 어떤 예약을 고르는지는 rating-prompt-store.db.test.ts가 실제 DB로 본다.

import { beforeEach, describe, expect, it, vi } from 'vitest';

const NOW = new Date('2026-11-01T12:00:00+09:00');
const state = vi.hoisted(() => ({
  due: [] as unknown[],
  sent: [] as unknown[],
  failFor: null as string | null,
  readInput: null as unknown,
}));

vi.mock('./rating-prompt-store', async (original) => ({
  ...(await original<typeof import('./rating-prompt-store')>()),
  readDueRatingPrompts: async (_db: unknown, input: unknown) => {
    state.readInput = input;
    return state.due;
  },
}));
vi.mock('./notify', () => ({
  notify: async (_db: unknown, input: { userId: string }) => {
    if (input.userId === state.failFor) throw new Error('보내기 실패');
    state.sent.push(input);
  },
}));

const { ratingPromptMessage, sendRatingPrompts } = await import('./rating-prompts');

const prompt = (n: number) => ({
  reservationId: `00000000-0000-4000-8000-00000000000${n}`,
  customerUserId: `user-${n}`,
  shopName: `샵 ${n}`,
});

beforeEach(() => {
  state.due = [];
  state.sent = [];
  state.failFor = null;
  state.readInput = null;
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

describe('별점 묻기', () => {
  it('문구는 "오늘 이용하신 서비스는 어떠셨어요?", 누르면 내 예약 상세', () => {
    expect(ratingPromptMessage(prompt(1))).toEqual({
      title: '오늘 이용하신 서비스는 어떠셨어요?',
      body: '샵 1 · 별점을 남겨 주세요',
      url: '/reservations/00000000-0000-4000-8000-000000000001',
    });
  });

  it('고른 예약마다 고객 계정에 한 번만 가게 보내고, 한 건이 실패해도 나머지는 보낸다', async () => {
    state.due = [prompt(1), prompt(2), prompt(3)];
    state.failFor = 'user-2';
    expect(await sendRatingPrompts('db' as never, NOW)).toEqual({ due: 3, failed: 1 });
    expect(state.readInput).toEqual({ now: NOW, limit: 200 });
    expect(state.sent).toEqual([
      {
        userId: 'user-1',
        accountType: 'customer',
        event: 'reservation.rating_prompt',
        dedupeKey: 'reservation.rating_prompt:customer:00000000-0000-4000-8000-000000000001',
        ...ratingPromptMessage(prompt(1)),
      },
      expect.objectContaining({
        userId: 'user-3',
        dedupeKey: 'reservation.rating_prompt:customer:00000000-0000-4000-8000-000000000003',
      }),
    ]);
  });

  it('물을 예약이 없으면 0건', async () => {
    expect(await sendRatingPrompts('db' as never, NOW)).toEqual({ due: 0, failed: 0 });
  });
});
