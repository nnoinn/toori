// 화면 위 띠 자리(A-107·A-117): 점검 배너와 공지 띠 중 하나만 그린다.

import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { MaintenanceBannerView } from '@/server/maintenance';

const state = vi.hoisted(() => ({
  maintenance: null as MaintenanceBannerView | null,
  notice: null as unknown,
  broken: [] as ('maintenance' | 'notice')[],
}));

vi.mock('next/navigation', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/navigation')>()),
  usePathname: () => '/home',
  useRouter: () => ({ refresh() {} }),
}));
vi.mock('server-only', () => ({}));
vi.mock('@/server/maintenance', () => ({
  getMaintenanceBanner: async () => {
    if (state.broken.includes('maintenance')) throw new Error('점검을 못 읽음');
    return state.maintenance;
  },
}));
vi.mock('@/server/notices', () => ({
  getBannerNotice: async () => {
    if (state.broken.includes('notice')) throw new Error('공지를 못 읽음');
    return state.notice;
  },
}));

const { NoticeBannerSlot } = await import('./notice-banner-slot');

const NOTICE = { id: 'n1', title: '연휴 운영 안내', href: '/notices/n1' };
const maintenance = (text: string): MaintenanceBannerView => ({
  text,
  serverNow: '2026-12-19T17:00:00.000Z',
  refreshAt: '2026-12-19T19:00:00.000Z',
});
const html = async (bleed?: 'right') =>
  renderToStaticMarkup(await NoticeBannerSlot({ account: 'customer', bleed }));

beforeEach(() => {
  state.maintenance = null;
  state.notice = null;
  state.broken = [];
});

describe('NoticeBannerSlot', () => {
  it('점검이 있으면 공지가 있어도 점검 배너만 보인다. 닫을 수 없다', async () => {
    state.maintenance = maintenance('12/20(일) 02:00~04:00 서비스 점검이 있어요');
    state.notice = NOTICE;
    const shown = await html();
    expect(shown).toContain(state.maintenance.text);
    expect(shown).not.toContain(NOTICE.title);
    expect(shown).not.toContain('<button');
    // 홈이 화면 높이에서 띠만큼 빼는 표시. 하나만 있어야 한다
    expect(shown.match(/data-notice-banner/g)).toHaveLength(1);
  });

  it('점검이 없으면 공지 띠가 그대로 보이고, 둘 다 없으면 아무것도 그리지 않는다', async () => {
    expect(await html()).toBe('');
    state.notice = NOTICE;
    const shown = await html();
    expect(shown).toContain(NOTICE.title);
    expect(shown).toContain('공지 닫기');
    expect(shown.match(/data-notice-banner/g)).toHaveLength(1);
  });

  it('원장님 화면 틀이면 두 띠 모두 바탕을 화면 오른쪽 끝까지 잇는다(#729)', async () => {
    state.notice = NOTICE;
    expect(await html('right')).toContain('border-image');
    expect(await html()).not.toContain('border-image');
    state.maintenance = maintenance('결제 점검 중이에요');
    expect(await html('right')).toContain('border-image');
  });

  it('읽다가 실패하면 그 띠만 빠지고 화면은 그대로 열린다(3-1, 12/24)', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    state.notice = NOTICE;
    state.broken = ['maintenance'];
    expect(await html()).toContain(NOTICE.title);
    state.broken = ['maintenance', 'notice'];
    expect(await html()).toBe('');
    expect(log).toHaveBeenCalledTimes(3);
    log.mockRestore();
  });
});
