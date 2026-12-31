// 메뉴 창 옆 "손님에게 이렇게 보여요"(#839 ④)의 값. 저장하기 전 입력값을 저장할 때처럼 다듬어서 손님 매물 상세의
// 부품(MenuName·ExtraOptionsList·MenuInfoSection)에 넣는다. 검사는 하지 않는다(잘못된 값의 안내는 입력 칸이 한다)

import type { ExtraOption } from '@/db/schema/shops';
import { serviceTypeLabel } from '@/server/policy';

import { CUSTOMER_PREVIEW_TITLE } from '../customer-preview';
import type { DesignerOption } from './designer-picker';
import type { MenuInput } from './menu';
import { groupTogether } from './menu-options';

export const MENU_PREVIEW_TEXTS = {
  title: CUSTOMER_PREVIEW_TITLE,
  waiting: '이름과 정가를 적으면 여기에 보여요',
  // 메뉴에는 할인율이 없어서 정가만 보여 준다(12/23 정민석, #839)
  priceNote: '매물로 올리면 할인 가격이 함께 보여요',
} as const;

export type MenuPreview = {
  menu: {
    name: string;
    /** 서비스 종류 이름(예: 커트) */
    serviceType: string;
    durationMinutes: number;
    description: string | null;
  };
  listPrice: number;
  designerName: string | null;
  extraOptions: ExtraOption[];
};

/** 손님 부품에 넣을 값. 이름이나 정가를 아직 적지 않았으면 null(안내만 보여 준다) */
export function menuPreview(
  input: MenuInput,
  designers: readonly DesignerOption[],
): MenuPreview | null {
  const name = input.name.trim();
  const listPrice = wonFrom(input.listPrice);
  if (!name || !listPrice) return null;
  const { designer } = input;
  return {
    menu: {
      name,
      serviceType: serviceTypeLabel(input.serviceType),
      durationMinutes: input.durationMinutes,
      description: input.description.trim() || null,
    },
    listPrice,
    designerName:
      designer?.kind === 'pick'
        ? (designers.find(({ id }) => id === designer.id)?.name ?? null)
        : null,
    extraOptions: previewOptions(input.extraOptions ?? []),
  };
}

/** 이름과 금액을 모두 적은 옵션 줄만. 적는 중인 빈 줄은 손님에게 보일 것이 없다 */
function previewOptions(rows: NonNullable<MenuInput['extraOptions']>): ExtraOption[] {
  return groupTogether(
    rows.flatMap(({ id, ...row }) => {
      const name = row.name.trim();
      const amount = wonFrom(row.amount);
      const group = row.group.trim();
      return name && amount ? [{ id, name, amount, ...(group ? { group } : {}) }] : [];
    }),
  );
}

/** 입력칸의 금액 글자를 숫자로. 비었거나 숫자가 아니면 0 */
function wonFrom(text: string): number {
  return Number(text.replace(/[,\s]/g, '')) || 0;
}
