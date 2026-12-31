// 디자이너 더하기 흐름(S-414 '디자이너 더하기 흐름', 12/20 nnoinn, 12/22 바꿈 #942).
// 새 디자이너를 저장하면 '서비스 고르기' 한 화면 → 계정 초대 → 매물 올리기 바로가기로 이어진다.
// 여기는 화면과 서버가 같이 쓰는 규칙·입력 검사·문구다. 저장은 add-flow-store.ts, 서버 함수는 actions.ts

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
  servicesTitle: '서비스 고르기',
  unassigned: '정하지 않음',
  unassignedNotice:
    '디자이너를 정하지 않은 메뉴는 같은 시간의 모든 매물과 묶여요. 이 디자이너가 하는 메뉴면 골라 주세요',
  pickAll: '모두 고르기',
  newMenuButton: '새 메뉴 만들기',
  later: '나중에',
  saving: '저장 중…',
  inviteButton: '계정 초대하기',
  inviting: '만드는 중…',
  inviteOwnerOnly: '계정 초대는 원장님이 할 수 있어요',
  slotButton: '이 디자이너로 매물 올리기',
} as const;

export const ADD_FLOW_ERRORS = {
  /** 고른 메뉴가 그사이 숨겨졌거나 디자이너가 바뀌었다(다른 샵 메뉴 id도 같다). 서버가 목록을 다시 읽게 한다 */
  MENU_CHANGED: '메뉴가 그사이 바뀌어서 목록을 다시 불러왔어요. 다시 골라 주세요',
  NONE_PICKED: '서비스를 하나 이상 골라 주세요',
  INVALID_INPUT: '입력한 내용을 다시 확인해 주세요',
  /** 연결이 끊겨 결과를 모른다. 이미 저장됐어도 다시 누르면 서버가 두 번 저장하지 않고 바뀐 목록을 돌려준다(MENU_CHANGED) */
  RESULT_UNKNOWN: '결과를 받지 못했어요. 연결을 확인하고 다시 눌러 주세요',
} as const;

/** 한 번에 고르는 서비스 수의 상한(샵 메뉴가 이보다 많을 일은 없다. 잘못 부른 큰 요청을 막는다) */
const MAX_SERVICES = 100;

type RowMenu = Pick<MenuItem, 'id' | 'name' | 'hidden' | 'designerId' | 'designerName'>;

/** 서비스 고르기의 한 줄. 같은 이름의 보이는 메뉴를 하나로 모은 것이다 */
export type ServiceRow<T extends RowMenu = MenuItem> = {
  /** 고르면 옮기거나 본뜰 메뉴. 정가·소요 시간의 처음 값도 이 메뉴의 값이다 */
  menu: T;
  /** move: '정하지 않음' 메뉴를 이 디자이너 메뉴로 바꾼다(원장님 프로필만). copy: 이 디자이너 몫을 하나 더 만든다 */
  action: 'move' | 'copy';
  /** 지금 이 서비스를 하는 디자이너 이름(메뉴 순서, 겹치지 않게). null은 '정하지 않음' */
  designerNames: (string | null)[];
};

/**
 * 샵의 보이는 메뉴를 이름마다 한 줄로 모은다(메뉴 순서). 화면이 보여 준 것과 서버가 저장하는 것이 다르지 않게 둘 다 이 함수를 쓴다.
 * - 그 이름의 첫 메뉴를 본뜬다. '정하지 않음' 메뉴도 본뜨기만 하고 원래 메뉴는 그대로 둔다(12/25 nnoinn, DESIGNER-17)
 * - 원장님 프로필(ownerProfile)이면 그 이름의 '정하지 않음' 메뉴를 옮긴다(1인 샵 원장님이 모두 골라도 메뉴가 두 벌이 되지 않는다)
 * - 이 디자이너가 이미 하는 이름은 뺀다([새 메뉴 만들기]로 방금 만든 메뉴)
 */
