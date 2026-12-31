// 부분 마감 규칙 (S-210, 연결 22 #707). 다른 곳에서 예약이 들어온 시간을 투리 매물에서 한 번에 내린다.
// 화면('use client')과 서버(미리보기·마감)가 같이 쓰는 계산이라 DB를 부르지 않는다.
// - 걸리는 것: 고른 시간과 겹치는 판매 전(게시예정·게시중) 매물·시간대
// - 디자이너: 아무도 안 고르면 전체. 고르면 그 디자이너(designer_id, S-414)의 매물·서비스, 그리고 디자이너를 정하지 않은 매물·서비스
//   (누가 할지 몰라서 어느 디자이너를 골라도 같이 막힌다. S-110 묶음 규칙과 같다)
// - 한 시술 매물은 통째로 마감한다(사유 '다른 곳 예약'). 손님이 결제 중이거나 예약된 매물은 남긴다(S-206, #385)
// - 시간대는 고른 시간을 시간대 안으로 잘라 그 시간만 디자이너별로 막고 나머지는 그대로 판다.
//   시간대 전체 시간이 덮이고 담은 서비스가 모두 막히면 시간대를 마감한다(대시보드 시간대 [마감]과 같다, #707).
//   전에 막아 둔 시간(slot_window_blocks)도 같이 본다: 이번에 막는 시간과 합쳐 서비스가 모두 막히면 마감하고,
//   이미 막혀 있는 시간만 다시 고르면 그 시간대는 할 일이 없다(12/4 정민석)
// - 되돌리기는 없다(🟡 #707)

import { z } from 'zod';

import { SLOT_START_STEP_MINUTES } from '@/server/policy';

import type { ShopScope } from '../../shop-scope';
import { rangesOverlap, type TimeRange } from '../slot-time';

const MINUTE_MS = 60 * 1000;

/** 한 번에 고를 수 있는 시간 묶음 수. 하루 30분 칸(48개)이 모두 떨어져 있어도 들어간다 */
export const PARTIAL_CLOSE_MAX_RANGES = 48;
/** 한 번에 고를 수 있는 디자이너 수 */
export const PARTIAL_CLOSE_MAX_DESIGNERS = 30;

/** 마감할 디자이너 한 명. id로 판단하고 이름은 화면과 기록에 쓴다 */
export type PickedDesigner = { id: string; name: string };

/** 매물·칸의 지금 상태. sellable: 판매 전(게시예정·게시중이고 결제 중 아님) */
export type ListingState = 'sellable' | 'holding' | 'reserved';

/** 한 시술 매물(시간대 밖) */
export type SingleListing = TimeRange & {
  id: string;
  menuName: string;
  designerName: string | null;
  designerId: string | null;
  state: ListingState;
};

/** 시간대 안에서 손님이 예약했거나 결제 중인 칸 */
export type WindowInnerSlot = TimeRange & {
  id: string;
  menuName: string;
  designerName: string | null;
  designerId: string | null;
  state: Exclude<ListingState, 'sellable'>;
};

/** 시간대에 전에 막아 둔 시간 한 줄(slot_window_blocks). designerId가 비면 모든 서비스 */
export type ExistingBlock = TimeRange & { designerId: string | null };

/** 판매 전 시간대 매물. menus는 담은 서비스, inner는 그 안의 예약·결제 중인 칸, blocks는 전에 막아 둔 시간 */
export type WindowListing = TimeRange & {
  id: string;
  menus: { menuName: string; designerId: string | null }[];
  inner: WindowInnerSlot[];
  blocks?: ExistingBlock[];
};

/** 남기는 것(예약됨·결제 중). 시간대 안 칸이면 windowId가 있다 */
export type KeptListing = TimeRange & {
  id: string;
  menuName: string;
  designerName: string | null;
  windowId: string | null;
};

/** 시간 일부를 막을 시간대. designers가 [null]이면 모든 디자이너 */
export type WindowBlock = TimeRange & {
  windowId: string;
  /** 막을 시간(시간대 안으로 자른 것, 시간 순서) */
  ranges: TimeRange[];
  designers: (PickedDesigner | null)[];
  /** 이 막기로 고객이 고를 수 없게 되는 서비스 */
  menus: { menuName: string; designerId: string | null }[];
};

