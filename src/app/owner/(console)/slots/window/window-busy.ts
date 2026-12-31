// 시간대를 올리려는 시간에 이미 있는 매물을 보는 규칙 (S-110 2-2, SAME-02, #1034 104번). ①·② 화면과 테스트가 같이 쓴다.
// - 시간대끼리는 같은 묶음(디자이너가 같거나 한쪽이라도 정하지 않음)의 서비스가 들면 겹칠 수 없다. 서버의 findWindowOverlap과 같은 답이다
//   (그 파일은 서버에서만 부를 수 있어서 따로 두고, window-busy.test.ts가 둘을 맞춰 본다)
// - 한 시술 매물과는 겹쳐도 되고, 하나가 예약되면 겹치는 시간이 저절로 마감된다. 이미 예약된 시간은 그 디자이너의 서비스에서 빠진다
// - ①에서는 디자이너를 아직 모르므로, 올릴 수 있는 서비스가 하나도 없는 칸만 잠근다

import { windowOverlapMessage } from '@/server/slot-windows/errors';
import { sameDesignerGroup } from '@/server/slot-windows/starts';

import { type BusyItem, itemNames, sharedText } from '../busy-items';
import { rangesOverlap, type TimeRange } from '../slot-time';

/** 서비스의 디자이너. 둘 다 null이면 '정하지 않음' */
type MenuDesigner = { designerId: string | null; designerName: string | null };

const inGroup = (item: BusyItem, designerId: string | null) =>
  item.designerIds.some((id) => sameDesignerGroup(id, designerId));

const overlapsAny = (item: TimeRange, ranges: readonly TimeRange[]) =>
  ranges.some((range) => rangesOverlap(range, item));

/** 고른 시간에 그 서비스를 담을 수 없으면 무엇과 겹쳤는지, 담을 수 있으면 null */
export function windowConflict(
  menu: MenuDesigner,
  ranges: readonly TimeRange[],
  busy: readonly BusyItem[],
): string | null {
  const taken = busy.filter(
    (item) => item.kind === 'window' && overlapsAny(item, ranges) && inGroup(item, menu.designerId),
  );
  if (taken.length === 0) return null;
  // 같은 디자이너라서 겹친 시간대가 있으면 그 이름으로 알린다
  const same = taken.find(
    (item) => menu.designerId !== null && item.designerIds.includes(menu.designerId),
  );
  const { start, end } = same ?? taken[0];
  return windowOverlapMessage({ start, end, designerName: same ? menu.designerName : null });
}

/** ① 시간표에서 잠글 시간: 어느 서비스도 올릴 수 없는 시간. 모두 시간대나 예약으로 찬 곳이다 */
export function takenRanges(
  menus: readonly MenuDesigner[],
  busy: readonly BusyItem[],
): TimeRange[] {
  const designerIds = [...new Set(menus.map((menu) => menu.designerId))];
  if (designerIds.length === 0) return [];
  const blocking = busy.filter((item) => item.kind === 'window' || item.reserved);
  // 매물이 시작하거나 끝나는 시각마다 나눠서, 조각마다 모든 디자이너가 찼는지 본다
  const edges = [
    ...new Set(blocking.flatMap((item) => [item.start.getTime(), item.end.getTime()])),
  ].sort((a, b) => a - b);
  return edges
    .slice(1)
    .map((end, index) => ({ start: new Date(edges[index]), end: new Date(end) }))
    .filter((range) =>
      designerIds.every((id) =>
        blocking.some((item) => rangesOverlap(item, range) && inGroup(item, id)),
      ),
    );
}

/** ② 고른 서비스가 이미 올린 매물과 묶이면 무엇과 묶이고 어떻게 되는지. 묶이지 않으면 빈 목록 */
export function windowNotes(
  chosen: readonly MenuDesigner[],
  ranges: readonly TimeRange[],
  busy: readonly BusyItem[],
): string[] {
  const designerIds = chosen.map((menu) => menu.designerId);
  const near = busy.filter(
    (item) => overlapsAny(item, ranges) && designerIds.some((id) => inGroup(item, id)),
  );
  const shared = near.filter((item) => item.kind === 'slot' && !item.reserved);
  const reserved = near.filter((item) => item.reserved);
  return [
    ...(shared.length > 0 ? [sharedText(shared, designerIds)] : []),
    ...(reserved.length > 0
      ? [`이미 예약된 시간에는 같은 디자이너의 서비스가 빠져요: ${itemNames(reserved)}.`]
      : []),
  ];
}
