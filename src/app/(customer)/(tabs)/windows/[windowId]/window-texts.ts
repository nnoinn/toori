// 시간대 상세(#308)의 서비스·시작 시각 고르기 함수. 화면과 서버 어디서나 쓴다.
// 시간대 범위 글자는 목록 카드와 같이 쓰려고 @/features/map/slot-list/window-range에 둔다.

import type { DesignerProfile } from '@/features/designer-profile/types';
import { BOOKING_CLOSE_MINUTES, bookingCutoff } from '@/server/policy';
import type { SlotWindowMenu, WindowStart } from '@/server/slot-windows';

/** 디자이너 이름이 없는 서비스 묶음의 제목(12/2 정찬형: 이름 있는 묶음들 다음, 맨 아래) */
export const UNASSIGNED_DESIGNER_TITLE = '디자이너 지정 없음';

/** 서비스 묶음 하나. designerName이 null이면 디자이너 이름이 없는 서비스들이다 */
export type WindowMenuGroup = { designerName: string | null; menus: SlotWindowMenu[] };

/**
 * 묶음 디자이너의 프로필(C-312). 묶음 첫 서비스의 디자이너가 샵의 보이는 디자이너면 그 프로필이고,
 * 숨긴 디자이너(목록에 없다)나 이름 없는 묶음('정하지 않음')이면 null이라 이름만(또는 제목 없이) 보인다
 */
export function groupDesignerProfile(
  group: WindowMenuGroup,
  designers: readonly DesignerProfile[],
): DesignerProfile | null {
  const designerId = group.menus[0]?.designerId;
  if (!group.designerName || !designerId) return null;
  // 이름이 같은 다른 디자이너의 서비스가 한 묶음에 섞이면(드묾) 누구의 창인지 알 수 없어 이름만 보인다
  if (group.menus.some((item) => item.designerId !== designerId)) return null;
  return designers.find((designer) => designer.designerId === designerId) ?? null;
}

/**
 * 시간대 상세의 서비스를 디자이너별로 묶는다(S-110, 11/29 공지). 디자이너는 서비스 순서대로 처음 나온 차례이고, 묶음 안 서비스도
 * 받은 순서 그대로다. 이름이 없는 서비스는 맨 아래 한 묶음이다(12/2 정찬형). 이름이 있는 서비스가 하나도 없으면(1인 샵 등)
 * 이름 없는 한 묶음만 나오고, 화면은 지금처럼 제목 없이 보여 준다(windowMenuGroupTitle)
 */
export function windowMenuGroups(menus: readonly SlotWindowMenu[]): WindowMenuGroup[] {
  const named = new Map<string, SlotWindowMenu[]>();
  const unnamed: SlotWindowMenu[] = [];
  for (const menu of menus) {
    if (menu.designerName)
      named.set(menu.designerName, [...(named.get(menu.designerName) ?? []), menu]);
    else unnamed.push(menu);
  }
  const groups: WindowMenuGroup[] = [...named].map(([designerName, items]) => ({
    designerName,
    menus: items,
  }));
  if (unnamed.length > 0) groups.push({ designerName: null, menus: unnamed });
  return groups;
}

/**
 * 묶음 제목: 원장님이 적은 이름 그대로("지수", '디자이너'를 붙이지 않는다, 12/2 nnoinn), 이름 없는 묶음은 "디자이너 지정 없음".
 * 이름 있는 묶음이 하나도 없으면 제목을 달지 않는다(null)
 */
export function windowMenuGroupTitle(
  group: WindowMenuGroup,
  groups: readonly WindowMenuGroup[],
): string | null {
  if (group.designerName) return group.designerName;
  return groups.some((other) => other.designerName) ? UNASSIGNED_DESIGNER_TITLE : null;
}

/** 처음 열 때 골라 둘 서비스: 지금 시작할 수 있는 시각이 있는 첫 서비스. 없으면 null */
export function firstOpenMenuId(menus: SlotWindowMenu[]): string | null {
  return menus.find((menu) => menu.starts.length > 0)?.menuId ?? null;
}

/**
 * 고른 서비스·시작 시각이 지금도 있는지 보고 남은 것만 돌려준다.
 * [예약하기]가 실패해 화면을 다시 불러오면 그 시각이 사라질 수 있어서, 고른 값을 그대로 믿지 않는다
 */
export function resolvePick(
  menus: SlotWindowMenu[],
  pick: { menuId: string | null; startAt: string | null },
): { menu: SlotWindowMenu | null; start: WindowStart | null } {
  const menu = menus.find((item) => item.menuId === pick.menuId) ?? null;
  const start = menu?.starts.find((item) => item.startAt === pick.startAt) ?? null;
  return { menu, start };
}

/**
 * 지금 시각으로 다시 본 서비스들. 화면을 열어 둔 사이 시작까지 20분이 안 남게 된 시각을 뺀다(딱 20분 남은 시각도, HOLD-15).
 * 서버가 준 시각(starts)은 화면을 연 순간의 것이다
 */
export function openMenusAt(menus: SlotWindowMenu[], now: Date): SlotWindowMenu[] {
  const cutoff = bookingCutoff(now).getTime();
  return menus.map((menu) => ({
    ...menu,
    starts: menu.starts.filter((start) => Date.parse(start.startAt) > cutoff),
  }));
}

/**
 * 골라 둔 시각이 빠졌으면 그 이유. 갑자기 사라진 것으로 보이지 않게 [예약하기] 아래에 보여 준다. 아니면 null.
 * 화면을 열어 둔 사이 시작 20분 전이 지났거나(openMenusAt), 저절로 새로 읽은 목록에 그 시각이 없을 때다(hold-watcher.tsx)
 */
export function closedPickNotice(
  menus: SlotWindowMenu[],
  openMenus: SlotWindowMenu[],
  pick: { menuId: string | null; startAt: string | null },
): string | null {
  if (!pick.startAt || resolvePick(openMenus, pick).start) return null;
  return resolvePick(menus, pick).start
    ? `고른 시각은 시작 ${BOOKING_CLOSE_MINUTES}분 전이 지나서 예약할 수 없어요`
    : '고른 시각은 지금 예약할 수 없어요. 다른 시각을 골라 주세요';
}

/**
 * [예약하기] 자리의 문구. 다 고르기 전에는 무엇을 골라야 하는지 알려 주고 누를 수 없다. 누를 수 있으면 null.
 * 서비스 점검으로 새 홀딩을 막는 동안은 다 골라도 예약할 수 없어서 점검 문구(getHoldPauseLabel)를 먼저 보여 준다(A-117, #919)
 */
export function reserveHint(
  menu: SlotWindowMenu | null,
  start: WindowStart | null,
  holdPauseLabel: string | null = null,
): string | null {
  if (holdPauseLabel) return holdPauseLabel;
  if (!menu) return '서비스를 골라 주세요';
  if (menu.starts.length === 0) return '이 서비스는 지금 고를 수 있는 시각이 없어요';
  if (!start) return '시작 시각을 골라 주세요';
  return null;
}
