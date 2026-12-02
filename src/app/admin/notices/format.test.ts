// 운영자 공지 화면(A-107)의 이름표와 주소.

import { describe, expect, it } from 'vitest';

import { NOTICE_AUDIENCE_LABELS, noticeBannerStateLabel, noticesHref } from './format';

describe('운영자 공지 화면 이름표', () => {
  it('대상 이름표는 전체·고객만·원장님만이다', () => {
    expect(NOTICE_AUDIENCE_LABELS).toEqual({ all: '전체', customer: '고객만', owner: '원장님만' });
  });

  it('띠는 끝나는 때 전이면 보이는 중, 그때부터 끝남이다', () => {
    const endsAt = new Date('2026-12-08T03:00:00Z');
    expect(noticeBannerStateLabel({ bannerEndsAt: endsAt }, new Date('2026-12-08T02:59:59Z'))).toBe(
      '띠 보이는 중',
    );
    expect(noticeBannerStateLabel({ bannerEndsAt: endsAt }, endsAt)).toBe('띠 끝남');
  });

  it('목록 주소는 1쪽이면 쪽 번호를 뺀다', () => {
    expect(noticesHref()).toBe('/admin/notices');
    expect(noticesHref({ page: 1 })).toBe('/admin/notices');
    expect(noticesHref({ page: 3 })).toBe('/admin/notices?page=3');
  });
});
