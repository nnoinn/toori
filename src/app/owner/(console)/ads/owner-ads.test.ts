import { notFound } from 'next/navigation';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { liveOwnerAdsOrNone } from './owner-ads';

// 원장님 화면 광고 읽기(A-110, AD-11). 광고를 고르는 규칙은 강규민 getLiveAds의 테스트(AD-01)가 보고,
// 여기서는 원장님 자리 이름을 그대로 넘기는지와, 읽다 실패했을 때 대시보드·통계·정산 화면이 멈추지 않고 광고 칸만 빠지는지 본다
const { getLiveAds } = vi.hoisted(() => ({ getLiveAds: vi.fn() }));
vi.mock('@/server/ads', () => ({ getLiveAds }));

afterEach(() => {
  vi.restoreAllMocks();
  getLiveAds.mockReset();
});

describe('원장님 화면 광고 읽기 (A-110)', () => {
  it('대시보드 배너·사장님 혜택 자리에 지금 보일 광고를 받은 순서 그대로 돌려준다', async () => {
    const ads = [
      {
        id: 'ad-1',
        title: '첫째',
        description: null,
        imageUrl: 'https://example.com/1.png',
        clickHref: '/api/ads/ad-1/click',
      },
      {
        id: 'ad-2',
        title: '둘째',
        description: null,
        imageUrl: 'https://example.com/2.png',
        clickHref: '/api/ads/ad-2/click',
      },
    ];
    getLiveAds.mockResolvedValueOnce(ads).mockResolvedValueOnce([]);
    await expect(liveOwnerAdsOrNone('dashboard_banner')).resolves.toEqual(ads);
    await expect(liveOwnerAdsOrNone('owner_benefit')).resolves.toEqual([]);
    expect(getLiveAds.mock.calls).toEqual([['dashboard_banner'], ['owner_benefit']]);
  });

  it('광고를 읽다 실패하면 빈 목록을 돌려줘서 화면은 광고 칸만 빼고 그대로 보인다', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    getLiveAds.mockRejectedValueOnce(new TypeError('연결 실패: 비밀 값'));
    await expect(liveOwnerAdsOrNone('owner_benefit')).resolves.toEqual([]);
    // 기록에는 오류 종류만 남긴다(오류 글에 든 값이 서버 기록에 남지 않게)
    expect(log).toHaveBeenCalledWith('[ads] owner_benefit 광고 조회 실패:', 'TypeError');
  });

  it('Next가 화면 흐름에 쓰는 신호(찾을 수 없음 등)는 삼키지 않고 다시 던진다', async () => {
    const signal = (() => {
      try {
        notFound();
      } catch (error) {
        return error;
      }
    })();
    getLiveAds.mockRejectedValueOnce(signal);
    await expect(liveOwnerAdsOrNone('dashboard_banner')).rejects.toBe(signal);
  });
});
