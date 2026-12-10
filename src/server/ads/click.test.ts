// 광고 누르기(A-110, 연결 27). 누른 수를 세는 때와 보내는 곳을 본다. DB는 가짜다(실제 DB로 세는 것은 store.db.test.ts).
// 기댓값의 근거: #751(누른 수를 1 더하고 운영자가 넣은 https 주소로), 12/10 기본값(끝났거나 꺼진 광고는 세지 않고 첫 화면으로)

import { beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({
  ad: null as null | {
    audience: 'customer' | 'owner';
    linkUrl: string;
    enabled: boolean;
    startsAt: Date;
    endsAt: Date;
  },
  reads: [] as string[],
  clicks: [] as { adId: string; now: Date }[],
}));

vi.mock('@/db', () => ({ getDb: () => 'db' }));
vi.mock('./store', () => ({
  readAdClickTarget: async (_db: unknown, adId: string) => {
    state.reads.push(adId);
    return state.ad;
  },
  addAdClick: async (_db: unknown, input: { adId: string; now: Date }) => {
    state.clicks.push(input);
  },
}));

const { followAdClick } = await import('./click');

const AD_ID = '00000000-0000-4000-8000-000000000001';
const NOW = new Date('2099-01-02T00:00:00Z');

beforeEach(() => {
  state.ad = {
    audience: 'customer',
    linkUrl: 'https://example.com/event',
    enabled: true,
    startsAt: new Date('2099-01-01T00:00:00Z'),
    endsAt: new Date('2099-01-08T00:00:00Z'),
  };
  state.reads = [];
  state.clicks = [];
});

describe('followAdClick', () => {
  it('지금 보일 광고면 누른 수를 1 더하고 광고 주소로 보낸다', async () => {
    expect(await followAdClick(AD_ID, NOW)).toBe('https://example.com/event');
    expect(state.clicks).toEqual([{ adId: AD_ID, now: NOW }]);
  });

  it('끝난 원장님 광고는 세지 않고 /owner로 보낸다', async () => {
    state.ad = { ...state.ad!, audience: 'owner', endsAt: NOW };
    expect(await followAdClick(AD_ID, NOW)).toBe('/owner');
    expect(state.clicks).toEqual([]);
  });

  it('없는 광고는 세지 않고 /로 보낸다', async () => {
    state.ad = null;
    expect(await followAdClick(AD_ID, NOW)).toBe('/');
    expect(state.clicks).toEqual([]);
  });

  it('uuid 모양이 아니면 DB에 묻지 않고 /로 보낸다', async () => {
    expect(await followAdClick('not-a-uuid', NOW)).toBe('/');
    expect(state.reads).toEqual([]);
    expect(state.clicks).toEqual([]);
  });
});
