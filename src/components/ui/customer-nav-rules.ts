// 고객 화면 메뉴의 항목과 '지금 화면' 표시 규칙. 폰은 아래 메뉴(bottom), PC(md 이상)는 위쪽 메뉴(top).
import { CUSTOMER_HOME } from '@/server/auth/paths';

export type CustomerNavKey = 'home' | 'map' | 'reservations' | 'me';
type CustomerNavItem = { key: CustomerNavKey; label: string; href: string };

const HOME: CustomerNavItem = { key: 'home', label: '홈', href: CUSTOMER_HOME };
/** 폰 아래 메뉴에만 둔다(12/23 nnoinn). PC는 홈의 바로가기와 오른쪽 지도 상자로 간다 */
const MAP: CustomerNavItem = { key: 'map', label: '지도', href: `${CUSTOMER_HOME}/map` };
const RESERVATIONS: CustomerNavItem = {
  key: 'reservations',
  label: '내 예약',
  href: '/reservations',
};
const ME: CustomerNavItem = { key: 'me', label: '내 정보', href: '/me' };

export const CUSTOMER_NAV: Record<'bottom' | 'top', readonly CustomerNavItem[]> = {
  bottom: [HOME, MAP, RESERVATIONS, ME],
  top: [HOME, RESERVATIONS, ME],
};

/**
 * 지금 화면에 해당하는 메뉴의 주소. 메뉴에 없는 화면이면 null.
 * 지도(/home/map)는 홈(/home) 아래 주소라 둘 다 맞으므로, 더 긴 주소(지도)만 고른다
 */
export function activeNavHref(
  items: readonly Pick<CustomerNavItem, 'href'>[],
  pathname: string,
): string | null {
  return items.reduce<string | null>((longest, { href }) => {
    const matches = pathname === href || pathname.startsWith(`${href}/`);
    return matches && href.length > (longest?.length ?? 0) ? href : longest;
  }, null);
}