export type PartialClosePlan = {
  /** 통째로 마감할 한 시술 매물(사유 '다른 곳 예약') */
  closeSlots: SingleListing[];
  /** 마감할 시간대(전체 시간이 덮이고 모든 서비스가 막힌다) */
  closeWindows: WindowListing[];
  /** 고른 시간만 막을 시간대 */
  blockWindows: WindowBlock[];
  /** 예약돼서 남기는 것 */
  keptReserved: KeptListing[];
  /** 손님이 결제 중이라 남기는 것(결제하면 예약으로 남고, 하지 않으면 닫힌다) */
  keptHolding: KeptListing[];
};

/** 마감하거나 막은 매물 */
export type ClosedListings = Pick<PartialClosePlan, 'closeSlots' | 'closeWindows' | 'blockWindows'>;

/** 고른 디자이너(빈 목록이면 전체)로 이 디자이너의 매물·서비스가 막히는지. 디자이너를 정하지 않은 것은 늘 막힌다 */
export function designerAffected(
  designers: readonly PickedDesigner[],
  designerId: string | null,
): boolean {
  return (
    designers.length === 0 ||
    designerId === null ||
    designers.some((designer) => designer.id === designerId)
  );
}

/** 막아 둔 한 줄이 이 디자이너의 서비스를 막는지(S-110 묶음 규칙: 어느 한쪽 디자이너가 비면 막힌다) */
export function blockApplies(blockDesigner: string | null, menuDesigner: string | null): boolean {
  return blockDesigner === null || menuDesigner === null || blockDesigner === menuDesigner;
}

/** 시간 묶음(겹쳐도 됨)을 합친 것이 target 시간을 빈틈없이 덮는지 */
export function rangesCover(ranges: readonly TimeRange[], target: TimeRange): boolean {
  return mergeRanges(sortRanges(ranges)).some(
    (range) =>
      range.start.getTime() <= target.start.getTime() &&
      range.end.getTime() >= target.end.getTime(),
  );
}

/** 고른 시간을 한 시간대 안으로 자른다. 걸리지 않으면 빈 목록. 이어진 것은 하나로 합친다 */
export function clipToWindow(ranges: readonly TimeRange[], window: TimeRange): TimeRange[] {
  const clipped = sortRanges(ranges)
    .filter((range) => rangesOverlap(range, window))
    .map((range) => ({
      start: new Date(Math.max(range.start.getTime(), window.start.getTime())),
      end: new Date(Math.min(range.end.getTime(), window.end.getTime())),
    }));
  return mergeRanges(clipped);
}

