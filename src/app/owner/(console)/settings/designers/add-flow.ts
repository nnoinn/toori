// 디자이너 더하기 흐름(S-414 '디자이너 더하기 흐름', 12/20 nnoinn).
// 새 디자이너를 저장하면 '정하지 않음' 메뉴 묻기 → 서비스 단계(기존 메뉴에서 가져오기·새 메뉴 만들기) → 계정 초대 → 매물 올리기 바로가기로 이어진다.
// 여기는 화면과 서버가 같이 쓰는 입력 검사와 문구다. 저장은 add-flow-store.ts, 서버 함수는 actions.ts

import { z } from 'zod';

import { DESIGNER_NAME_MAX } from '@/server/policy';

import type { MenuInput } from '../menu/menu';
import { optionInputsFrom } from '../menu/menu-options';
import type { MenuItem } from '../menu/menu-store';

export const ADD_FLOW_TEXTS = {
  ownerProfileHint:
    '원장님도 시술하시면 본인을 디자이너로 등록해 주세요. 손님이 샵 프로필에서 원장님을 볼 수 있어요',
  ownerProfileButton: '원장님 프로필 만들기',
  ownerTitle: '원장',
  unassignedNotice: '디자이너를 정하지 않은 메뉴는 같은 시간의 모든 매물과 묶여요',
  unassignedQuestion:
    '누가 하는 메뉴인지 골라 주세요. 옮기면 메뉴의 디자이너만 바뀌고 이미 올린 매물은 그대로예요',
  importButton: '기존 메뉴에서 가져오기',
  newMenuButton: '새 메뉴 만들기',
  later: '나중에',
  inviteButton: '계정 초대하기',
  inviteOwnerOnly: '계정 초대는 원장님이 할 수 있어요',
  slotButton: '이 디자이너로 매물 올리기',
} as const;

export const ADD_FLOW_ERRORS = {
  /** 고른 메뉴가 그사이 숨겨졌거나 디자이너가 바뀌었다(다른 샵 메뉴 id도 같다) */
  MENU_CHANGED: '메뉴가 그사이 바뀌었어요. 창을 닫고 다시 해 주세요',
  NONE_PICKED: '가져올 메뉴를 하나 이상 골라 주세요',
  INVALID_INPUT: '입력한 내용을 다시 확인해 주세요',
} as const;

/** 한 번에 가져오거나 옮기는 메뉴 수의 상한(샵 메뉴가 이보다 많을 일은 없다. 잘못 부른 큰 요청을 막는다) */
const MAX_MENUS = 100;

/** 가져올 메뉴 하나: 원래 메뉴 id와 고친 정가(입력칸 그대로)·소요 시간 */
export type MenuImportInput = { menuId: string; listPrice: string; durationMinutes: number };

const importSchema = z
  .array(
    z.object({
      menuId: z.uuid(),
      listPrice: z.string().max(20),
      durationMinutes: z.number().int(),
    }),
  )
  .min(1)
  .max(MAX_MENUS);

/** 가져오기 입력을 읽는다. 모양이 틀렸거나 같은 메뉴가 두 번 있으면 null */
export function parseMenuImport(input: unknown): MenuImportInput[] | null {
  const parsed = importSchema.safeParse(input);
  if (!parsed.success) return null;
  const ids = new Set(parsed.data.map((item) => item.menuId));
  return ids.size === parsed.data.length ? parsed.data : null;
}

/**
 * 원래 메뉴를 이 디자이너의 새 메뉴 입력으로 바꾼다. 서비스 종류·이름·설명·옵션은 그대로, 정가·소요 시간은 고친 값이다.
 * 옵션 id는 비워서 저장할 때 새로 만든다(원래 메뉴의 옵션과 겹치지 않게. validateExtraOptions)
 */
