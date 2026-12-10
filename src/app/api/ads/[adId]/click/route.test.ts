// 광고를 누르면 오는 주소(A-110, 연결 27). followAdClick이 정한 곳으로 보내고, 저장해 두지 못하게 하는지 본다.

import { NextRequest } from 'next/server';
import { describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({ asked: [] as string[], to: '/' }));

vi.mock('@/server/ads/click', () => ({
  followAdClick: async (adId: string) => {
    state.asked.push(adId);
    return state.to;
  },
}));

const { GET } = await import('./route');

function call(adId: string) {
  return GET(new NextRequest(`https://toori.test/api/ads/${adId}/click`), {
    params: Promise.resolve({ adId }),
  });
}

describe('GET /api/ads/[adId]/click', () => {
  it('광고 주소로 보낸다(302, 저장 안 함)', async () => {
    state.to = 'https://example.com/event';
    const response = await call('a1');
    expect(state.asked).toContain('a1');
    expect(response.status).toBe(302);
    expect(response.headers.get('Location')).toBe('https://example.com/event');
    expect(response.headers.get('Cache-Control')).toBe('no-store');
  });

  it('첫 화면 경로는 같은 사이트 주소로 바꿔 보낸다', async () => {
    state.to = '/owner';
    const response = await call('a2');
    expect(response.headers.get('Location')).toBe('https://toori.test/owner');
  });
});