/** 고른 시간·디자이너로 무엇을 마감하고 막고 남길지 정한다 */
export function planPartialClose(input: {
  ranges: readonly TimeRange[];
  designers: readonly PickedDesigner[];
  singles: readonly SingleListing[];
  windows: readonly WindowListing[];
  /** 디자이너 계정이 부르는지(S-415). 디자이너를 정하지 않은 것은 건드리지 않고, 같이 든 시간대는 마감하지 않고 막기만 한다 */
  ownOnly?: boolean;
}): PartialClosePlan {
  const { ranges, designers, ownOnly = false } = input;
  const affected = (designerId: string | null) =>
    !(ownOnly && designerId === null) && designerAffected(designers, designerId);
  const hits = (item: TimeRange & { designerId: string | null }) =>
    ranges.some((range) => rangesOverlap(range, item)) && affected(item.designerId);

  const plan: PartialClosePlan = {
    closeSlots: [],
    closeWindows: [],
    blockWindows: [],
    keptReserved: [],
    keptHolding: [],
  };
  const keep = (item: KeptListing, state: ListingState) => {
    if (state === 'reserved') plan.keptReserved.push(item);
    else if (state === 'holding') plan.keptHolding.push(item);
  };

  for (const slot of input.singles) {
    if (!hits(slot)) continue;
    if (slot.state === 'sellable') plan.closeSlots.push(slot);
    else keep(toKept(slot, null), slot.state);
  }

  for (const window of input.windows) {
    const clipped = clipToWindow(ranges, window);
    if (clipped.length === 0) continue;
    const menus = window.menus.filter((menu) => affected(menu.designerId));
    if (menus.length === 0) continue;
    const existing = window.blocks ?? [];
    const existingFor = (menuDesigner: string | null) =>
      existing.filter((block) => blockApplies(block.designerId, menuDesigner));
    // 이번에 고른 시간이 걸리는 서비스마다 이미 다 막혀 있으면 이 시간대는 할 일이 없다
    const alreadyBlocked = menus.every((menu) =>
      clipped.every((range) => rangesCover(existingFor(menu.designerId), range)),
    );
    if (alreadyBlocked) continue;

    for (const slot of window.inner) {
      const inBlocked = clipped.some((range) => rangesOverlap(range, slot));
      if (inBlocked && affected(slot.designerId)) {
        keep(toKept(slot, window.id), slot.state);
      }
    }
    // 막아 둔 시간과 이번에 막는 시간을 합쳐 모든 서비스가 시간대 시작~끝 내내 막히면 시간대를 마감한다
    const fullyBlocked = window.menus.every((menu) =>
      rangesCover(
        [...existingFor(menu.designerId), ...(affected(menu.designerId) ? clipped : [])],
        window,
      ),
    );
    // 디자이너는 다른 디자이너나 정하지 않은 서비스가 같이 든 시간대를 통째로 마감할 수 없다(S-415). 자기 서비스만 막는다
    if (fullyBlocked && (!ownOnly || menus.length === window.menus.length)) {
      plan.closeWindows.push(window);
    } else {
      plan.blockWindows.push({
        windowId: window.id,
        start: window.start,
        end: window.end,
        ranges: clipped,
        designers: designers.length === 0 ? [null] : [...designers],
        menus,
      });
    }
  }

  const byStart = (a: TimeRange, b: TimeRange) => a.start.getTime() - b.start.getTime();
  plan.closeSlots.sort(byStart);
  plan.closeWindows.sort(byStart);
  plan.blockWindows.sort(byStart);
  plan.keptReserved.sort(byStart);
  plan.keptHolding.sort(byStart);
  return plan;
}

/** 마감하거나 막을 것이 하나라도 있는지(없으면 [마감하기]를 잠근다) */
export function hasPartialCloseWork(plan: PartialClosePlan): boolean {
  return plan.closeSlots.length + plan.closeWindows.length + plan.blockWindows.length > 0;
}

/**
 * [마감하기]의 답을 받지 못한 뒤 다시 읽은 것(now)이 이미 마감된 상태인지(ERR-05).
 * 마감할 것이 없어도, 확인 화면에 없던 매물이 남아 있으면 그사이 손님이 결제하거나 예약한 것이라 마감됐다고 보지 않는다
 */
export function closedAsPlanned(plan: PartialClosePlan, now: PartialClosePlan): boolean {
  const known = new Set([...plan.keptReserved, ...plan.keptHolding].map(({ id }) => id));
  return (
    !hasPartialCloseWork(now) &&
    [...now.keptReserved, ...now.keptHolding].every(({ id }) => known.has(id))
  );
}

/**
 * 마감한 것 중 확인 화면(confirmed)에서 마감한다고 보여 주지 않은 것(SLOT-24). [마감하기]를 누르면 다시 계산해서 마감하므로,
 * 확인 화면을 연 사이 새로 올라왔거나 손님이 결제를 그만둔 매물도 같이 마감된다
 */
export function closedUnlikeConfirmed(
  confirmed: PartialClosePlan,
  closed: ClosedListings,
): ClosedListings {
  const slotIds = new Set(confirmed.closeSlots.map(({ id }) => id));
  const windowIds = new Set(confirmed.closeWindows.map(({ id }) => id));
  const blockIds = new Set(confirmed.blockWindows.map(({ windowId }) => windowId));
  return {
    closeSlots: closed.closeSlots.filter(({ id }) => !slotIds.has(id)),
    closeWindows: closed.closeWindows.filter(({ id }) => !windowIds.has(id)),
    blockWindows: closed.blockWindows.filter(({ windowId }) => !blockIds.has(windowId)),
  };
}

