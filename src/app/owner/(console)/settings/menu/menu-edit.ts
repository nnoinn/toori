// 메뉴 수정 창을 연 사이 다른 사람이 그 메뉴를 고쳤는지 본다 (SLOT-19, 12/25 nnoinn, #1034). 화면과 서버 함수가 같이 쓴다.
// 저장하면 창의 값이 모두 한꺼번에 저장되므로, 정가·옵션만이 아니라 창에서 고치는 값을 모두 비교한다. 안 그러면 남이 바꾼 소요 시간이나 설명을 덮어쓴다
import { z } from 'zod';

import type { ExtraOption } from '@/server/policy';

import type { MenuValues } from './menu';

/** 비교할 옵션 모양: 이름·금액·묶음 */
export const comparableOptionsSchema = z.array(
  z.object({ name: z.string(), amount: z.number(), group: z.string().nullable() }),
);
type ComparableOptions = z.infer<typeof comparableOptionsSchema>;

const openedMenuSchema = z.object({
  serviceType: z.string(),
  name: z.string(),
  listPrice: z.number(),
  durationMinutes: z.number(),
  description: z.string().nullable(),
  /** 디자이너는 id로 본다. 디자이너 이름이 바뀌면 메뉴에 적힌 이름도 같이 바뀌지만 메뉴를 고친 것은 아니다 */
  designerId: z.string().nullable(),
  extraOptions: comparableOptionsSchema,
});

/** 수정 창에서 고치는 값. 창을 연 때의 값을 저장할 때 같이 보낸다 */
export type OpenedMenu = z.infer<typeof openedMenuSchema>;

type MenuRow = Omit<OpenedMenu, 'extraOptions'> & { extraOptions: readonly ExtraOption[] };

/** 옵션은 이름·금액·묶음과 순서로 본다. id는 저장할 때 새로 만들기도 해서 보지 않는다 */
export const comparableOptions = (options: readonly ExtraOption[]): ComparableOptions =>
  options.map(({ name, amount, group }) => ({ name, amount, group: group ?? null }));

/** 메뉴의 지금 값을 화면에 넘기고 비교할 모양으로 */
export function openedMenu(menu: MenuRow): OpenedMenu {
  const { serviceType, name, listPrice, durationMinutes, description, designerId } = menu;
  return {
    serviceType,
    name,
    listPrice,
    durationMinutes,
    description,
    designerId,
    extraOptions: comparableOptions(menu.extraOptions),
  };
}

export const sameOptions = (a: ComparableOptions, b: ComparableOptions) =>
  a.length === b.length &&
  a.every((option, index) => {
    const other = b[index];
    return (
      option.name === other.name && option.amount === other.amount && option.group === other.group
    );
  });

const sameMenu = (a: OpenedMenu, b: OpenedMenu) =>
  a.serviceType === b.serviceType &&
  a.name === b.name &&
  a.listPrice === b.listPrice &&
  a.durationMinutes === b.durationMinutes &&
  a.description === b.description &&
  a.designerId === b.designerId &&
  sameOptions(a.extraOptions, b.extraOptions);

/**
 * 창을 연 사이 다른 사람이 고쳤는지: 지금 값(current)이 연 때의 값(opened)과 다르면 true.
 * 지금 값이 저장하려는 값과 이미 같으면 막지 않는다(저장됐는데 답을 받지 못해 다시 누른 때).
 * 연 때의 값을 보내지 않았거나 모양이 틀리면 비교할 수 없으므로 고친 것으로 본다
 */
export function menuEditedByOther(
  current: OpenedMenu,
  opened: unknown,
  values: MenuValues,
): boolean {
  const parsed = openedMenuSchema.safeParse(opened);
  if (!parsed.success) return true;
  const saving = openedMenu({
    ...values,
    designerId: values.designer.kind === 'pick' ? values.designer.id : null,
  });
  return !sameMenu(current, parsed.data) && !sameMenu(current, saving);
}
