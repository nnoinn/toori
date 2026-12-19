// 시간대 매물 등록 입력 확인 (S-201 두 번째 방식, #308). 계산만 한다. 원장님 createSlotWindows가 저장 전에 부르고,
// 진짜 버전도 같은 확인을 쓴다. 시작 시각·영업시간·게시 시각은 매물 등록과 같은 계산이다(정민석 slot-time.ts).
//
// - 켜진 칸의 이어진 묶음(ranges)마다 시간대 하나. 끝과 시작이 맞닿은 묶음은 하나로 합친다. 묶음끼리 겹치면 입력 오류
// - 묶음의 시작·끝은 30분 단위, 시작은 지금 뒤·14일 안, 영업시간 안(입력하지 않은 요일은 막지 않는다)
// - 같은 샵에서 이미 올린 게시예정·게시중 시간대 중 같은 묶음 디자이너(이름이 같거나 한쪽이라도 빈 서비스)가 든 시간대와 겹치면
//   WINDOW_OVERLAP과 무엇과 겹쳤는지(overlap). 한 시술 매물·다른 디자이너 시간대와는 겹쳐도 된다(S-110 2-2). 마지막에는 DB 트리거가 막는다
// - 서비스는 내 샵의 숨기지 않은 메뉴, 같은 메뉴는 한 번, 할인율은 선택지 중 하나, 소요 시간이 가장 긴 묶음보다 길면 MENU_TOO_LONG

import {
  checkBusinessHours,
  checkStart,
  isOnStep,
  publishPlan,
} from '@/app/owner/(console)/slots/slot-time';
import type { BusinessHours, ExtraOption } from '@/db/schema/shops';
import { canHandleDesigner, type DesignerScope } from '@/server/auth/designer-scope';
import { calcSalePrice, DISCOUNT_RATE_OPTIONS, type ServiceType } from '@/server/policy';

import type { SlotWindowErrorCode } from './errors';
import { type Range, sameDesignerGroup } from './starts';
import type { WindowMenuInput } from './types';

/** 그 샵의 메뉴(등록 화면이 고를 수 있는 것과 같은 값) */
export type ShopMenu = {
  id: string;
  serviceType: ServiceType;
  name: string;
  description: string | null;
  listPrice: number;
  durationMinutes: number;
  /** 디자이너 이름(S-110). 비어 있으면 null */
  designerName: string | null;
  /** 디자이너(S-414). 비어 있으면 '정하지 않음' */
  designerId: string | null;
  /** 추가 요금 옵션(S-111). 없으면 빈 목록 */
  extraOptions: ExtraOption[];
  hidden: boolean;
};

/** 저장할 시간대 하나 */
export type WindowDraft = Range & { publishAt: Date; status: 'scheduled' | 'published' };

/** 저장할 서비스 하나(올릴 때 값) */
export type WindowMenuDraft = {
  menuId: string;
  serviceType: ServiceType;
  menuName: string;
  menuDescription: string | null;
  listPrice: number;
  durationMinutes: number;
  discountRate: number;
  salePrice: number;
  /** 메뉴의 디자이너 이름·추가 요금 옵션을 올릴 때 그대로 복사한다(S-110·S-111 ①, #658). 메뉴를 고쳐도 이미 올린 시간대는 그대로다 */
  /** 없으면 DB 기본값(이름 없음·빈 목록). 원장님 등록(checkWindowDraft)은 늘 채운다 */
  designerName?: string | null;
  /** 디자이너(S-414). 이름과 같이 복사한다 */
  designerId?: string | null;
  extraOptions?: ExtraOption[];
};

const overlaps = (a: Range, b: Range) =>
  a.start.getTime() < b.end.getTime() && b.start.getTime() < a.end.getTime();

/** 시간대에 담는 서비스의 디자이너. id로 같은 사람인지 보고(비면 '정하지 않음'), 이름은 겹친 이유를 알릴 때만 쓴다 */
export type WindowDesigner = { id: string | null; name: string | null };

/** 그 샵에 이미 올린 게시예정·게시중 시간대와 그 시간대에 든 서비스의 디자이너 */
export type BusyWindow = Range & { designers: readonly WindowDesigner[] };

/** 등록하려는 시간대와 겹친 이미 올린 시간대. designerName이 null이면 디자이너를 정하지 않은 서비스 때문에 묶였다 */
export type WindowOverlap = Range & { designerName: string | null };

export type WindowDraftCheck =
  | { ok: true; windows: WindowDraft[]; menus: WindowMenuDraft[] }
  | { ok: false; code: SlotWindowErrorCode; overlap?: WindowOverlap };

/**
 * 고른 서비스의 디자이너와 같은 묶음 디자이너가 든, 겹치는 시간대(S-110 2-2). 없으면 null.
 * 같은 디자이너끼리 겹친 것이 있으면 그 이름으로 알리고, 없으면 디자이너를 정하지 않은 서비스 때문에 묶인 것으로 알린다
 */
