// 매니저·디자이너가 보는 메뉴 표에 적을 것 (S-415, 12/25 nnoinn, #1034). 원장님이 권한을 주기 전에 무엇이 보이게 되는지 알려 준다.
// 메뉴 이름과 누구에게 보이는지는 화면이 쓰는 목록(ownerNavItems, settingsSections)에서 읽는다. 메뉴나 권한이 바뀌면 표도 같이 바뀐다.
// 여기서 정하는 것은 보이는 메뉴에서 샵 전체를 다루는지, 자기 것만 다루는지뿐이다. 새 메뉴를 만들면 SCOPES에 한 줄 더한다(없으면 테스트가 실패한다)
import { OWNER_NAV_TITLES, ownerNavItems } from '@/components/ui/owner-nav-items';
import type { ShopActorRole } from '@/db/schema/members';

import { settingsSections } from '../sections';

/** 표의 칸 순서 */
export const ROLE_MENU_ROLES: readonly ShopActorRole[] = ['owner', 'manager', 'designer'];

export const ROLE_MENU_TEXTS = {
  title: '매니저·디자이너가 보는 메뉴',
  description: '권한을 주면 그 계정에 이 메뉴들이 보여요.',
  menu: '메뉴',
  roles: OWNER_NAV_TITLES,
  ownerOnlyTitle: '원장님만 할 수 있어요',
  ownerOnly: ['업종 바꾸기', '초대·내보내기', '매니저 주기·빼기', '샵 탈퇴'],
} as const;

const SHOP = '샵 전체';
const OWN = '자기 것만';
const HIDDEN = '안 보여요';

type Scope = typeof SHOP | typeof OWN;
type Scopes = Partial<Record<ShopActorRole, Scope>>;

const BY_DESIGNER: Scopes = { owner: SHOP, manager: SHOP, designer: OWN };
const BY_MANAGER: Scopes = { owner: SHOP, manager: SHOP };
const BY_OWNER: Scopes = { owner: SHOP };

/** 메뉴 주소 → 그 메뉴가 보이는 역할이 다루는 범위(S-415 권한 표) */
const SCOPES: Record<string, Scopes> = {
  '/owner': BY_DESIGNER,
  '/owner/schedule': BY_DESIGNER,
  '/owner/slots/new': BY_DESIGNER,
  '/owner/settings/shop': BY_MANAGER,
  '/owner/settings/menu': BY_MANAGER,
  '/owner/settings/designers': BY_MANAGER,
  '/owner/settings/images': BY_MANAGER,
  '/owner/settings/business': BY_OWNER,
  '/owner/settings/payout': BY_OWNER,
  // 로그인 계정과 이 기기 알림이라 누구나 자기 것만 본다
  '/owner/account': { owner: OWN, manager: OWN, designer: OWN },
  '/owner/settlements': BY_OWNER,
  '/owner/stats': BY_OWNER,
};

export type RoleMenuRow = {
  href: string;
  label: string;
  /** '-'는 설명을 아직 적지 않은 메뉴. 테스트가 막는다 */
  cells: Record<ShopActorRole, Scope | typeof HIDDEN | '-'>;
};

/** 그 역할에게 보이는 메뉴. 매장 설정 자리에는 그 안의 항목을 하나씩 놓는다 */
function visibleMenus(role: ShopActorRole): { href: string; label: string }[] {
  // 입점 승인 전 잠금은 역할과 상관없어서 풀린 것으로 본다
  return ownerNavItems(role, true).flatMap((item) =>
    item.href === '/owner/settings'
      ? settingsSections(role).map(({ href, title }) => ({ href, label: title }))
      : [{ href: item.href, label: item.label }],
  );
}

/** 표의 줄. 원장님에게는 모든 메뉴가 보이므로 원장님 메뉴를 줄로 쓴다 */
export function roleMenuRows(): RoleMenuRow[] {
  const visible = new Map(
    ROLE_MENU_ROLES.map((role) => [role, new Set(visibleMenus(role).map((menu) => menu.href))]),
  );
  const cell = (href: string, role: ShopActorRole) =>
    visible.get(role)?.has(href) ? (SCOPES[href]?.[role] ?? '-') : HIDDEN;
  return visibleMenus('owner').map(({ href, label }) => ({
    href,
    label,
    cells: {
      owner: cell(href, 'owner'),
      manager: cell(href, 'manager'),
      designer: cell(href, 'designer'),
    },
  }));
}
