// 샵 프로필 메뉴판(C-309, 12/19 회의 #932)의 규칙. 그리는 부분은 shop-menu-board.tsx다.
// - 보이는 메뉴를 서비스 종류별로 묶는다. 종류 순서는 정책값 SERVICE_TYPES_BY_CATEGORY 순서, 종류 안은 받은 순서(원장님이 정한 순서) 그대로
// - 메뉴가 없는 종류는 묶음이 없다
// - 종류를 넘기지 않은 메뉴(원장님 샵 정보 미리보기가 아직 종류를 싣지 않는다)는 제목 없는 묶음 하나로 맨 아래에 둔다
// 화면('use client')인 원장님 미리보기도 거쳐 오므로 정책은 catalog에서 바로 가져온다(DB 코드 없음)

import type { ExtraOption } from '@/db/schema/shops';
import { SERVICE_TYPE_KEYS, serviceTypeLabel } from '@/server/policy/catalog';

import type { ShopMenuItem } from '@/app/(customer)/(tabs)/shops/[shopId]/types';
import { EXTRA_OPTIONS_TITLE } from '@/app/(customer)/(tabs)/slots/[slotId]/extra-options';

/** 메뉴판의 종류 묶음 하나 */
export type MenuBoardGroup = {
  /** 서비스 종류 key. 종류를 넘기지 않은 메뉴 묶음은 null */
  serviceType: string | null;
  /** 묶음 제목(종류 이름, 예: "커트"). 종류를 넘기지 않은 메뉴 묶음은 제목이 없다(null) */
  label: string | null;
  menus: ShopMenuItem[];
};

// 정책 목록에 없는 종류(DB 값 제한이 막아서 보통 없다)는 아는 종류 뒤에 처음 나온 차례로, 종류를 모르는 묶음은 맨 아래에
const UNKNOWN_TYPE_RANK = SERVICE_TYPE_KEYS.length;
const NO_TYPE_RANK = UNKNOWN_TYPE_RANK + 1;

function typeRank(serviceType: string | null): number {
  if (serviceType === null) return NO_TYPE_RANK;
  const index = (SERVICE_TYPE_KEYS as readonly string[]).indexOf(serviceType);
  return index === -1 ? UNKNOWN_TYPE_RANK : index;
}

/** 메뉴판 묶음: 종류 순서(정책 목록)대로, 종류 안은 받은 순서 그대로. 메뉴가 없으면 빈 목록 */
export function menuBoardGroups(menus: readonly ShopMenuItem[]): MenuBoardGroup[] {
  const byType = new Map<string | null, ShopMenuItem[]>();
  for (const menu of menus) {
    const serviceType = menu.serviceType ?? null;
    const group = byType.get(serviceType);
    if (group) group.push(menu);
    else byType.set(serviceType, [menu]);
  }
  // Map은 처음 나온 차례를 지키고 sort는 같은 순위끼리 차례를 바꾸지 않는다
  return [...byType]
    .sort(([a], [b]) => typeRank(a) - typeRank(b))
    .map(([serviceType, group]) => ({
      serviceType,
      label: serviceType === null ? null : serviceTypeLabel(serviceType),
      menus: group,
    }));
}

/** 메뉴 한 줄의 접힌 옵션 제목. 예: "추가 요금 옵션 2개". 옵션이 없으면 null(접는 칸을 두지 않는다) */
export function menuOptionsSummary(options: readonly ExtraOption[] | undefined): string | null {
  const count = options?.length ?? 0;
  return count > 0 ? `${EXTRA_OPTIONS_TITLE} ${count}개` : null;
}