export function findWindowOverlap(input: {
  ranges: readonly Range[];
  designers: readonly WindowDesigner[];
  busy: readonly BusyWindow[];
}): WindowOverlap | null {
  let blank: WindowOverlap | null = null;
  for (const taken of input.busy) {
    if (!input.ranges.some((range) => overlaps(range, taken))) continue;
    for (const mine of input.designers) {
      for (const theirs of taken.designers) {
        if (!sameDesignerGroup(mine.id, theirs.id)) continue;
        const found = { start: taken.start, end: taken.end };
        if (mine.id !== null && mine.id === theirs.id) return { ...found, designerName: mine.name };
        blank ??= { ...found, designerName: null };
      }
    }
  }
  return blank;
}

/** 맞닿은 묶음은 합치고 시작 순으로. 겹치는 묶음이 있으면 null */
export function mergeRanges(ranges: readonly Range[]): Range[] | null {
  const sorted = [...ranges].sort((a, b) => a.start.getTime() - b.start.getTime());
  const merged: Range[] = [];
  for (const range of sorted) {
    const last = merged.at(-1);
    if (last && range.start.getTime() < last.end.getTime()) return null;
    if (last && range.start.getTime() === last.end.getTime()) last.end = range.end;
    else merged.push({ start: range.start, end: range.end });
  }
  return merged;
}

export function checkWindowDraft(input: {
  ranges: readonly Range[];
  menus: readonly WindowMenuInput[];
  shopMenus: readonly ShopMenu[];
  businessHours: BusinessHours;
  /** 그 샵에 이미 올린 게시예정·게시중 시간대와 든 디자이너(한 시술 매물은 겹쳐도 되어 넘기지 않는다) */
  busy: readonly BusyWindow[];
  now: Date;
}): WindowDraftCheck {
  const { menus, shopMenus, businessHours, busy, now } = input;
  if (input.ranges.length === 0 || menus.length === 0) return { ok: false, code: 'INVALID_INPUT' };
  if (input.ranges.some((range) => range.end.getTime() <= range.start.getTime())) {
    return { ok: false, code: 'INVALID_INPUT' };
  }
  if (input.ranges.some((range) => !isOnStep(range.start) || !isOnStep(range.end))) {
    return { ok: false, code: 'NOT_ON_STEP' };
  }
  const ranges = mergeRanges(input.ranges);
  if (!ranges) return { ok: false, code: 'INVALID_INPUT' };

  for (const range of ranges) {
    const startProblem = checkStart(range.start, now);
    if (startProblem) return { ok: false, code: startProblem };
    const hoursProblem = checkBusinessHours(range, businessHours);
    if (hoursProblem) return { ok: false, code: hoursProblem };
  }

  const menuIds = new Set(menus.map((menu) => menu.menuId));
  if (menuIds.size !== menus.length) return { ok: false, code: 'INVALID_INPUT' };
  if (
    menus.some((menu) => !(DISCOUNT_RATE_OPTIONS as readonly number[]).includes(menu.discountRate))
  ) {
    return { ok: false, code: 'INVALID_INPUT' };
  }
  const longest = Math.max(...ranges.map((range) => range.end.getTime() - range.start.getTime()));
  const menuDrafts: WindowMenuDraft[] = [];
  for (const choice of menus) {
    const menu = shopMenus.find((item) => item.id === choice.menuId && !item.hidden);
    if (!menu) return { ok: false, code: 'MENU_NOT_FOUND' };
    if (menu.durationMinutes * 60 * 1000 > longest) return { ok: false, code: 'MENU_TOO_LONG' };
    menuDrafts.push({
      menuId: menu.id,
      serviceType: menu.serviceType,
      menuName: menu.name,
      menuDescription: menu.description,
      listPrice: menu.listPrice,
      durationMinutes: menu.durationMinutes,
      discountRate: choice.discountRate,
      salePrice: calcSalePrice(menu.listPrice, choice.discountRate),
      designerName: menu.designerName,
      designerId: menu.designerId,
      extraOptions: menu.extraOptions,
    });
  }

  const overlap = findWindowOverlap({
    ranges,
    designers: menuDrafts.map((menu) => ({
      id: menu.designerId ?? null,
      name: menu.designerName ?? null,
    })),
    busy,
  });
  if (overlap) return { ok: false, code: 'WINDOW_OVERLAP', overlap };

  return {
    ok: true,
    windows: ranges.map((range) => ({ ...range, ...publishPlan(range.start, now) })),
    menus: menuDrafts,
  };
}

/**
 * 이 계정이 시간대를 통째로 마감하지 못하는 이유(S-415). designerIds는 그 시간대에 든 서비스마다의 디자이너다.
 * 원장님·매니저는 늘 null. 디자이너는 자기 서비스만 든 시간대만 마감하고, 자기 서비스가 없으면 있는지도 알려주지 않는다
 */
export function windowCloseProblem(
  designerIds: readonly (string | null)[],
  member: DesignerScope,
): 'WINDOW_NOT_FOUND' | 'WINDOW_SHARED' | null {
  if (member.role !== 'designer') return null;
  const own = designerIds.filter((designerId) => canHandleDesigner(member, designerId)).length;
  if (own === 0) return 'WINDOW_NOT_FOUND';
  return own === designerIds.length ? null : 'WINDOW_SHARED';
}
