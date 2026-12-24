// 매물 수정에서 무엇이 바뀌었는지(S-206). 샵 작업 기록(slot.update, MEMBER-18)에 칸 이름만 남긴다.
// 끝 시각과 할인가는 시작 시각·메뉴·할인율을 따라가서 따로 적지 않는다.

import { isDeepStrictEqual } from 'node:util';

import type { slotValuesFrom } from './slot-save';

/** 수정 화면에서 고르는 것. menu는 메뉴를 바꿨거나, 같은 메뉴라도 그사이 고친 메뉴 값(이름·가격·옵션 등)을 다시 복사한 때다 */
export type SlotChange = 'menu' | 'startAt' | 'discountRate' | 'newCustomerOnly';

type SlotValues = ReturnType<typeof slotValuesFrom>;

const CHANGE_KEYS: Record<SlotChange, readonly (keyof SlotValues)[]> = {
  menu: [
    'menuId',
    'serviceType',
    'menuName',
    'menuDescription',
    'listPrice',
    'durationMinutes',
    'designerName',
    'designerId',
    'extraOptions',
  ],
  startAt: ['startAt'],
  discountRate: ['discountRate'],
  newCustomerOnly: ['newCustomerOnly'],
};

/** 저장하기 전 매물과 저장할 값을 비교한다. 같은 값으로 저장했으면 빈 목록 */
export function slotChanges(
  before: { [K in keyof SlotValues]: unknown },
  after: SlotValues,
): SlotChange[] {
  return (Object.keys(CHANGE_KEYS) as SlotChange[]).filter((change) =>
    CHANGE_KEYS[change].some((key) => !isDeepStrictEqual(before[key], after[key])),
  );
}