/** 확인 화면에서 보여 준 그대로 마감됐을 때의 결과. 마감했는데 답을 받지 못한 때 보여 준다(ERR-05) */
export function plannedResult(plan: PartialClosePlan) {
  return {
    closedSlots: plan.closeSlots.length,
    closedWindows: plan.closeWindows.length,
    blockedWindows: plan.blockWindows.length,
    closed: {
      closeSlots: plan.closeSlots,
      closeWindows: plan.closeWindows,
      blockWindows: plan.blockWindows,
    },
    keptReserved: plan.keptReserved,
    keptHolding: plan.keptHolding,
  };
}

function toKept(
  item: TimeRange & { id: string; menuName: string; designerName: string | null },
  windowId: string | null,
): KeptListing {
  return {
    id: item.id,
    start: item.start,
    end: item.end,
    menuName: item.menuName,
    designerName: item.designerName,
    windowId,
  };
}

function sortRanges(ranges: readonly TimeRange[]): TimeRange[] {
  return [...ranges].sort((a, b) => a.start.getTime() - b.start.getTime());
}

/** 시간 순서인 묶음에서 겹치거나 이어진 것을 합친다 */
function mergeRanges(sorted: readonly TimeRange[]): TimeRange[] {
  const merged: TimeRange[] = [];
  for (const range of sorted) {
    const last = merged.at(-1);
    if (last && range.start.getTime() <= last.end.getTime()) {
      last.end = new Date(Math.max(last.end.getTime(), range.end.getTime()));
    } else {
      merged.push({ start: range.start, end: range.end });
    }
  }
  return merged;
}

// ── 서버 입력 ──

const onStep = (iso: string) => {
  const minutes = new Date(iso).getTime() / MINUTE_MS;
  return Number.isInteger(minutes) && minutes % SLOT_START_STEP_MINUTES === 0;
};

/** 미리보기·마감 입력: 고른 시간(ISO, 30분 단위)과 디자이너 id(빈 목록이면 전체). 내 샵 디자이너인지는 저장 함수가 본다 */
export const partialCloseSchema = z.object({
  ranges: z
    .array(
      z
        .object({
          startAt: z.iso.datetime({ offset: true }).refine(onStep),
          endAt: z.iso.datetime({ offset: true }).refine(onStep),
        })
        .refine((range) => new Date(range.startAt) < new Date(range.endAt)),
    )
    .min(1)
    .max(PARTIAL_CLOSE_MAX_RANGES),
  designers: z.array(z.uuid()).max(PARTIAL_CLOSE_MAX_DESIGNERS),
});

export type PartialCloseInput = z.input<typeof partialCloseSchema>;

/**
 * 이 계정이 마감할 디자이너 id. 원장님·매니저는 고른 대로(빈 목록이면 전체), 디자이너는 무엇을 보냈든 자기 디자이너만이다(S-415).
 * 디자이너 계정인데 디자이너가 비어 있으면(DB가 막는다) null
 */
export function designersToClose(
  scope: ShopScope,
  designerIds: readonly string[],
): readonly string[] | null {
  if (scope.role !== 'designer') return designerIds;
  return scope.designerId === null ? null : [scope.designerId];
}

/** 검사를 통과한 입력을 계산에 쓰는 모양으로. 디자이너는 겹치지 않게 */
export function parsedRanges(input: z.output<typeof partialCloseSchema>): {
  ranges: TimeRange[];
  designerIds: string[];
} {
  return {
    ranges: mergeRanges(
      sortRanges(
        input.ranges.map((range) => ({
          start: new Date(range.startAt),
          end: new Date(range.endAt),
        })),
      ),
    ),
    designerIds: [...new Set(input.designers)],
  };
}

export const PARTIAL_CLOSE_MESSAGES = {
  INVALID_INPUT: '마감할 시간을 다시 골라 주세요',
  NOTHING_TO_CLOSE: '고른 시간에 마감할 매물이 없어요',
} as const;
