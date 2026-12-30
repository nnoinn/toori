// 한 시술 매물을 올리려는 시간에 이미 있는 매물을 보는 규칙(S-110, #615). ② 시간 화면과 서버 확인(slot-draft-store.ts)이 같이 쓴다.
// 겹치는 시간에도 올릴 수 있고, 같은 묶음(디자이너가 같거나 한쪽이라도 정하지 않음)이면 하나가 예약될 때 나머지가 저절로 마감된다.
// 막는 것은 둘뿐이다: 같은 묶음의 예약이 있는 시간, 같은 서비스를 같은 시작 시각에 또 올리기.
// 저장할 때 DB도 같은 것을 막는다(slots_same_time_reserved, slots_same_menu_start_unique)

import { formatEndTime, formatKstTime } from '@/lib/time';
import { sameDesignerGroup } from '@/server/slot-windows/starts';

import { rangesOverlap, type TimeRange } from './slot-time';

/** 이미 올린 매물 하나(게시예정·게시중·예약됨) 또는 시간대 하나(게시예정·게시중) */
export type BusyItem = TimeRange & {
  /** 한 시술 매물 / 시간대 / 시간대 안에서 손님이 골라 만들어진 매물 */
  kind: 'slot' | 'window' | 'window_slot';
  /** 예약됐는지. 시간대는 늘 false */
  reserved: boolean;
  /** 매물의 메뉴와 이름. 시간대는 null */
  menuId: string | null;
  name: string | null;
  /** 매물의 디자이너, 시간대면 담은 서비스마다의 디자이너. null이면 '정하지 않음' */
  designerIds: readonly (string | null)[];
};

/** 올리려는 매물 */
export type SlotAttempt = TimeRange & { menuId: string; designerId: string | null };

/** 그 시각에 올릴 수 없는 이유 */
export type StartProblem = 'reserved' | 'same_menu';

/** 안내에 이름까지 적는 매물 수. 나머지는 '외 N개' */
const NAMED_ITEMS = 3;

const sameGroup = (attempt: SlotAttempt, item: BusyItem) =>
  rangesOverlap(attempt, item) &&
  item.designerIds.some((id) => sameDesignerGroup(id, attempt.designerId));

/** 그 시각에 올릴 수 없으면 이유, 올릴 수 있으면 null */
export function startProblem(attempt: SlotAttempt, busy: readonly BusyItem[]): StartProblem | null {
  if (busy.some((item) => item.reserved && sameGroup(attempt, item))) return 'reserved';
  const sameMenu = busy.some(
    (item) =>
      item.kind === 'slot' &&
      item.menuId === attempt.menuId &&
      item.start.getTime() === attempt.start.getTime(),
  );
  return sameMenu ? 'same_menu' : null;
}

/** 올리면 같은 시간으로 묶이는 판매 전 매물과 시간대. 하나가 예약되면 겹치는 나머지는 마감된다 */
export function sharedItems(attempt: SlotAttempt, busy: readonly BusyItem[]): BusyItem[] {
  return busy.filter(
    (item) => item.kind !== 'window_slot' && !item.reserved && sameGroup(attempt, item),
  );
}

/** 안내에 적는 매물 이름과 시각. 많으면 앞의 몇 개만 적고 나머지는 '외 N개' */
export function itemNames(items: readonly BusyItem[]): string {
  const named = items
    .slice(0, NAMED_ITEMS)
    .map(
      (item) =>
        `${item.name ?? '시간대 매물'} ${formatKstTime(item.start)}~${formatEndTime(item.start, item.end)}`,
    )
    .join(', ');
  return items.length > NAMED_ITEMS ? `${named} 외 ${items.length - NAMED_ITEMS}개` : named;
}

/** 같이 묶이는 매물(shared)이 무엇이고 어떻게 되는지. designerIds는 올리려는 서비스의 디자이너 */
export function sharedText(
  shared: readonly BusyItem[],
  designerIds: readonly (string | null)[],
): string {
  // 같은 디자이너라서가 아니라, 한쪽이 디자이너를 정하지 않아서 묶인 것이 있는지
  const blank = shared.some((item) => !designerIds.some((id) => item.designerIds.includes(id)));
  return [
    `이 시간에 이미 올린 매물이 있어요: ${itemNames(shared)}.`,
    '하나가 예약되면 겹치는 시간은 저절로 마감돼요.',
    ...(blank ? ['디자이너를 정하지 않은 서비스는 모든 디자이너와 묶여요.'] : []),
  ].join(' ');
}

/** 고른 시각이 이미 올린 매물과 묶이면 무엇과 묶이고 어떻게 되는지. 묶이지 않으면 null */
export function sharedNote(attempt: SlotAttempt, busy: readonly BusyItem[]): string | null {
  const shared = sharedItems(attempt, busy);
  return shared.length > 0 ? sharedText(shared, [attempt.designerId]) : null;
}