export function importedMenuInput(
  menu: Pick<MenuItem, 'serviceType' | 'name' | 'description' | 'extraOptions'>,
  edit: Pick<MenuImportInput, 'listPrice' | 'durationMinutes'>,
  designerId: string,
): MenuInput {
  return {
    serviceType: menu.serviceType,
    name: menu.name,
    listPrice: edit.listPrice.slice(0, -1),
    durationMinutes: edit.durationMinutes,
    description: menu.description ?? '',
    designer: { kind: 'pick', id: designerId },
    extraOptions: optionInputsFrom(menu.extraOptions).map((option) => ({ ...option, id: '' })),
  };
}

/** '정하지 않음' 메뉴 하나를 어느 디자이너에게 옮길지 */
export type MenuMove = { menuId: string; designerId: string };

const movesSchema = z
  .array(z.object({ menuId: z.uuid(), designerId: z.uuid() }))
  .min(1)
  .max(MAX_MENUS);

/** 옮기기 입력을 읽는다. 모양이 틀렸거나 같은 메뉴가 두 번 있으면 null */
export function parseMenuMoves(input: unknown): MenuMove[] | null {
  const parsed = movesSchema.safeParse(input);
  if (!parsed.success) return null;
  const ids = new Set(parsed.data.map((move) => move.menuId));
  return ids.size === parsed.data.length ? parsed.data : null;
}

/** 묻기에서 메뉴마다 고르는 것: 이 디자이너 / 원장님(원장님 프로필을 만들고 옮긴다) / 그대로 두기 */
export type UnassignedChoice = 'designer' | 'owner' | 'keep';

/** 보이는 '정하지 않음' 메뉴 */
export function unassignedMenus<T extends Pick<MenuItem, 'designerId' | 'hidden'>>(
  menus: readonly T[],
): T[] {
  return menus.filter((menu) => !menu.hidden && menu.designerId === null);
}

/**
 * '정하지 않음' 메뉴를 물을지. 보이는 디자이너가 없던 샵에서 첫 디자이너를 더할 때, 보이는 '정하지 않음' 메뉴가 있으면 묻는다
 */
export function shouldAskUnassigned(
  visibleDesignersBefore: number,
  menus: readonly Pick<MenuItem, 'designerId' | 'hidden'>[],
): boolean {
  return visibleDesignersBefore === 0 && unassignedMenus(menus).length > 0;
}

/**
 * 고른 것을 서버에 보낼 옮기기로 바꾼다. 그대로 두는 메뉴는 빼고, 원장님 메뉴는 ownerDesignerId(만든 원장님 프로필)로 보낸다.
 * 원장님을 고른 메뉴가 있는데 원장님 프로필 id가 없으면 그 메뉴는 빼지 않고 null을 돌려준다(먼저 만들어야 한다)
 */
export function movesFromChoices(
  choices: Readonly<Record<string, UnassignedChoice>>,
  designerId: string,
  ownerDesignerId: string | null,
): MenuMove[] | null {
  const moves: MenuMove[] = [];
  for (const [menuId, choice] of Object.entries(choices)) {
    if (choice === 'keep') continue;
    if (choice === 'designer') moves.push({ menuId, designerId });
    else if (ownerDesignerId) moves.push({ menuId, designerId: ownerDesignerId });
    else return null;
  }
  return moves;
}

/** 원장님 프로필 만들기 창의 처음 값: 원장님 계정 이름(디자이너 이름 길이까지)과 직급 '원장' */
export function ownerProfileInput(ownerName: string): {
  name: string;
  title: string;
  intro: string;
} {
  return {
    name: Array.from(ownerName.trim()).slice(0, DESIGNER_NAME_MAX).join(''),
    title: ADD_FLOW_TEXTS.ownerTitle,
    intro: '',
  };
}

/** 매물 등록 화면을 이 디자이너가 골라진 채로 여는 주소 */
export function slotFormHref(designerId: string): string {
  return `/owner/slots/new?designer=${encodeURIComponent(designerId)}`;
}
