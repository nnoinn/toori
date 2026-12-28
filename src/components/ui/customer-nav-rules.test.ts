import { describe, expect, it } from 'vitest';

import { activeNavHref, CUSTOMER_NAV } from './customer-nav-rules';

// 고객 메뉴 (C-213, 12/23 nnoinn: 폰은 지도를 아래 메뉴의 홈 오른쪽으로)

describe('고객 메뉴 항목', () => {
  it('폰 아래 메뉴는 홈·지도·내 예약·내 정보 차례다', () => {
    expect(CUSTOMER_NAV.bottom.map(({ label }) => label)).toEqual([
      '홈',
      '지도',
      '내 예약',
      '내 정보',
    ]);
  });

  it('PC 위쪽 메뉴에는 지도가 없다', () => {
    expect(CUSTOMER_NAV.top.map(({ label }) => label)).toEqual(['홈', '내 예약', '내 정보']);
  });
});

describe('지금 화면 표시', () => {
  const bottom = (pathname: string) => activeNavHref(CUSTOMER_NAV.bottom, pathname);
  const top = (pathname: string) => activeNavHref(CUSTOMER_NAV.top, pathname);

  it('폰에서 지도를 보면 홈이 아니라 지도만 표시한다', () => {
    expect(bottom('/home/map')).toBe('/home/map');
    // 메뉴에 놓인 차례와는 상관없다
    expect(activeNavHref([{ href: '/home/map' }, { href: '/home' }], '/home/map')).toBe(
      '/home/map',
    );
  });

  it('지도가 메뉴에 없는 PC에서는 지도 화면도 홈으로 표시한다', () => {
    expect(top('/home/map')).toBe('/home');
  });

  it('홈 아래의 다른 화면(매물 목록·관심)은 홈으로 표시한다', () => {
    for (const pathname of ['/home', '/home/list', '/home/favorites']) {
      expect(bottom(pathname)).toBe('/home');
    }
  });

  it('내 예약 상세는 내 예약, 내 정보 아래 화면은 내 정보로 표시하고, 메뉴에 없는 화면은 아무것도 표시하지 않는다', () => {
    expect(bottom('/reservations/1')).toBe('/reservations');
    expect(bottom('/me')).toBe('/me');
    expect(bottom('/me/alert-conditions')).toBe('/me');
    expect(bottom('/slots/1')).toBeNull();
    // 앞 글자만 같은 주소는 다른 화면이다
    expect(bottom('/menu')).toBeNull();
  });
});