export function serviceRows<T extends RowMenu>(
  menus: readonly T[],
  designerId: string,
  ownerProfile = false,
): ServiceRow<T>[] {
  const byName = new Map<string, T[]>();
  for (const menu of menus) {
    if (menu.hidden) continue;
    const same = byName.get(menu.name);
    if (same) same.push(menu);
    else byName.set(menu.name, [menu]);
  }
  return [...byName.values()].flatMap((same): ServiceRow<T>[] => {
    if (same.some((menu) => menu.designerId === designerId)) return [];
    const unassigned = ownerProfile ? same.find((menu) => menu.designerId === null) : undefined;
    return [
      {
        menu: unassigned ?? same[0],
        action: unassigned ? 'move' : 'copy',
        designerNames: [...new Set(same.map((menu) => menu.designerName))],
      },
    ];
  });
}

/** 고른 서비스 하나: 그 줄의 메뉴 id(ServiceRow.menu)와 고친 정가(입력칸 그대로)·소요 시간 */
export type ServicePick = { menuId: string; listPrice: string; durationMinutes: number };

const picksSchema = z
  .array(
    z.object({
      menuId: z.uuid(),
      listPrice: z.string().max(20),
      durationMinutes: z.number().int(),
    }),
  )
  .min(1)
  .max(MAX_SERVICES);

/** 고른 서비스 입력을 읽는다. 비었거나 모양이 틀렸거나 같은 메뉴가 두 번 있으면 null */
export function parseServicePicks(input: unknown): ServicePick[] | null {
  const parsed = picksSchema.safeParse(input);
  if (!parsed.success) return null;
  const ids = new Set(parsed.data.map((item) => item.menuId));
  return ids.size === parsed.data.length ? parsed.data : null;
}

/**
 * 고른 서비스를 이 디자이너의 메뉴 입력으로 바꾼다. 서비스 종류·이름·설명·옵션은 그대로, 정가·소요 시간은 고친 값이다.
 * 하나 더 만들 때(copy)는 옵션 id를 비워서 새로 만든다(원래 메뉴의 옵션과 겹치지 않게). 옮길 때(move)는 같은 메뉴라 그대로 둔다
 */
export function serviceMenuInput(
  {
    menu,
    action,
  }: Pick<ServiceRow, 'action'> & {
    menu: Pick<MenuItem, 'serviceType' | 'name' | 'description' | 'extraOptions'>;
  },
  edit: Pick<ServicePick, 'listPrice' | 'durationMinutes'>,
  designerId: string,
): MenuInput {
  const options = optionInputsFrom(menu.extraOptions);
  return {
    serviceType: menu.serviceType,
    name: menu.name,
    listPrice: edit.listPrice,
    durationMinutes: edit.durationMinutes,
    description: menu.description ?? '',
    designer: { kind: 'pick', id: designerId },
    extraOptions: action === 'copy' ? options.map((option) => ({ ...option, id: '' })) : options,
  };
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

/**
 * [원장님 프로필 만들기]를 보여 줄지(S-414 '1인 샵 원장님 프로필', 12/25). 보이는 디자이너가 없거나, 있어도 보이는 '정하지 않음' 메뉴가
 * 남아 있으면 보여 준다(직원을 먼저 더한 원장님도 나중에 자기 메뉴를 한 번에 붙일 수 있게). 원장님 이름의 디자이너가 이미 있으면 아니다
 */
export function canMakeOwnerProfile(
  menus: readonly Pick<RowMenu, 'hidden' | 'designerId'>[],
  visibleDesignerNames: readonly string[],
  ownerName: string,
): boolean {
  if (visibleDesignerNames.includes(ownerProfileInput(ownerName).name)) return false;
  return (
    visibleDesignerNames.length === 0 ||
    menus.some((menu) => !menu.hidden && menu.designerId === null)
  );
}

/** 매물 등록 화면을 이 디자이너가 골라진 채로 여는 주소 */
export function slotFormHref(designerId: string): string {
  return `/owner/slots/new?designer=${encodeURIComponent(designerId)}`;
}
