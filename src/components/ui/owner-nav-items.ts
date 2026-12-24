// 원장님 화면 왼쪽 메뉴에 둘 것(S-415): 역할이 쓸 수 없는 메뉴는 숨긴다(12/17 nnoinn, #880).
// 메뉴를 숨기는 것은 안내일 뿐이고, 화면(ensure…Page)과 서버 함수(require…)가 따로 막는다.
import {
  CalendarDays,
  ChartColumn,
  LayoutDashboard,
  SquarePlus,
  Store,
  UserRound,
  Wallet,
} from 'lucide-react';

import type { SideNavItem } from '@/components/ui/side-nav';
import type { ShopActorRole } from '@/db/schema/members';

/** 메뉴 제목. 초대받은 계정이 지금 어떤 역할로 들어와 있는지 여기서 보인다(디자이너이면서 매니저면 매니저) */
export const OWNER_NAV_TITLES: Record<ShopActorRole, string> = {
  owner: '원장님',
  manager: '매니저',
  designer: '디자이너',
};

export function ownerNavItems(role: ShopActorRole, canCreateSlot: boolean): SideNavItem[] {
  const isOwner = role === 'owner';
  return [
    { href: '/owner', label: '대시보드', icon: LayoutDashboard },
    // 예약 현황 캘린더(S-402). 자주 보는 화면이라 대시보드 바로 아래(11/15 정민석, #23)
    { href: '/owner/schedule', label: '예약 현황', icon: CalendarDays },
    // 디자이너·매니저도 매물을 올리고 매니저는 매장 설정도 다루지만(S-415 권한 표), 그 화면을 아직 열지 않아서 숨긴다.
    // 화면을 여는 PR에서 여기도 같이 연다
    ...(isOwner
      ? [
          {
            href: '/owner/slots/new',
            label: '매물 등록',
            icon: SquarePlus,
            locked: !canCreateSlot,
            lockedReason: '입점 승인 후에 등록할 수 있어요',
          },
          { href: '/owner/settings', label: '매장 설정', icon: Store },
        ]
      : []),
    // 로그인 계정, 이 기기 알림(O12), 고객센터, 로그아웃(#307)
    { href: '/owner/account', label: '내 계정', icon: UserRound },
    // 정산 내역(O15, S-502)과 월별 통계(S-504)는 원장님에게만 보인다(12/8 nnoinn).
    // 통계는 달력으로 날마다 거래와 살린 시간을 본다. 대시보드는 가볍게 두려고 따로 뺐다(11/20 정민석)
    ...(isOwner
      ? [
          { href: '/owner/settlements', label: '정산', icon: Wallet },
          { href: '/owner/stats', label: '통계', icon: ChartColumn },
        ]
      : []),
  ];
}
